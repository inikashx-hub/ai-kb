import type { Express, Request, Response } from 'express';
import type { ServerRuntimeContext } from '../types.js';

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
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: String(err?.message || 'Failed to list workspace files') });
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
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: String(err?.message || 'Failed to read workspace file') });
    }
  });

  app.post('/api/sandbox/write', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    try {
      const workspaceId = auth.workspaceId;
      const out = await ctx.serverSandbox.writeFile(workspaceId, req.body?.path || '', req.body?.content ?? '');
      return res.status(out.ok ? 200 : 400).json(out);
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: String(err?.message || 'Failed to write workspace file') });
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
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: String(err?.message || 'Failed to run code in Cloud VM') });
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
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: String(err?.message || 'Failed to run VM tool in Cloud VM') });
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
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: String(err?.message || 'Failed to snapshot workspace') });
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
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: String(err?.message || 'Failed to hydrate workspace') });
    }
  });

  app.post('/api/sandbox/hibernate', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    try {
      const workspaceId = auth.workspaceId;
      const out = await ctx.getActiveServerSandboxAdapter().hibernate(workspaceId);
      return res.json(out);
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: String(err?.message || 'Failed to hibernate workspace') });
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
      contextLines: Number(req.query.contextLines) || 0,
      maxResults: Number(req.query.maxResults) || 60,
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
      oldText: req.body?.oldText ?? '',
      newText: req.body?.newText ?? '',
      replaceAll: Boolean(req.body?.replaceAll),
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
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
  });

  app.post('/api/coding/sessions/:id/exec', async (req: Request, res: Response) => {
    const auth = await ctx.authorizeExpressSandboxTenantRequest(req, req.body?.workspaceId, 'member');
    if (!auth.ok) return res.status(auth.status || 403).json({ ok: false, error: auth.error });
    const out = await ctx.codingManager.execInSession({
      workspaceId: auth.workspaceId,
      sessionId: String(req.params.id || '').trim(),
      command: req.body?.command || '',
      args: Array.isArray(req.body?.args) ? req.body.args : [],
      cwd: req.body?.cwd || '',
      timeoutMs: req.body?.timeoutMs,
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
    });
    return res.status(out.ok ? 200 : (out.status || 400)).json(out);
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
