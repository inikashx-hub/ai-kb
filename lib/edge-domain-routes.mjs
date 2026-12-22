// Edge parity routes for durable agent runs, jobs, and sandbox workspace status.

export function registerEdgeDomainRoutes({
  emitBroadcast,
  sha256Hex,
  router,
  requireAuth,
  requireRole,
  serverRunStore,
  serverJobStore,
  serverSandbox,
  dockerSandboxAdapter,
  gmailPubSubTopic,
  watchPublicBaseUrl,
} = {}) {
  if (!router) return;
  const authMw = typeof requireAuth === 'function' ? requireAuth : (_req, _res, next) => next();
  const roleMw = typeof requireRole === 'function' ? requireRole('admin') : (_req, _res, next) => next();

  router.get('/runs', authMw, async (req, res) => {
    try {
      const workspaceId = String(req.query?.workspaceId || req.user?.workspaceId || 'default');
      const limit = Math.max(1, Math.min(200, Number(req.query?.limit) || 50));
      const runs =
        serverRunStore && typeof serverRunStore.listRuns === 'function'
          ? await serverRunStore.listRuns({ workspaceId, limit })
          : [];
      res.json({ ok: true, workspaceId, runs });
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err?.message || 'Failed to list runs.') });
    }
  });

  router.get('/runs/:runId', authMw, async (req, res) => {
    try {
      const runId = String(req.params.runId || '');
      const run =
        serverRunStore && typeof serverRunStore.getRun === 'function'
          ? await serverRunStore.getRun(runId)
          : null;
      if (!run) {
        res.status(404).json({ ok: false, error: 'Run not found.' });
        return;
      }
      res.json({ ok: true, run });
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err?.message || 'Failed to fetch run.') });
    }
  });

  router.get('/jobs', authMw, async (req, res) => {
    try {
      const workspaceId = String(req.query?.workspaceId || req.user?.workspaceId || 'default');
      const jobs =
        serverJobStore && typeof serverJobStore.listJobs === 'function'
          ? await serverJobStore.listJobs({ workspaceId })
          : [];
      res.json({ ok: true, workspaceId, jobs });
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err?.message || 'Failed to list jobs.') });
    }
  });

  router.get('/sandbox/status', authMw, async (_req, res) => {
    try {
      const sandboxReady = Boolean(serverSandbox);
      const dockerReady = Boolean(dockerSandboxAdapter);
      res.json({
        ok: true,
        sandboxReady,
        dockerReady,
        watchPublicBaseUrl: watchPublicBaseUrl || '',
        gmailWatchConfigured: Boolean(gmailPubSubTopic),
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err?.message || 'Failed to read sandbox status.') });
    }
  });

  router.post('/watch/gmail/webhook', roleMw, async (req, res) => {
    try {
      const raw = JSON.stringify(req.body || {});
      const digest = typeof sha256Hex === 'function' ? sha256Hex(raw) : '';
      if (typeof emitBroadcast === 'function') {
        emitBroadcast({ type: 'gmail_watch_event', digest, ts: Date.now() });
      }
      res.json({ ok: true, received: true, digest });
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err?.message || 'Failed to process watch event.') });
    }
  });
}
