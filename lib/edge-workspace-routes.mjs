// Multi-Tenant Workspaces, Invites, RBAC, Quotas & BYOK Routes extracted from server-edge.mjs.
import {
  hasMinimumRole,
  sanitizeTenantId,
} from '../web/lib/tenancy-core.mjs';

export function registerEdgeWorkspaceRoutes({
  authService,
  defaultCtx,
  getWorkspaceContextAsync,
  quotaPolicy,
  requireAuth,
  router,
  serverRunStore,
} = {}) {
  if (!router) return;
  router.get('/workspaces', requireAuth, async (req, res) => {
    const workspaces = await authService.listWorkspacesForUser(req.edgeAuth.userId);
    res.json({
      ok: true,
      user: req.edgeAuth.user,
      activeWorkspace: req.edgeAuth.activeWorkspace,
      role: req.edgeAuth.role,
      workspaces,
    });
  });

  router.post('/workspaces', requireAuth, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = await authService.createWorkspace({
      userId: req.edgeAuth.userId,
      name: body.name || '',
      kind: body.kind || 'team',
      activeDomainPackId: body.activeDomainPackId || defaultCtx.getActiveDomainPack().id,
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    await getWorkspaceContextAsync(out.workspace.workspaceId);
    const workspaces = await authService.listWorkspacesForUser(req.edgeAuth.userId);
    res.status(201).json({ ok: true, workspace: out.workspace, workspaces });
  });

  const handleWorkspaceSwitch = async (req, res) => {
    const targetWs = String(req.params.id || req.body?.workspaceId || '').trim();
    const out = await authService.switchActiveWorkspace({
      sessionId: req.edgeAuth.sessionId,
      userId: req.edgeAuth.userId,
      workspaceId: targetWs,
    });
    if (!out.ok) return res.status(out.status || 403).json({ error: out.error });
    req.wsCtx = await getWorkspaceContextAsync(out.activeWorkspace.workspaceId);
    const workspaces = await authService.listWorkspacesForUser(req.edgeAuth.userId);
    res.json({ ok: true, activeWorkspace: out.activeWorkspace, role: out.role, workspaces });
  };

  router.post('/workspaces/switch', requireAuth, handleWorkspaceSwitch);
  router.post('/workspaces/:id/switch', requireAuth, handleWorkspaceSwitch);

  router.get('/workspaces/:id/members', requireAuth, async (req, res) => {
    const wsId = sanitizeTenantId(req.params.id, '');
    if (!wsId) return res.status(400).json({ error: 'Invalid workspaceId' });
    const myRole = req.edgeAuth.mode === 'bearer'
      ? 'owner'
      : await authService.getMemberRole(wsId, req.edgeAuth.userId);
    if (!myRole) return res.status(403).json({ error: 'Access denied to workspace.' });
    const members = await authService.listMembers(wsId);
    const invites = hasMinimumRole(myRole, 'admin') ? await authService.listInvites(wsId) : [];
    res.json({ ok: true, workspaceId: wsId, myRole, members, invites });
  });

  router.post('/workspaces/:id/invites', requireAuth, async (req, res) => {
    const wsId = sanitizeTenantId(req.params.id, '');
    if (!wsId) return res.status(400).json({ error: 'Invalid workspaceId' });
    const actorRole = req.edgeAuth.mode === 'bearer'
      ? 'owner'
      : await authService.getMemberRole(wsId, req.edgeAuth.userId);
    if (!actorRole || !hasMinimumRole(actorRole, 'admin')) {
      return res.status(403).json({ error: 'Admin or owner role required to invite members.' });
    }
    const out = await authService.createInvite({
      workspaceId: wsId,
      actorUserId: req.edgeAuth.userId,
      actorRole,
      email: req.body?.email || '',
      role: req.body?.role || 'member',
      ttlDays: req.body?.ttlDays || 7,
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    res.status(201).json(out);
  });

  router.delete('/workspaces/:id/invites/:inviteId', requireAuth, async (req, res) => {
    const wsId = sanitizeTenantId(req.params.id, '');
    const actorRole = req.edgeAuth.mode === 'bearer'
      ? 'owner'
      : await authService.getMemberRole(wsId, req.edgeAuth.userId);
    if (!actorRole || !hasMinimumRole(actorRole, 'admin')) {
      return res.status(403).json({ error: 'Admin or owner role required.' });
    }
    const out = await authService.revokeInvite({ workspaceId: wsId, inviteId: req.params.inviteId });
    res.json(out);
  });

  router.post('/workspaces/invites/accept', requireAuth, async (req, res) => {
    const out = await authService.acceptInvite({
      userId: req.edgeAuth.userId,
      userEmail: req.edgeAuth.user?.email || '',
      token: req.body?.token || '',
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    await getWorkspaceContextAsync(out.workspace.workspaceId);
    const workspaces = await authService.listWorkspacesForUser(req.edgeAuth.userId);
    res.json({ ok: true, workspace: out.workspace, role: out.role, workspaces });
  });

  router.patch('/workspaces/:id/members/:userId', requireAuth, async (req, res) => {
    const wsId = sanitizeTenantId(req.params.id, '');
    const actorRole = req.edgeAuth.mode === 'bearer'
      ? 'owner'
      : await authService.getMemberRole(wsId, req.edgeAuth.userId);
    if (!actorRole || !hasMinimumRole(actorRole, 'admin')) {
      return res.status(403).json({ error: 'Admin or owner role required to change member roles.' });
    }
    const out = await authService.updateMemberRole({
      workspaceId: wsId,
      actorRole,
      targetUserId: req.params.userId,
      nextRole: req.body?.role || '',
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    res.json(out);
  });

  router.delete('/workspaces/:id/members/:userId', requireAuth, async (req, res) => {
    const wsId = sanitizeTenantId(req.params.id, '');
    const actorRole = req.edgeAuth.mode === 'bearer'
      ? 'owner'
      : await authService.getMemberRole(wsId, req.edgeAuth.userId);
    if (!actorRole) return res.status(403).json({ error: 'Access denied.' });
    const out = await authService.removeMember({
      workspaceId: wsId,
      actorUserId: req.edgeAuth.userId,
      actorRole,
      targetUserId: req.params.userId,
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    res.json(out);
  });

  router.get('/workspaces/:id/quota-byok', requireAuth, async (req, res) => {
    const wsId = sanitizeTenantId(req.params.id, '');
    const role = req.edgeAuth.mode === 'bearer'
      ? 'owner'
      : await authService.getMemberRole(wsId, req.edgeAuth.userId);
    if (!role) return res.status(403).json({ error: 'Access denied.' });
    const ws = await authService.getWorkspaceRecord(wsId);
    if (!ws) return res.status(404).json({ error: 'Workspace not found.' });
    const ctx = await getWorkspaceContextAsync(wsId);
    const activeRunsCount = (serverRunStore?.countActiveRunningRunsAsync
      ? await serverRunStore.countActiveRunningRunsAsync({ workspaceId: wsId })
      : serverRunStore?.countActiveRunningRuns?.({ workspaceId: wsId })) || 0;
    res.json({
      ok: true,
      workspaceId: wsId,
      role,
      hasByok: ws.hasByok,
      quotaPolicy: ws.quotaPolicy,
      quota: ctx.getQuotaSummary(),
      activeRunsCount,
    });
  });

  router.put('/workspaces/:id/byok', requireAuth, async (req, res) => {
    const wsId = sanitizeTenantId(req.params.id, '');
    const actorRole = req.edgeAuth.mode === 'bearer'
      ? 'owner'
      : await authService.getMemberRole(wsId, req.edgeAuth.userId);
    if (!actorRole || !hasMinimumRole(actorRole, 'admin')) {
      return res.status(403).json({ error: 'Admin or owner role required to configure BYOK keys.' });
    }
    const out = await authService.setWorkspaceByokKey({
      workspaceId: wsId,
      apiKey: req.body?.apiKey || '',
    });
    res.json(out);
  });

  router.put('/workspaces/:id/quota-policy', requireAuth, async (req, res) => {
    const wsId = sanitizeTenantId(req.params.id, '');
    const actorRole = req.edgeAuth.mode === 'bearer'
      ? 'owner'
      : await authService.getMemberRole(wsId, req.edgeAuth.userId);
    if (!actorRole || !hasMinimumRole(actorRole, 'admin')) {
      return res.status(403).json({ error: 'Admin or owner role required to update quota policy.' });
    }
    const out = await authService.updateWorkspaceQuotaPolicy({
      workspaceId: wsId,
      quotaPolicy: req.body?.quotaPolicy || req.body || {},
    });
    res.json(out);
  });
}
