import type { Express, Request, Response } from 'express';
import type { ServerRuntimeContext } from '../types.js';
import {
  evaluateDeterministicAutoModePolicy,
  sharedExecApprovalTickets,
  stripClientBypassFlags,
} from '../services/auto-mode-classifier.js';
import {
  analyzeTrajectoryForRoutingTuning,
  replayTrajectoryIntoRouters,
} from '../../../web/lib/coding-session-core.mjs';

export function registerSandboxCodingRoutes(app: Express, ctx: ServerRuntimeContext): void {
  app.get('/api/sandbox/files', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    try {
      const workspaceId = auth.workspaceId;
      const dirPath = String(req.query.dirPath || '');
      await ctx.serverSandbox.ensureWorkspace(workspaceId);
      const out = await ctx.serverSandbox.listFiles(workspaceId, dirPath);
      return res.status(out.ok ? 200 : 400).json({
        ...out,
        lease: ctx.serverSandbox.getLeaseStatus(workspaceId),
        isolation: ctx.getActiveServerSandboxAdapter().getIsolationStatus(),
      });
    } catch (err: unknown) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to list workspace files' });
    }
  });

  app.get('/api/sandbox/file', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    try {
      const workspaceId = auth.workspaceId;
      const filePath = String(req.query.path || '');
      const out = await ctx.serverSandbox.readFile(workspaceId, filePath, Number(req.query.maxChars) || 32_000);
      return res.status(out.ok ? 200 : 404).json(out);
    } catch (err: unknown) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to read workspace file' });
    }
  });

  app.post('/api/sandbox/write', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    try {
      const workspaceId = auth.workspaceId;
      const out = await ctx.serverSandbox.writeFile(workspaceId, req.body?.path || '', req.body?.content ?? '');
      return res.status(out.ok ? 200 : 400).json(out);
    } catch (err: unknown) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to write workspace file' });
    }
  });

  app.post(['/api/sandbox/run', '/run'], async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    try {
      const workspaceId = auth.workspaceId;
      if (req.body?.workspaceDelta && typeof ctx.serverSandbox.applyWorkspaceDelta === 'function') {
        await ctx.serverSandbox.applyWorkspaceDelta(workspaceId, req.body.workspaceDelta);
      } else if (typeof req.body?.workspaceSnapshotB64 === 'string' && req.body.workspaceSnapshotB64.trim()) {
        const buf = Buffer.from(req.body.workspaceSnapshotB64.trim(), 'base64');
        await ctx.serverSandbox.restoreFromArchiveBuffer(workspaceId, buf);
      }
      const preEpoch = ctx.serverSandbox.getWorkspaceStateEpoch?.(workspaceId)?.stateEpoch ?? -1;
      const lang = String(req.body?.language || 'python');
      const out = await ctx.getActiveServerSandboxAdapter().runCode(workspaceId, lang, req.body || {});
      if (out?.ok) {
        const postState = ctx.serverSandbox.getWorkspaceStateEpoch?.(workspaceId);
        const mutated = Boolean(out?.mutated) || (postState ? postState.stateEpoch !== preEpoch : true);
        if (req.body?.includeDelta && typeof ctx.serverSandbox.computeWorkspaceDelta === 'function') {
          if (!mutated && req.body?.elideCleanSnapshot !== false) {
            out.checkpointElided = true;
            out.syncMode = 'none';
            out.stateEpoch = postState?.stateEpoch ?? preEpoch;
            out.manifestHash = postState?.manifestHash || '';
          } else {
            const delta = ctx.serverSandbox.computeWorkspaceDelta(workspaceId, { sinceEpoch: preEpoch });
            if (delta?.mode === 'delta') {
              out.delta = delta;
              out.syncMode = 'delta';
              out.checkpointElided = false;
              out.stateEpoch = delta.targetEpoch;
              out.manifestHash = delta.targetManifestHash;
            } else if (delta?.mode === 'full' || req.body?.includeArchiveB64) {
              await ctx.serverSandbox.snapshot(workspaceId);
              const bytes = ctx.serverSandbox.getSnapshotArchiveBytes(workspaceId);
              if (bytes) out.archiveB64 = bytes.toString('base64');
              out.syncMode = 'full';
              out.checkpointElided = false;
            }
          }
        } else if (req.body?.includeArchiveB64) {
          if (req.body?.elideCleanSnapshot && !mutated) {
            out.checkpointElided = true;
            out.syncMode = 'none';
          } else {
            await ctx.serverSandbox.snapshot(workspaceId);
            const bytes = ctx.serverSandbox.getSnapshotArchiveBytes(workspaceId);
            if (bytes) out.archiveB64 = bytes.toString('base64');
            out.syncMode = 'full';
          }
        }
      }
      return res.json(out);
    } catch (err: unknown) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to run code in Cloud VM' });
    }
  });

  app.post(['/api/sandbox/vm-tool', '/vm-tool'], async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    try {
      const workspaceId = auth.workspaceId;
      if (req.body?.workspaceDelta && typeof ctx.serverSandbox.applyWorkspaceDelta === 'function') {
        await ctx.serverSandbox.applyWorkspaceDelta(workspaceId, req.body.workspaceDelta);
      } else if (typeof req.body?.workspaceSnapshotB64 === 'string' && req.body.workspaceSnapshotB64.trim()) {
        const buf = Buffer.from(req.body.workspaceSnapshotB64.trim(), 'base64');
        await ctx.serverSandbox.restoreFromArchiveBuffer(workspaceId, buf);
      }
      const preEpoch = ctx.serverSandbox.getWorkspaceStateEpoch?.(workspaceId)?.stateEpoch ?? -1;
      const toolName = String(req.body?.toolName || '').trim();
      const args = req.body?.args && typeof req.body.args === 'object' ? req.body.args : {};
      const out = await ctx.getActiveServerSandboxAdapter().executeVmTool(toolName, args, { workspaceId });
      if (out?.ok) {
        const postState = ctx.serverSandbox.getWorkspaceStateEpoch?.(workspaceId);
        const mutated = Boolean(out?.mutated) || (postState ? postState.stateEpoch !== preEpoch : true);
        if (req.body?.includeDelta && typeof ctx.serverSandbox.computeWorkspaceDelta === 'function') {
          if (!mutated && req.body?.elideCleanSnapshot !== false) {
            out.checkpointElided = true;
            out.syncMode = 'none';
            out.stateEpoch = postState?.stateEpoch ?? preEpoch;
            out.manifestHash = postState?.manifestHash || '';
          } else {
            const delta = ctx.serverSandbox.computeWorkspaceDelta(workspaceId, { sinceEpoch: preEpoch });
            if (delta?.mode === 'delta') {
              out.delta = delta;
              out.syncMode = 'delta';
              out.checkpointElided = false;
              out.stateEpoch = delta.targetEpoch;
              out.manifestHash = delta.targetManifestHash;
            } else if (delta?.mode === 'full' || req.body?.includeArchiveB64) {
              await ctx.serverSandbox.snapshot(workspaceId);
              const bytes = ctx.serverSandbox.getSnapshotArchiveBytes(workspaceId);
              if (bytes) out.archiveB64 = bytes.toString('base64');
              out.syncMode = 'full';
              out.checkpointElided = false;
            }
          }
        } else if (req.body?.includeArchiveB64) {
          if (req.body?.elideCleanSnapshot && !mutated) {
            out.checkpointElided = true;
            out.syncMode = 'none';
          } else {
            await ctx.serverSandbox.snapshot(workspaceId);
            const bytes = ctx.serverSandbox.getSnapshotArchiveBytes(workspaceId);
            if (bytes) out.archiveB64 = bytes.toString('base64');
            out.syncMode = 'full';
          }
        }
      }
      return res.status(out?.ok ? 200 : 400).json(out);
    } catch (err: unknown) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to run VM tool in Cloud VM' });
    }
  });

  app.get('/api/sandbox/network-policy', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const workspaceId = auth.workspaceId;
    return res.json({
      ok: true,
      workspaceId,
      networkPolicy: ctx.serverSandbox.getWorkspaceNetworkPolicy(workspaceId),
      isolation: ctx.getActiveServerSandboxAdapter().getIsolationStatus(),
    });
  });

  app.post('/api/sandbox/network-policy', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'admin');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const workspaceId = auth.workspaceId;
    const out = await ctx.getActiveServerSandboxAdapter().setWorkspaceNetworkPolicy(
      workspaceId,
      req.body?.networkPolicy || 'offline'
    );
    return res.json(out);
  });

  app.post('/api/sandbox/snapshot', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    try {
      const workspaceId = auth.workspaceId;
      const out = await ctx.serverSandbox.snapshot(workspaceId);
      if (req.body?.includeArchiveB64) {
        const bytes = ctx.serverSandbox.getSnapshotArchiveBytes(workspaceId);
        if (bytes) out.archiveB64 = bytes.toString('base64');
      }
      return res.json(out);
    } catch (err: unknown) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to snapshot workspace' });
    }
  });

  app.post('/api/sandbox/hydrate', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    try {
      const workspaceId = auth.workspaceId;
      const archiveBytes =
        typeof req.body?.archiveB64 === 'string' && req.body.archiveB64.trim()
          ? Buffer.from(req.body.archiveB64.trim(), 'base64')
          : null;
      const out = await ctx.serverSandbox.hydrate(workspaceId, { archiveBytes });
      return res.json(out);
    } catch (err: unknown) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to hydrate workspace' });
    }
  });

  app.post('/api/sandbox/hibernate', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    try {
      const workspaceId = auth.workspaceId;
      const out = await ctx.getActiveServerSandboxAdapter().hibernate(workspaceId);
      return res.json(out);
    } catch (err: unknown) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to hibernate workspace' });
    }
  });

  app.get('/api/coding/sessions', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    return res.json({
      ok: true,
      workspaceId: auth.workspaceId,
      sessions: ctx.codingManager.listSessions(auth.workspaceId),
    });
  });

  app.post('/api/coding/sessions', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = await ctx.codingManager.startSession({
      workspaceId: auth.workspaceId,
      title: req.body?.title || 'Coding Session',
      branchName: req.body?.branchName || '',
      baseRef: req.body?.baseRef || 'HEAD',
    });
    return res.status(out.ok ? 200 : 400).json(out);
  });

  app.get('/api/coding/sessions/:id/files', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.listFiles({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      dirPath: String(req.query.dirPath || ''),
      pattern: String(req.query.pattern || '**/*'),
      maxResults: Number(req.query.maxResults) || 150,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/sessions/:id/file', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.readFile({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      path: String(req.query.path || ''),
      startLine: Number(req.query.startLine) || 1,
      endLine: req.query.endLine ? Number(req.query.endLine) : Infinity,
    });
    return res.status(out.ok ? 200 : (out.status || 404)).json(out);
  });

  app.get('/api/coding/sessions/:id/grep', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.grepFiles({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      pattern: String(req.query.pattern || ''),
      glob: String(req.query.glob || '**/*'),
      caseInsensitive: req.query.caseInsensitive === '1' || req.query.caseInsensitive === 'true',
      includeSnippets: req.query.includeSnippets === '1' || req.query.includeSnippets === 'true',
      contextLines: Number(req.query.contextLines) || 0,
      maxResults: Number(req.query.maxResults) || 60,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  const parseQueryList = (val: unknown): string[] => {
    if (Array.isArray(val)) {
      return val.flatMap(v => String(v || '').split(',')).map(s => s.trim()).filter(Boolean);
    }
    if (typeof val === 'string' && val.trim()) {
      return val.split(',').map(s => s.trim()).filter(Boolean);
    }
    return [];
  };

  app.get('/api/coding/sessions/:id/localize', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const rawAlpha = req.query.pprAlpha !== undefined ? Number(req.query.pprAlpha) : undefined;
    const rawEpoch =
      req.query.expectedEpoch !== undefined && req.query.expectedEpoch !== ''
        ? Number(req.query.expectedEpoch)
        : undefined;
    const out = ctx.codingManager.localizeSessionFiles({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      query: String(req.query.query || req.query.q || ''),
      mode: req.query.mode ? String(req.query.mode).trim() : 'localize',
      seedEntities: parseQueryList(req.query.seedEntities ?? req.query.seed),
      hops: req.query.hops !== undefined ? Number(req.query.hops) : 2,
      direction: req.query.direction ? String(req.query.direction).trim() : 'both',
      edgeKinds: parseQueryList(req.query.edgeKinds),
      kinds: parseQueryList(req.query.kinds),
      maxNodes: req.query.maxNodes !== undefined ? Number(req.query.maxNodes) : 24,
      pprAlpha: rawAlpha !== undefined && Number.isFinite(rawAlpha) ? rawAlpha : undefined,
      includeEntities:
        req.query.includeEntities === undefined
          ? true
          : !(req.query.includeEntities === '0' || req.query.includeEntities === 'false'),
      topK: Number(req.query.topK) || 5,
      maxFiles: req.query.maxFiles !== undefined ? Number(req.query.maxFiles) : 250,
      expectedEpoch: rawEpoch !== undefined && Number.isFinite(rawEpoch) ? rawEpoch : undefined,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/sessions/:id/write', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.writeFile({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      path: req.body?.path || '',
      content: req.body?.content ?? '',
      expectedEpoch: req.body?.expectedEpoch,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/sessions/:id/edit', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.editFile({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      path: req.body?.path || '',
      symbol: req.body?.symbol || '',
      oldText: req.body?.oldText ?? '',
      newText: req.body?.newText ?? '',
      replaceAll: Boolean(req.body?.replaceAll),
      allowWhitespaceFallback: req.body?.allowWhitespaceFallback !== false,
      syntaxGate: req.body?.syntaxGate !== false,
      enforceMinimalEdit: Boolean(req.body?.enforceMinimalEdit),
      expectedEpoch: req.body?.expectedEpoch,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/sessions/:id/apply-patch', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.applyPatch({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      patch: req.body?.patch ?? '',
      skipDeletes: Boolean(req.body?.skipDeletes),
      dryRun: Boolean(req.body?.dryRun),
      syntaxGate: req.body?.syntaxGate !== false,
      enforceMinimalEdit: Boolean(req.body?.enforceMinimalEdit),
      expectedEpoch: req.body?.expectedEpoch,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/sessions/:id/exec', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const sessionId = String(req.params.id || '').trim();
    const userId = String(auth.userId || 'member').trim();
    const { sanitized: safeBody } = stripClientBypassFlags(
      req.body && typeof req.body === 'object' ? req.body : {}
    );
    const command = String(safeBody?.command || '').trim();
    const args = Array.isArray(safeBody?.args) ? safeBody.args : [];
    const cwd = String(safeBody?.cwd || '').trim();
    const commandLine = String(safeBody?.commandLine || '').trim();
    const effectiveCmdLine = (commandLine || [command, ...args.map((a: unknown) => String(a ?? ''))].filter(Boolean).join(' ')).trim();

    const ticketPayload = {
      workspaceId: auth.workspaceId,
      sessionId,
      userId,
      toolName: 'code_exec',
      commandLine: effectiveCmdLine,
    };
    const suppliedToken = typeof req.body?.approvalToken === 'string' ? req.body.approvalToken.trim() : '';
    const tokenCheck = suppliedToken
      ? sharedExecApprovalTickets.verifyAndConsume(suppliedToken, ticketPayload)
      : { ok: false };

    const autoVerdict = evaluateDeterministicAutoModePolicy({
      toolName: 'code_exec',
      args: { command, args, cwd, commandLine: effectiveCmdLine },
      accessLevel: 'write',
      userIntentText: effectiveCmdLine,
      authorRole: 'user',
    });

    if (autoVerdict.decision === 'deny') {
      return res.status(403).json({
        ok: false,
        status: 403,
        blocked: true,
        autoModeBlocked: true,
        permissionDecision: 'deny',
        matchedRule: autoVerdict.ruleId,
        autoModeVerdict: autoVerdict,
        error: autoVerdict.reason,
      });
    }

    if (autoVerdict.decision === 'require_hitl' && !tokenCheck.ok) {
      const ticket = sharedExecApprovalTickets.issue(ticketPayload);
      return res.status(409).json({
        ok: false,
        status: 409,
        requiresApproval: true,
        permissionDecision: 'ask',
        matchedRule: autoVerdict.ruleId,
        mode: 'auto',
        commandLine: effectiveCmdLine,
        approvalToken: ticket.token,
        approvalExpiresAt: ticket.expiresAt,
        autoModeVerdict: autoVerdict,
        error: suppliedToken && tokenCheck.reason ? `${tokenCheck.reason} ${autoVerdict.reason}` : autoVerdict.reason,
      });
    }

    const out = await ctx.codingManager.execInSession({
      workspaceId: auth.workspaceId,
      sessionId,
      command,
      args,
      cwd,
      timeoutMs: safeBody?.timeoutMs,
      approved: Boolean(tokenCheck.ok),
      commandLine: effectiveCmdLine,
    });
    if (out && out.requiresApproval && !out.ok) {
      const ticket = sharedExecApprovalTickets.issue(ticketPayload);
      return res.status(409).json({
        ...out,
        approvalToken: ticket.token,
        approvalExpiresAt: ticket.expiresAt,
        autoModeVerdict: autoVerdict,
      });
    }
    return res.status(out.ok ? 200 : (out.status || 400)).json({
      ...out,
      autoModeVerdict: autoVerdict,
    });
  });

  app.post('/api/coding/sessions/:id/exec-bg', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const sessionId = String(req.params.id || '').trim();
    const userId = String(auth.userId || 'member').trim();
    const { sanitized: safeBody } = stripClientBypassFlags(
      req.body && typeof req.body === 'object' ? req.body : {}
    );
    const command = String(safeBody?.command || '').trim();
    const args = Array.isArray(safeBody?.args) ? safeBody.args : [];
    const cwd = String(safeBody?.cwd || '').trim();
    const commandLine = String(safeBody?.commandLine || '').trim();
    const effectiveCmdLine = (commandLine || [command, ...args.map((a: unknown) => String(a ?? ''))].filter(Boolean).join(' ')).trim();

    const ticketPayload = {
      workspaceId: auth.workspaceId,
      sessionId,
      userId,
      toolName: 'code_exec_bg',
      commandLine: effectiveCmdLine,
    };
    const suppliedToken = typeof req.body?.approvalToken === 'string' ? req.body.approvalToken.trim() : '';
    const tokenCheck = suppliedToken
      ? sharedExecApprovalTickets.verifyAndConsume(suppliedToken, ticketPayload)
      : { ok: false };

    const autoVerdict = evaluateDeterministicAutoModePolicy({
      toolName: 'code_exec_bg',
      args: { command, args, cwd, commandLine: effectiveCmdLine },
      accessLevel: 'write',
      userIntentText: effectiveCmdLine,
      authorRole: 'user',
    });

    if (autoVerdict.decision === 'deny') {
      return res.status(403).json({
        ok: false,
        status: 403,
        blocked: true,
        autoModeBlocked: true,
        permissionDecision: 'deny',
        matchedRule: autoVerdict.ruleId,
        autoModeVerdict: autoVerdict,
        error: autoVerdict.reason,
      });
    }

    if (autoVerdict.decision === 'require_hitl' && !tokenCheck.ok) {
      const ticket = sharedExecApprovalTickets.issue(ticketPayload);
      return res.status(409).json({
        ok: false,
        status: 409,
        requiresApproval: true,
        permissionDecision: 'ask',
        matchedRule: autoVerdict.ruleId,
        mode: 'auto',
        commandLine: effectiveCmdLine,
        approvalToken: ticket.token,
        approvalExpiresAt: ticket.expiresAt,
        autoModeVerdict: autoVerdict,
        error: suppliedToken && tokenCheck.reason ? `${tokenCheck.reason} ${autoVerdict.reason}` : autoVerdict.reason,
      });
    }

    const out = await ctx.codingManager.execBgInSession({
      workspaceId: auth.workspaceId,
      sessionId,
      command,
      args,
      cwd,
      timeoutMs: safeBody?.timeoutMs,
      approved: Boolean(tokenCheck.ok),
      commandLine: effectiveCmdLine,
      label: String(safeBody?.label || '').trim(),
      wakeOnComplete: safeBody?.wakeOnComplete !== false,
      wakeThreadId: String(safeBody?.threadId || safeBody?.wakeThreadId || '').trim(),
      actorUserId: userId,
    });
    if (out && out.requiresApproval && !out.ok) {
      const ticket = sharedExecApprovalTickets.issue(ticketPayload);
      return res.status(409).json({
        ...out,
        approvalToken: ticket.token,
        approvalExpiresAt: ticket.expiresAt,
        autoModeVerdict: autoVerdict,
      });
    }
    return res.status(out.ok ? (out.status || 202) : (out.status || 400)).json({
      ...out,
      autoModeVerdict: autoVerdict,
    });
  });

  app.get('/api/coding/tasks', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.getBackgroundTaskStatus({
      workspaceId: auth.workspaceId,
      sessionId: String(req.query.sessionId || '').trim(),
      status: String(req.query.status || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/tasks/unified', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const { buildUnifiedTasksSnapshot } = await import('../../../web/lib/coding-session-core.mjs');
    const bgRes = ctx.codingManager.getBackgroundTaskStatus({
      workspaceId: auth.workspaceId,
      sessionId: String(req.query.sessionId || '').trim(),
    });
    const rawBrowser = ctx.browserSessionRuntime?.listSessionsAsync
      ? await ctx.browserSessionRuntime.listSessionsAsync()
      : (ctx.browserSessionRuntime?.listSessions?.() || []);
    const browserSessions = (Array.isArray(rawBrowser) ? rawBrowser : []).filter(
      (s: { workspaceId?: string } | null | undefined) => String(s?.workspaceId || 'default') === auth.workspaceId
    );
    const tpRes = ctx.codingManager.listTeleportBundles?.({ workspaceId: auth.workspaceId }) || { bundles: [] };
    const sessions = ctx.codingManager.listSessions?.(auth.workspaceId) || [];
    return res.status(200).json(
      buildUnifiedTasksSnapshot({
        workspaceId: auth.workspaceId,
        backgroundTasks: Array.isArray(bgRes?.tasks) ? bgRes.tasks : [],
        browserSessions,
        teleportBundles: Array.isArray(tpRes?.bundles) ? tpRes.bundles : [],
        codingSessions: Array.isArray(sessions) ? sessions : [],
      })
    );
  });

  app.get('/api/coding/tasks/:taskId', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.getBackgroundTaskStatus({
      workspaceId: auth.workspaceId,
      taskId: String(req.params.taskId || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 404)).json(out);
  });

  app.get('/api/coding/tasks/:taskId/logs', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.getBackgroundTaskLogs({
      workspaceId: auth.workspaceId,
      taskId: String(req.params.taskId || '').trim(),
      offset: req.query.offset ? Number(req.query.offset) : 0,
      tailLines: req.query.tailLines ? Number(req.query.tailLines) : 0,
      maxChars: req.query.maxChars ? Number(req.query.maxChars) : 8000,
      stream: String(req.query.stream || 'all').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/tasks/:taskId/stop', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId || req.query.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.stopBackgroundTask({
      workspaceId: auth.workspaceId,
      taskId: String(req.params.taskId || '').trim(),
      reason: String(req.body?.reason || 'Stopped by user.').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/sessions/:id/diff', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = await ctx.codingManager.getDiff({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/sessions/:id/history', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const sid = String(req.params.id || '').trim();
    const relPath = String(req.query.path || '').trim();
    if (req.query.from !== undefined || req.query.to !== undefined) {
      const out = ctx.codingManager.diffSessionFileVersions({
        workspaceId: auth.workspaceId,
        sessionId: sid,
        path: relPath,
        fromVersion: req.query.from ?? 'base',
        toVersion: req.query.to ?? 'latest',
      });
      return res.status(out.ok ? 200 : (out.status || 400)).json(out);
    }
    const out = ctx.codingManager.getFileHistory({
      workspaceId: auth.workspaceId,
      sessionId: sid,
      path: relPath,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/sessions/:id/rollback', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.rollbackSessionFile({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      path: req.body?.path || '',
      version: req.body?.version ?? 'base',
      expectedEpoch: req.body?.expectedEpoch,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/sessions/:id/diagnostics', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = await ctx.codingManager.runDiagnostics({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      relPath: req.body?.path || '',
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/sessions/:id/pr', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({
        ok: false,
        error: originCheck.reason || 'Cross-origin PR creation request rejected.',
      });
    }
    if (req.body?.confirmed !== true) {
      return res.status(400).json({
        ok: false,
        error: 'Explicit human confirmation (`confirmed: true`) is required to push and create a Pull Request.',
      });
    }
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(auth.workspaceId).catch(() => null);
    const ghConn = wsMcp?.getConnector?.('github') || wsMcp?.getConnector?.('curated-github') || null;
    const ghToken = String(ghConn?.authToken || '').trim();
    const out = await ctx.codingManager.createPullRequestFromSession({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      title: req.body?.title || '',
      body: req.body?.body || '',
      baseBranch: req.body?.baseBranch || 'main',
      remoteName: req.body?.remoteName || 'origin',
      githubToken: ghToken,
      commitMessage: req.body?.commitMessage || '',
      draft: Boolean(req.body?.draft),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/rules', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.discoverRepoRules({
      workspaceId: auth.workspaceId,
      sessionId: String(req.query.sessionId || '').trim(),
      activePath: String(req.query.activePath || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/sessions/:id/rules', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.discoverRepoRules({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      activePath: String(req.query.activePath || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/sessions/:id/checkpoints', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.listCheckpoints({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 404)).json(out);
  });

  app.post('/api/coding/sessions/:id/checkpoints', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.captureTurnCheckpoint({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      threadId: String(req.body?.threadId || '').trim(),
      turnIndex: Number(req.body?.turnIndex) || 0,
      nodeCount: Number(req.body?.nodeCount) || 0,
      lastNodeId: String(req.body?.lastNodeId || '').trim(),
      label: String(req.body?.label || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/sessions/:id/rewind', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.rewindToCheckpoint({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      checkpointId: String(req.body?.checkpointId || '').trim(),
      expectedEpoch: req.body?.expectedEpoch,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  // Phase 4(3): DeltaBox fast worktree checkpoints
  app.get('/api/coding/sessions/:id/deltabox', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.listDeltaBoxCheckpoints({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 404)).json(out);
  });

  app.post('/api/coding/sessions/:id/deltabox', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({
        ok: false,
        error: originCheck.reason || 'Cross-origin DeltaBox checkpoint request rejected.',
      });
    }
    const out = ctx.codingManager.createDeltaBoxCheckpoint({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      label: String(req.body?.label || '').trim(),
      hypothesis: String(req.body?.hypothesis || '').trim(),
      pinned: Boolean(req.body?.pinned),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/sessions/:id/deltabox/revert', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({
        ok: false,
        error: originCheck.reason || 'Cross-origin DeltaBox revert request rejected.',
      });
    }
    const out = ctx.codingManager.revertToDeltaBoxCheckpoint({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      checkpointId: String(req.body?.checkpointId || '').trim(),
      stepsBack: req.body?.stepsBack,
      hypothesis: String(req.body?.hypothesis || '').trim(),
      expectedEpoch: req.body?.expectedEpoch,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  // Category 2: LSP (.lsp.json + TypeScript Language Service)
  app.get('/api/coding/lsp/config', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.loadLspConfig({
      workspaceId: auth.workspaceId,
      sessionId: String(req.query.sessionId || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/sessions/:id/lsp/config', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.loadLspConfig({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/lsp/symbols', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const rawEpoch = req.query.expectedEpoch;
    const out = await ctx.codingManager.lspSymbols({
      workspaceId: auth.workspaceId,
      sessionId: String(req.query.sessionId || '').trim(),
      path: String(req.query.path || '').trim(),
      expectedEpoch: rawEpoch !== undefined && rawEpoch !== '' ? rawEpoch : undefined,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/lsp/hover', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = await ctx.codingManager.lspHover({
      workspaceId: auth.workspaceId,
      sessionId: String(req.body?.sessionId || '').trim(),
      path: String(req.body?.path || '').trim(),
      line: Number(req.body?.line) || 1,
      column: Number(req.body?.column) || 1,
      expectedEpoch: req.body?.expectedEpoch,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/lsp/definition', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = await ctx.codingManager.lspDefinition({
      workspaceId: auth.workspaceId,
      sessionId: String(req.body?.sessionId || '').trim(),
      path: String(req.body?.path || '').trim(),
      line: Number(req.body?.line) || 1,
      column: Number(req.body?.column) || 1,
      expectedEpoch: req.body?.expectedEpoch,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/lsp/references', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = await ctx.codingManager.lspReferences({
      workspaceId: auth.workspaceId,
      sessionId: String(req.body?.sessionId || '').trim(),
      path: String(req.body?.path || '').trim(),
      line: Number(req.body?.line) || 1,
      column: Number(req.body?.column) || 1,
      expectedEpoch: req.body?.expectedEpoch,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/sessions/:id/lsp/rename', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = await ctx.codingManager.lspRename({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      path: String(req.body?.path || '').trim(),
      line: Number(req.body?.line) || 1,
      column: Number(req.body?.column) || 1,
      newName: String(req.body?.newName || '').trim(),
      dryRun: req.body?.dryRun !== false,
      expectedEpoch: req.body?.expectedEpoch,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  // Security Audit (/security-review)
  app.post('/api/coding/security-review', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = await ctx.codingManager.runSecurityAudit({
      workspaceId: auth.workspaceId,
      sessionId: String(req.body?.sessionId || '').trim(),
      scope: String(req.body?.scope || 'repo').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/sessions/:id/security-review', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = await ctx.codingManager.runSecurityAudit({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      scope: String(req.body?.scope || 'worktree').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  // Stacked Branch Review & Inline Comments (/code-review --stack)
  app.get('/api/coding/sessions/:id/stack', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = await ctx.codingManager.getBranchStack({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      baseRef: String(req.query.baseRef || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/sessions/:id/review-comments', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.listInlineReviewComments({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/sessions/:id/review-comments', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.addInlineReviewComment({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      path: String(req.body?.path || '').trim(),
      line: Number(req.body?.line) || 1,
      severity: String(req.body?.severity || 'suggestion').trim(),
      body: String(req.body?.body || '').trim(),
      layerSha: String(req.body?.layerSha || '').trim(),
      author: String(auth.userId || 'reviewer').slice(0, 64),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  // Ship Verification Pipeline (/ship)
  app.post('/api/coding/sessions/:id/ship-check', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const serverTaint = ctx.serverSandbox.getWorkspaceTaintStatus?.(auth.workspaceId) || null;
    const serverTainted = Boolean(serverTaint?.workspaceTainted);
    const serverReasons = Array.isArray(serverTaint?.reasons) ? serverTaint.reasons.map(String) : [];
    const clientReasons = Array.isArray(req.body?.taintedReasons) ? req.body.taintedReasons.map(String) : [];
    const mergedTaintReasons = Array.from(new Set([...serverReasons, ...clientReasons]));
    const out = await ctx.codingManager.runShipChecks({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      baseRef: String(req.body?.baseRef || '').trim(),
      runTests: Boolean(req.body?.runTests),
      testCommand: String(req.body?.testCommand || 'npm test').trim(),
      devServerUrl: String(req.body?.devServerUrl || '').trim(),
      needsVisualConfirmation: Boolean(req.body?.needsVisualConfirmation),
      commitMessage: String(req.body?.commitMessage || '').trim(),
      prTitle: String(req.body?.prTitle || '').trim(),
      prBody: String(req.body?.prBody || ''),
      // Never accept client-supplied racState on HTTP; authoritative taint comes from serverSandbox.
      racState: serverTainted ? { poisoned: true, taintSignals: serverReasons.length ? serverReasons : ['workspace_tainted'] } : null,
      tainted: serverTainted || Boolean(req.body?.tainted) || mergedTaintReasons.length > 0,
      taintedReasons: mergedTaintReasons,
      source: serverTainted ? 'untrusted_workspace' : String(req.body?.source || 'internal_ship').trim(),
      findings: Array.isArray(req.body?.findings) ? req.body.findings : [],
      hypotheses: Array.isArray(req.body?.hypotheses) ? req.body.hypotheses : [],
      rejectedPatches: Array.isArray(req.body?.rejectedPatches) ? req.body.rejectedPatches : [],
      buildCommands: Array.isArray(req.body?.buildCommands) ? req.body.buildCommands : [],
      flakyTests: Array.isArray(req.body?.flakyTests) ? req.body.flakyTests : [],
      gotchas: Array.isArray(req.body?.gotchas) ? req.body.gotchas : [],
      rootCause: String(req.body?.rootCause || '').trim(),
      skipStratumWriteback: Boolean(req.body?.skipStratumWriteback),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  // Phase 5(1): Independent Patch Verification (RETRACE + Aspect Verifiers)
  app.post('/api/coding/sessions/:id/verify', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({
        ok: false,
        error: originCheck.reason || 'Cross-origin patch verification request rejected.',
      });
    }
    const serverTaint = ctx.serverSandbox.getWorkspaceTaintStatus?.(auth.workspaceId) || null;
    const serverTainted = Boolean(serverTaint?.workspaceTainted);
    const serverReasons = Array.isArray(serverTaint?.reasons) ? serverTaint.reasons.map(String) : [];
    const clientReasons = Array.isArray(req.body?.taintedReasons) ? req.body.taintedReasons.map(String) : [];
    const mergedTaintReasons = Array.from(new Set([...serverReasons, ...clientReasons]));
    const out = await ctx.codingManager.verifyPatch({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      originalRequest: String(req.body?.originalRequest || '').trim(),
      runTests: Boolean(req.body?.runTests),
      testCommand: String(req.body?.testCommand || 'npm test').trim(),
      reproTestCommand: String(req.body?.reproTestCommand || '').trim(),
      runMutationCheck: Boolean(req.body?.runMutationCheck),
      maxMutants: req.body?.maxMutants,
      minMutationKillScore: req.body?.minMutationKillScore,
      strictMutationGate: Boolean(req.body?.strictMutationGate),
      mutantTimeoutMs: req.body?.mutantTimeoutMs,
      devServerUrl: String(req.body?.devServerUrl || '').trim(),
      needsVisualConfirmation: Boolean(req.body?.needsVisualConfirmation),
      skipBlindVerification: req.body?.skipBlindVerification !== false,
      autoPruneResidue: Boolean(req.body?.autoPruneResidue),
      racState: serverTainted ? { poisoned: true, taintSignals: serverReasons.length ? serverReasons : ['workspace_tainted'] } : null,
      tainted: serverTainted || Boolean(req.body?.tainted) || mergedTaintReasons.length > 0,
      taintedReasons: mergedTaintReasons,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  // Phase 5(2): Delta Residue Attribution (DRA) Pruning
  app.post('/api/coding/sessions/:id/dra-prune', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({
        ok: false,
        error: originCheck.reason || 'Cross-origin DRA pruning request rejected.',
      });
    }
    const out = await ctx.codingManager.pruneDeltaResidue({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      originalRequest: String(req.body?.originalRequest || '').trim(),
      targetFiles: Array.isArray(req.body?.targetFiles) ? req.body.targetFiles : [],
      allowedSymbols: Array.isArray(req.body?.allowedSymbols) ? req.body.allowedSymbols : [],
      autoRevert: Boolean(req.body?.autoRevert),
      revertHunkIds: Array.isArray(req.body?.revertHunkIds) ? req.body.revertHunkIds : [],
      runTests: Boolean(req.body?.runTests),
      testCommand: String(req.body?.testCommand || 'npm test').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  // Phase 5(2): High-Effort Test-Time Scaling (ultracode RTV/PDR)
  app.post('/api/coding/sessions/:id/ultracode', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({
        ok: false,
        error: originCheck.reason || 'Cross-origin ultracode request rejected.',
      });
    }
    const serverTaint = ctx.serverSandbox.getWorkspaceTaintStatus?.(auth.workspaceId) || null;
    const serverTainted = Boolean(serverTaint?.workspaceTainted);
    const serverReasons = Array.isArray(serverTaint?.reasons) ? serverTaint.reasons.map(String) : [];
    const clientReasons = Array.isArray(req.body?.taintedReasons) ? req.body.taintedReasons.map(String) : [];
    const mergedTaintReasons = Array.from(new Set([...serverReasons, ...clientReasons]));
    const out = await ctx.codingManager.runUltracodeScaling({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      originalRequest: String(req.body?.originalRequest || '').trim(),
      k: req.body?.k,
      maxRounds: req.body?.maxRounds,
      localizedFiles: Array.isArray(req.body?.localizedFiles) ? req.body.localizedFiles : null,
      runTests: Boolean(req.body?.runTests),
      testCommand: String(req.body?.testCommand || 'npm test').trim(),
      autoCleanupLosers: req.body?.autoCleanupLosers !== false,
      promoteWinnerToParent: Boolean(req.body?.promoteWinnerToParent),
      enableReplayBranching: req.body?.enableReplayBranching !== false,
      enableEliteMerge: req.body?.enableEliteMerge !== false,
      racState: serverTainted ? { poisoned: true, taintSignals: serverReasons.length ? serverReasons : ['workspace_tainted'] } : null,
      tainted: serverTainted || Boolean(req.body?.tainted) || mergedTaintReasons.length > 0,
      taintedReasons: mergedTaintReasons,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/sessions/:id/assay', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.getAssayEvidence({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      requiredKinds: parseQueryList(req.query.requiredKinds),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  // Phase 2: Persistent Cross-Session Memory (Stratum + CodeMEM)
  app.get('/api/coding/stratum', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.getStratumMemory({
      workspaceId: auth.workspaceId,
      sessionId: String(req.query.sessionId || '').trim(),
      query: String(req.query.query || req.query.q || '').trim(),
      includeStale: req.query.includeStale === '1' || req.query.includeStale === 'true',
      maxChars: Number(req.query.maxChars) || 3200,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/sessions/:id/stratum', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.getStratumMemory({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      query: String(req.query.query || req.query.q || '').trim(),
      includeStale: req.query.includeStale === '1' || req.query.includeStale === 'true',
      maxChars: Number(req.query.maxChars) || 3200,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/stratum/refresh', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const serverTaint = ctx.serverSandbox.getWorkspaceTaintStatus?.(auth.workspaceId) || null;
    const serverTainted = Boolean(serverTaint?.workspaceTainted);
    const serverReasons = Array.isArray(serverTaint?.reasons) ? serverTaint.reasons.map(String) : [];
    const clientReasons = Array.isArray(req.body?.taintedReasons) ? req.body.taintedReasons.map(String) : [];
    const mergedTaintReasons = Array.from(new Set([...serverReasons, ...clientReasons]));
    const out = ctx.codingManager.refreshStratumMemory({
      workspaceId: auth.workspaceId,
      sessionId: String(req.body?.sessionId || '').trim(),
      maxCommits: Number(req.body?.maxCommits) || 60,
      buildSymbols: req.body?.buildSymbols !== false,
      force: Boolean(req.body?.force),
      racState: serverTainted ? { poisoned: true, taintSignals: serverReasons.length ? serverReasons : ['workspace_tainted'] } : null,
      tainted: serverTainted || Boolean(req.body?.tainted) || mergedTaintReasons.length > 0,
      taintedReasons: mergedTaintReasons,
    });
    if (!out?.ok) return res.status(out?.status || 400).json(out);
    const { store: _ignoredStore, ...pub } = out;
    return res.status(200).json(pub);
  });

  app.post('/api/coding/stratum/notes', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const serverTaint = ctx.serverSandbox.getWorkspaceTaintStatus?.(auth.workspaceId) || null;
    const serverTainted = Boolean(serverTaint?.workspaceTainted);
    const serverReasons = Array.isArray(serverTaint?.reasons) ? serverTaint.reasons.map(String) : [];
    const clientReasons = Array.isArray(req.body?.taintedReasons) ? req.body.taintedReasons.map(String) : [];
    const mergedTaintReasons = Array.from(new Set([...serverReasons, ...clientReasons]));
    const out = ctx.codingManager.recordStratumL1Note({
      workspaceId: auth.workspaceId,
      sessionId: String(req.body?.sessionId || '').trim(),
      note: req.body?.note && typeof req.body.note === 'object' ? req.body.note : req.body || {},
      // Never accept client-supplied racState on HTTP; authoritative taint comes from serverSandbox.
      racState: serverTainted ? { poisoned: true, taintSignals: serverReasons.length ? serverReasons : ['workspace_tainted'] } : null,
      tainted: serverTainted || Boolean(req.body?.tainted) || mergedTaintReasons.length > 0,
      taintedReasons: mergedTaintReasons,
      source: serverTainted ? 'untrusted_workspace' : String(req.body?.source || 'manual_verified').trim(),
      verifiedBy: String(auth.userId || req.body?.verifiedBy || 'user_verified').slice(0, 64),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.delete('/api/coding/stratum/notes/:noteId', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(
      req,
      req.query.workspaceId || req.body?.workspaceId,
      'member'
    );
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.deleteStratumL1Note({
      workspaceId: auth.workspaceId,
      sessionId: String(req.query.sessionId || req.body?.sessionId || '').trim(),
      noteId: String(req.params.noteId || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/stratum/ledger', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.recordStratumL2Entry({
      workspaceId: auth.workspaceId,
      sessionId: String(req.body?.sessionId || '').trim(),
      entry: req.body?.entry && typeof req.body.entry === 'object' ? req.body.entry : req.body || {},
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/stratum/episodes', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const serverTaint = ctx.serverSandbox.getWorkspaceTaintStatus?.(auth.workspaceId) || null;
    const serverTainted = Boolean(serverTaint?.workspaceTainted);
    const serverReasons = Array.isArray(serverTaint?.reasons) ? serverTaint.reasons.map(String) : [];
    const clientReasons = Array.isArray(req.body?.taintedReasons) ? req.body.taintedReasons.map(String) : [];
    const mergedTaintReasons = Array.from(new Set([...serverReasons, ...clientReasons]));
    const out = ctx.codingManager.recordSubtaskEpisode({
      workspaceId: auth.workspaceId,
      sessionId: String(req.body?.sessionId || '').trim(),
      episode: req.body?.episode && typeof req.body.episode === 'object' ? req.body.episode : req.body || {},
      racState: serverTainted ? { poisoned: true, taintSignals: serverReasons.length ? serverReasons : ['workspace_tainted'] } : null,
      tainted: serverTainted || Boolean(req.body?.tainted) || mergedTaintReasons.length > 0,
      taintedReasons: mergedTaintReasons,
      source: serverTainted ? 'untrusted_workspace' : String(req.body?.source || 'coding_subtask').trim(),
      verifiedBy: String(auth.userId || req.body?.verifiedBy || 'subtask_outcome').slice(0, 64),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/stratum/distill', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const serverTaint = ctx.serverSandbox.getWorkspaceTaintStatus?.(auth.workspaceId) || null;
    const serverTainted = Boolean(serverTaint?.workspaceTainted);
    const serverReasons = Array.isArray(serverTaint?.reasons) ? serverTaint.reasons.map(String) : [];
    const clientReasons = Array.isArray(req.body?.taintedReasons) ? req.body.taintedReasons.map(String) : [];
    const mergedTaintReasons = Array.from(new Set([...serverReasons, ...clientReasons]));
    const out = ctx.codingManager.distillCommitsToMemory({
      workspaceId: auth.workspaceId,
      sessionId: String(req.body?.sessionId || '').trim(),
      maxCommits: Number(req.body?.maxCommits) || 60,
      promoteToL1: Boolean(req.body?.promoteToL1),
      minConfidence: req.body?.minConfidence !== undefined ? Number(req.body.minConfidence) : 0.8,
      force: Boolean(req.body?.force),
      racState: serverTainted ? { poisoned: true, taintSignals: serverReasons.length ? serverReasons : ['workspace_tainted'] } : null,
      tainted: serverTainted || Boolean(req.body?.tainted) || mergedTaintReasons.length > 0,
      taintedReasons: mergedTaintReasons,
      source: serverTainted ? 'untrusted_workspace' : String(req.body?.source || 'memcoder_commit_history').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/stratum/playbook', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.getAcePlaybook({
      workspaceId: auth.workspaceId,
      sessionId: String(req.query.sessionId || '').trim(),
      query: String(req.query.query || req.query.q || '').trim(),
      activeFiles: parseQueryList(req.query.activeFiles),
      maxItems: Number(req.query.maxItems) || 12,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/stratum/playbook', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const serverTaint = ctx.serverSandbox.getWorkspaceTaintStatus?.(auth.workspaceId) || null;
    if (serverTaint?.workspaceTainted) {
      return res.status(403).json({ ok: false, blocked: true, error: 'Blocked: cannot mutate ACE playbook while workspace is tainted.' });
    }
    const out = ctx.codingManager.applyPlaybookDeltas({
      workspaceId: auth.workspaceId,
      sessionId: String(req.body?.sessionId || '').trim(),
      deltas: Array.isArray(req.body?.deltas) ? req.body.deltas : [],
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  // Boundary-only Dev-Server Probe (CommitJIT + Multimodal Playwright Escalation)
  app.post('/api/coding/sessions/:id/preview-probe', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = await ctx.codingManager.probeDevServerBoundary({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      devServerUrl: String(req.body?.devServerUrl || '').trim(),
      boundary: String(req.body?.boundary || 'ship').trim(),
      changedFiles: Array.isArray(req.body?.changedFiles) ? req.body.changedFiles : null,
      consoleErrors: Array.isArray(req.body?.consoleErrors) ? req.body.consoleErrors : [],
      needsVisualConfirmation: Boolean(req.body?.needsVisualConfirmation),
      force: Boolean(req.body?.force),
      timeoutMs: req.body?.timeoutMs,
    });
    return res.status(out.status ? out.status : 200).json(out);
  });

  // Lifecycle Hooks (.hooks.json)
  app.get('/api/coding/hooks', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.loadHooksConfig({ workspaceId: auth.workspaceId, sessionId: String(req.query.sessionId || '').trim() });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/hooks/run', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = await ctx.codingManager.runLifecycleHooks({
      workspaceId: auth.workspaceId,
      sessionId: String(req.body?.sessionId || '').trim(),
      event: String(req.body?.event || 'PreToolUse').trim(),
      toolName: String(req.body?.toolName || '').trim(),
      args: req.body?.args && typeof req.body.args === 'object' ? req.body.args : {},
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  // Modular Skills & Plugins (SKILL.md, plugin.json, /skill-doctor, plugin eval)
  app.get('/api/coding/skills', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.discoverSkillsAndPlugins({ workspaceId: auth.workspaceId, sessionId: String(req.query.sessionId || '').trim() });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/skills/load', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.loadSkillContent({
      workspaceId: auth.workspaceId,
      sessionId: String(req.query.sessionId || '').trim(),
      path: String(req.query.path || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/skills/doctor', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.runSkillDoctor({ workspaceId: auth.workspaceId, sessionId: String(req.query.sessionId || '').trim() });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/plugins/eval', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.evalPlugin({
      workspaceId: auth.workspaceId,
      sessionId: String(req.body?.sessionId || '').trim(),
      pluginPath: String(req.body?.pluginPath || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/plugins/install', async (req: Request, res: Response) => {
    if (!ctx.verifyExpressSameOrigin(req)) {
      return res.status(403).json({ ok: false, error: 'Cross-origin plugin install blocked.' });
    }
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = await ctx.codingManager.installGitPlugin({
      workspaceId: auth.workspaceId,
      sessionId: String(req.body?.sessionId || '').trim(),
      spec: String(req.body?.spec || '').trim(),
      ref: String(req.body?.ref || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/skills/resolve', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.resolveServerSkill({
      workspaceId: auth.workspaceId,
      sessionId: String(req.body?.sessionId || '').trim(),
      command: String(req.body?.command || '').trim(),
      mcpServers: Array.isArray(req.body?.mcpServers) ? req.body.mcpServers : [],
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  // Peer-to-Peer Agent Teams (Task Board, Direct Messaging, Permission Queue)
  app.get('/api/coding/team', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.getTeamState({
      workspaceId: auth.workspaceId,
      viewerName: String(req.query.viewer || 'coordinator').trim(),
    });
    return res.status(200).json(out);
  });

  app.post('/api/coding/team/tasks', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.createTeamTask({
      workspaceId: auth.workspaceId,
      title: String(req.body?.title || '').trim(),
      description: String(req.body?.description || '').trim(),
      priority: String(req.body?.priority || 'normal').trim(),
      blockedBy: Array.isArray(req.body?.blockedBy) ? req.body.blockedBy : [],
      provenanceId: Array.isArray(req.body?.provenanceId) ? req.body.provenanceId : [],
      tags: Array.isArray(req.body?.tags) ? req.body.tags : [],
      createdBy: String(auth.userId || req.body?.createdBy || 'coordinator').slice(0, 64),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/team/tasks/:taskId', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.updateTeamTask({
      workspaceId: auth.workspaceId,
      taskId: String(req.params.taskId || '').trim(),
      action: String(req.body?.action || 'claim').trim(),
      agentName: String(req.body?.agentName || auth.userId || 'worker-1').trim(),
      reason: String(req.body?.reason || '').trim(),
      flaggedBy: String(req.body?.flaggedBy || auth.userId || 'airlock').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/team/messages', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.sendTeamMessage({
      workspaceId: auth.workspaceId,
      from: String(req.body?.from || auth.userId || 'coordinator').trim(),
      to: String(req.body?.to || 'broadcast').trim(),
      body: String(req.body?.body || '').trim(),
      taskId: String(req.body?.taskId || '').trim(),
      replyToId: String(req.body?.replyToId || '').trim(),
      provenanceId: Array.isArray(req.body?.provenanceId) ? req.body.provenanceId : [],
      flagged: Boolean(req.body?.flagged),
      flagReason: String(req.body?.flagReason || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/team/quarantine', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.quarantineTeamOutput({
      workspaceId: auth.workspaceId,
      originId: String(req.body?.originId || '').trim(),
      reason: String(req.body?.reason || '').trim(),
      flaggedBy: String(req.body?.flaggedBy || auth.userId || 'airlock').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/team/messages/read', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.markTeamMessagesRead({
      workspaceId: auth.workspaceId,
      viewerName: String(req.body?.viewerName || 'coordinator').trim(),
    });
    return res.status(200).json(out);
  });

  app.post('/api/coding/team/permissions', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.requestTeamPermission({
      workspaceId: auth.workspaceId,
      agentName: String(req.body?.agentName || 'worker-1').trim(),
      toolName: String(req.body?.toolName || '').trim(),
      summary: String(req.body?.summary || '').trim(),
      risk: String(req.body?.risk || 'medium').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/team/permissions/:requestId', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.resolveTeamPermission({
      workspaceId: auth.workspaceId,
      requestId: String(req.params.requestId || '').trim(),
      decision: String(req.body?.decision || 'approved_once').trim(),
      decidedBy: String(auth.userId || 'user').slice(0, 64),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  // Phase 3: File-Driven Subagents (.agents/*.md, .claude/agents/*.md), Advisory Leases & 3-Layer Merge Gate
  app.get('/api/coding/subagents', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.discoverSubagents({
      workspaceId: auth.workspaceId,
      sessionId: String(req.query.sessionId || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/sessions/:id/subagents', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.discoverSubagents({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/team/leases', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.listTeamLeases({ workspaceId: auth.workspaceId });
    return res.status(200).json(out);
  });

  app.post('/api/coding/team/leases/acquire', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.acquireTeamLease({
      workspaceId: auth.workspaceId,
      owner: String(req.body?.owner || auth.userId || '').trim(),
      sessionId: String(req.body?.sessionId || '').trim(),
      branch: String(req.body?.branch || '').trim(),
      path: String(req.body?.path || '').trim(),
      symbol: String(req.body?.symbol || '').trim(),
      reason: String(req.body?.reason || '').trim(),
      ttlMs: req.body?.ttlMs !== undefined ? Number(req.body.ttlMs) : undefined,
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/team/leases/release', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.releaseTeamLease({
      workspaceId: auth.workspaceId,
      leaseId: String(req.body?.leaseId || '').trim(),
      owner: String(req.body?.owner || auth.userId || '').trim(),
      path: String(req.body?.path || '').trim(),
      symbol: String(req.body?.symbol || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/sessions/:id/merge-subagent', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = await ctx.codingManager.mergeSubagentWorktree({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      childSessionId: String(req.body?.childSessionId || '').trim(),
      childBranch: String(req.body?.childBranch || '').trim(),
      dryRun: req.body?.dryRun !== false,
      verifyCommand: String(req.body?.verifyCommand || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  // Category 4: Execution Security, OS Sandbox, Teleport / Resume & IDE Bridge
  app.get('/api/coding/sandbox/status', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.getSandboxStatus({ workspaceId: auth.workspaceId });
    return res.status(200).json(out);
  });

  app.get('/api/coding/security/policy', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.getPermissionPolicy({ workspaceId: auth.workspaceId });
    return res.status(200).json(out);
  });

  app.post('/api/coding/security/policy', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const ALLOWED_MODES = new Set(['auto', 'manual', 'plan', 'acceptedits', 'read_only']);
    const patch: Record<string, any> = {};
    if (req.body?.mode !== undefined) {
      const requestedMode = String(req.body.mode || '').trim();
      if (!ALLOWED_MODES.has(requestedMode.toLowerCase())) {
        return res.status(400).json({
          ok: false,
          error: `Unsupported permission mode "${requestedMode}". Client-side bypass modes are disabled; use auto, manual, plan, acceptEdits, or read_only.`,
        });
      }
      patch.mode = requestedMode;
    }
    if (req.body?.sandboxEnabled !== undefined) patch.sandboxEnabled = Boolean(req.body.sandboxEnabled);
    if (req.body?.networkIsolated !== undefined) patch.networkIsolated = Boolean(req.body.networkIsolated);
    if (req.body?.allowCompoundShellInSandbox !== undefined) patch.allowCompoundShellInSandbox = Boolean(req.body.allowCompoundShellInSandbox);
    if (Array.isArray(req.body?.allowRules)) patch.allowRules = req.body.allowRules;
    if (Array.isArray(req.body?.askRules)) patch.askRules = req.body.askRules;
    if (Array.isArray(req.body?.denyRules)) patch.denyRules = req.body.denyRules;
    const out = ctx.codingManager.updatePermissionPolicy({ workspaceId: auth.workspaceId, patch });
    return res.status(200).json(out);
  });

  app.post('/api/coding/security/preview', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const commandLine = String(req.body?.commandLine || '').trim();
    const toolName = String(req.body?.toolName || 'code_exec').trim();
    const out = ctx.codingManager.previewExecPermission({
      workspaceId: auth.workspaceId,
      commandLine,
      toolName,
    });
    const autoModeVerdict = evaluateDeterministicAutoModePolicy({
      toolName,
      args: { commandLine },
      accessLevel: 'write',
      userIntentText: commandLine,
      authorRole: 'user',
    });
    return res.status(200).json({ ...out, autoModeVerdict });
  });

  app.get('/api/coding/teleport', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.listTeleportBundles({ workspaceId: auth.workspaceId });
    return res.status(200).json(out);
  });

  app.post('/api/coding/teleport', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = await ctx.codingManager.createTeleportBundle({
      workspaceId: auth.workspaceId,
      sessionId: String(req.body?.sessionId || '').trim(),
      sourceSurface: String(req.body?.sourceSurface || 'web').trim(),
      targetSurface: String(req.body?.targetSurface || 'cli').trim(),
      threadId: String(req.body?.threadId || 'thread-coordinator').trim(),
      threadTitle: String(req.body?.threadTitle || 'Coordinator').trim(),
      recentTurns: Array.isArray(req.body?.recentTurns) ? req.body.recentTurns : [],
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/resume', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.resumeTeleportBundle({
      workspaceId: auth.workspaceId,
      codeOrId: String(req.body?.code || req.body?.codeOrId || '').trim(),
      bundleJson: String(req.body?.bundleJson || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/ide-config', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const proto = String(req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
    const host = String(req.get('x-forwarded-host') || req.get('host') || 'localhost:3000').split(',')[0].trim();
    const origin = `${proto}://${host}`;
    const out = ctx.codingManager.getIdeConfig({
      ide: String(req.query.ide || 'vscode').trim(),
      origin,
    });
    return res.status(200).json(out);
  });

  // Category 5: Code-Pack Repo/CI Slot Connectors & Live Repo Brief
  app.get('/api/coding/connectors', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.getCodeSlotConnectors({ workspaceId: auth.workspaceId });
    return res.status(200).json(out);
  });

  app.put('/api/coding/connectors/:slotId', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = await ctx.codingManager.upsertCodeSlotConnector({
      workspaceId: auth.workspaceId,
      slotId: String(req.params.slotId || '').trim(),
      input: req.body || {},
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.delete('/api/coding/connectors/:slotId', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(
      req,
      req.query.workspaceId || req.body?.workspaceId,
      'member'
    );
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.deleteCodeSlotConnector({
      workspaceId: auth.workspaceId,
      slotId: String(req.params.slotId || '').trim(),
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.get('/api/coding/brief', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = ctx.codingManager.getCodePackBrief({ workspaceId: auth.workspaceId });
    return res.status(200).json(out);
  });

  app.get('/api/coding/trajectories', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.query.workspaceId, 'viewer');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const sessionId = String(req.query.sessionId || '').trim();
    const harnessVersion = String(req.query.harnessVersion || '').trim();
    const source = String(req.query.source || '').trim();
    const limit = Math.max(1, Math.min(250, Number(req.query.limit) || 50));
    if (String(req.query.format || '').toLowerCase() === 'jsonl') {
      const exp = ctx.codingManager.exportLegoRlTrajectoriesJsonl({
        workspaceId: auth.workspaceId,
        sessionId,
        harnessVersion,
        source,
        limit,
      });
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      return res.status(200).send(exp.jsonl || '');
    }
    const out = ctx.codingManager.listLegoRlTrajectories({
      workspaceId: auth.workspaceId,
      sessionId,
      harnessVersion,
      source,
      limit,
    });
    const tuning = analyzeTrajectoryForRoutingTuning(out.trajectories || []);
    return res.status(200).json({ ...out, tuning });
  });

  app.post('/api/coding/trajectories/tune', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const sessionId = String(req.body?.sessionId || '').trim();
    const harnessVersion = String(req.body?.harnessVersion || '').trim();
    const limit = Math.max(1, Math.min(250, Number(req.body?.limit) || 100));
    const apply = req.body?.apply !== false;
    const listed = ctx.codingManager.listLegoRlTrajectories({
      workspaceId: auth.workspaceId,
      sessionId,
      harnessVersion,
      limit,
    });
    const pilotRouter = apply ? ctx.getPilotRouterForWorkspace?.(auth.workspaceId) : null;
    const cscrRouter = apply ? ctx.getCscrRouterForWorkspace?.(auth.workspaceId) : null;
    const tuned = replayTrajectoryIntoRouters({
      trajectories: listed.trajectories || [],
      pilotRouter,
      cscrRouter,
    });
    return res.status(200).json({
      ok: true,
      workspaceId: auth.workspaceId,
      applied: Boolean(apply && (pilotRouter || cscrRouter)),
      ...tuned,
    });
  });

  app.delete('/api/coding/sessions/:id', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(
      req,
      req.query.workspaceId || req.body?.workspaceId,
      'member'
    );
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = await ctx.codingManager.closeSession({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      removeBranch: req.query.removeBranch === '1',
    });
    return res.status(out.ok ? 200 : (out.status || 404)).json(out);
  });
}
