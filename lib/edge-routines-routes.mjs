// Notifications, Reminders, Routines, Shares, Quota, Pilot, Push & Credentials Routes extracted from server-edge.mjs.
import fs from 'fs';
import path from 'path';
import {
  CODE_PACK_ROUTINE_TEMPLATES,
  getPackRoutineTemplates,
} from '../web/lib/duet-core.mjs';
import {
  makeThreadUid,
  parseArtifactsFromResponse,
} from '../web/lib/project-core.mjs';
import { sanitizeVaultPackId } from '../web/lib/workspace-vault-core.mjs';
import {
  getOnePasswordStatus,
  listOnePasswordItems,
} from '../server-onepassword.mjs';
import { computeQuotaPressureSnapshot } from '../server-keys.mjs';

export function registerEdgeRoutinesRoutes({
  emitBroadcast,
  fetchImpl,
  getCscrRouterForWorkspace,
  getPilotRouterForWorkspace,
  getRequestOriginInfo,
  realRoot,
  requireAuth,
  requireRole,
  router,
} = {}) {
  if (!router) return;
  router.post('/notifications/read', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (ids.length) {
      const stmt = ctx.wsDb.prepare('UPDATE notifications SET read = 1 WHERE id = ?');
      for (const id of ids.slice(0, 50)) stmt.run(String(id));
    } else {
      ctx.wsDb.prepare('UPDATE notifications SET read = 1').run();
    }
    res.json({ ok: true });
  });

  router.get('/reminders', requireAuth, (req, res) => {
    res.json({ ok: true, reminders: req.wsCtx.listReminders() });
  });

  router.post('/reminders', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const reminder = ctx.createReminder(req.body || {});
    emitBroadcast({ type: 'reminder_scheduled', workspaceId: ctx.workspaceId, reminder });
    res.status(201).json({ ok: true, reminder });
  });

  router.delete('/reminders/:id', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const id = String(req.params.id || '');
    ctx.wsDb.prepare('DELETE FROM reminders WHERE id = ?').run(id);
    emitBroadcast({ type: 'reminder_deleted', workspaceId: ctx.workspaceId, reminderId: id });
    res.json({ ok: true, deleted: true });
  });

  router.get('/routines', requireAuth, (req, res) => {
    const pack = req.wsCtx.getActiveDomainPack();
    const templates = getPackRoutineTemplates(pack);
    res.json({ ok: true, routines: req.wsCtx.listRoutines(), templates, codeTemplates: CODE_PACK_ROUTINE_TEMPLATES });
  });

  router.post('/routines/regression-event', requireAuth, requireRole('member'), async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = await req.wsCtx.triggerRegressionRecurrence(body);
    if (!out?.ok) return res.status(400).json({ ok: false, error: out?.reason || 'Invalid regression event' });
    return res.status(out.triggered?.length ? 202 : 200).json(out);
  });

  router.post('/routines', requireAuth, requireRole('member'), (req, res) => {
    if (!req.body || typeof req.body !== 'object' || !String(req.body.goalPrompt || '').trim()) {
      return res.status(400).json({ error: 'goalPrompt is required' });
    }
    const saved = req.wsCtx.upsertRoutineRecord(req.body);
    res.status(201).json({ ok: true, routine: saved });
  });

  router.put('/routines/:id', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const id = String(req.params.id || '').trim();
    const existing = ctx.listRoutines().find(r => r.id === id);
    if (!existing) return res.status(404).json({ error: 'Routine not found' });
    const saved = ctx.upsertRoutineRecord({ ...existing, ...(req.body || {}), id });
    res.json({ ok: true, routine: saved });
  });

  router.delete('/routines/:id', requireAuth, requireRole('member'), (req, res) => {
    req.wsCtx.wsDb.prepare('DELETE FROM routines WHERE id = ?').run(String(req.params.id || ''));
    res.json({ ok: true, deleted: true });
  });

  router.post('/routines/:id/run', requireAuth, requireRole('member'), async (req, res) => {
    const out = await req.wsCtx.triggerRoutineById(String(req.params.id || ''), 'manual', {
      overrideQuota: req.body?.overrideQuota === true,
    });
    if (!out) return res.status(404).json({ error: 'Routine not found' });
    if (out.quotaExceeded) {
      return res.status(429).json({
        error: `Autonomous quota limit reached (${out.quota.used5hAutonomous}/${out.quota.max5hAutonomous} in 5h). Interactive chat remains active.`,
        quotaExceeded: true,
        quota: out.quota,
      });
    }
    if (out.missingKey) {
      return res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.',
        code: 'MISSING_API_KEY',
      });
    }
    res.status(202).json({ ok: true, ...out });
  });

  router.get('/routines/:id/runs', requireAuth, (req, res) => {
    const ctx = req.wsCtx;
    const id = String(req.params.id || '').trim();
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 40));
    const routine = ctx.listRoutines().find(r => r.id === id);
    if (!routine) return res.status(404).json({ error: 'Routine not found' });
    return res.json({ ok: true, routineId: id, runs: ctx.listRoutineRuns(id, limit) });
  });

  router.get('/routines/:id/runs/:runId', requireAuth, (req, res) => {
    const id = String(req.params.id || '').trim();
    const runId = String(req.params.runId || '').trim();
    const run = req.wsCtx.getRoutineRunEntry(id, runId);
    if (!run) return res.status(404).json({ error: 'Routine run not found' });
    return res.json({ ok: true, run });
  });

  router.get('/routines/:id/webhook-secret', requireAuth, requireRole('admin'), (req, res) => {
    const out = req.wsCtx.revealRoutineWebhookSecret(String(req.params.id || '').trim());
    if (!out) return res.status(404).json({ error: 'Routine not found' });
    return res.json({ ok: true, routineId: out.id, webhookSecret: out.webhookSecret });
  });

  router.post('/routines/:id/webhook-secret/rotate', requireAuth, requireRole('admin'), (req, res) => {
    const out = req.wsCtx.rotateRoutineWebhookSecret(String(req.params.id || '').trim());
    if (!out) return res.status(404).json({ error: 'Routine not found' });
    return res.json({ ok: true, routineId: out.id, webhookSecret: out.webhookSecret, updatedAt: out.updatedAt });
  });

  router.post('/shares', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const threadId = String(body.threadId || '').trim();
    let threadObj = body.thread && typeof body.thread === 'object' ? body.thread : null;
    if (!threadObj && threadId) {
      const row = ctx.wsDb.prepare('SELECT data_json FROM threads WHERE id = ?').get(threadId);
      if (row) {
        try { threadObj = JSON.parse(row.data_json); } catch {}
      }
    }
    const rawNodes = Array.isArray(body.nodes)
      ? body.nodes
      : Array.isArray(threadObj?.nodes)
        ? threadObj.nodes
        : [];
    const sanitizedNodes = rawNodes.slice(-40).map(n => ({
      role: n?.role === 'user' ? 'user' : 'model',
      text: String(n?.text || ''),
    }));
    const rawArtifacts = Array.isArray(body.artifacts)
      ? body.artifacts.slice(0, 10).map(a => ({
          id: String(a?.id || makeThreadUid('art')).slice(0, 64),
          title: String(a?.title || 'Deliverable Artifact').slice(0, 140),
          type: String(a?.type || 'markdown').slice(0, 32),
          content: String(a?.content || '').slice(0, 120_000),
          version: Number(a?.version || 1) || 1,
        }))
      : sanitizedNodes.flatMap((n, idx) =>
          n.role === 'model' ? parseArtifactsFromResponse(n.text, `sh-${idx}`).artifacts : []
        );
    if (!threadObj && !sanitizedNodes.length && !rawArtifacts.length) {
      return res.status(404).json({ error: 'Thread or deliverable not found to share' });
    }
    const shareTitle = String(body.title || threadObj?.title || rawArtifacts[0]?.title || 'Shared Deliverable').trim().slice(0, 140);
    const snap = ctx.createShareRecord({
      title: shareTitle,
      role: body.role || threadObj?.role || 'worker',
      updatedAt: threadObj?.updatedAt || new Date().toISOString().slice(0, 10),
      nodes: sanitizedNodes,
      artifacts: rawArtifacts,
    });
    const { origin } = getRequestOriginInfo(req);
    const sharePath = `/s/${snap.token}`;
    return res.status(201).json({
      ok: true,
      token: snap.token,
      sharePath,
      shareUrl: `${origin}${sharePath}`,
      share: snap,
    });
  });

  router.delete('/shares/:token', requireAuth, requireRole('member'), (req, res) => {
    const token = String(req.params.token || '').trim();
    const deleted = req.wsCtx.deleteShareRecord(token);
    return res.json({ ok: true, token, deleted });
  });

  router.get('/quota', requireAuth, (req, res) => {
    const quota = req.wsCtx.getQuotaSummary();
    let quotaToday = null;
    try {
      const trackerQuotaPath = path.resolve(realRoot, 'tracker', 'quota_today.json');
      if (fs.existsSync(trackerQuotaPath)) {
        quotaToday = JSON.parse(fs.readFileSync(trackerQuotaPath, 'utf8'));
      }
    } catch {}
    const quotaPressure = computeQuotaPressureSnapshot({ quotaSummary: quota, quotaToday });
    const pilotRouter = typeof getPilotRouterForWorkspace === 'function' ? getPilotRouterForWorkspace(req.edgeAuth.workspaceId) : null;
    const cscrRouter = typeof getCscrRouterForWorkspace === 'function' ? getCscrRouterForWorkspace(req.edgeAuth.workspaceId) : null;
    res.json({
      ok: true,
      workspaceId: req.edgeAuth.workspaceId,
      quota,
      quotaToday,
      quotaPressure,
      pilotRouting: pilotRouter?.getTelemetry?.() || null,
      cscrRouting: cscrRouter?.getTelemetry?.() || null,
    });
  });

  router.get('/routing/pilot', requireAuth, (req, res) => {
    const quota = req.wsCtx.getQuotaSummary();
    let quotaToday = null;
    try {
      const trackerQuotaPath = path.resolve(realRoot, 'tracker', 'quota_today.json');
      if (fs.existsSync(trackerQuotaPath)) {
        quotaToday = JSON.parse(fs.readFileSync(trackerQuotaPath, 'utf8'));
      }
    } catch {}
    const quotaPressure = computeQuotaPressureSnapshot({ quotaSummary: quota, quotaToday });
    const pilotRouter = typeof getPilotRouterForWorkspace === 'function' ? getPilotRouterForWorkspace(req.edgeAuth.workspaceId) : null;
    const cscrRouter = typeof getCscrRouterForWorkspace === 'function' ? getCscrRouterForWorkspace(req.edgeAuth.workspaceId) : null;
    res.json({
      ok: true,
      workspaceId: req.edgeAuth.workspaceId,
      quotaPressure,
      telemetry: pilotRouter?.getTelemetry?.() || null,
      cscrTelemetry: cscrRouter?.getTelemetry?.() || null,
    });
  });

  router.post('/routing/pilot/reset', requireAuth, requireRole('member'), (req, res) => {
    const pilotRouter = typeof getPilotRouterForWorkspace === 'function' ? getPilotRouterForWorkspace(req.edgeAuth.workspaceId) : null;
    const cscrRouter = typeof getCscrRouterForWorkspace === 'function' ? getCscrRouterForWorkspace(req.edgeAuth.workspaceId) : null;
    pilotRouter?.reset?.();
    cscrRouter?.reset?.();
    res.json({
      ok: true,
      workspaceId: req.edgeAuth.workspaceId,
      telemetry: pilotRouter?.getTelemetry?.() || null,
      cscrTelemetry: cscrRouter?.getTelemetry?.() || null,
    });
  });

  router.get('/push/vapid-public-key', requireAuth, async (req, res) => {
    const v = await req.wsCtx.getOrCreateVapidKeys();
    res.json({ ok: true, publicKey: v.publicKey });
  });

  router.post('/push/subscribe', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const sub = req.body?.subscription || req.body || {};
    const endpoint = String(sub.endpoint || '').trim();
    const p256dh = String(sub.keys?.p256dh || '').trim();
    const auth = String(sub.keys?.auth || '').trim();
    if (!/^https:\/\//i.test(endpoint) || !p256dh || !auth) {
      return res.status(400).json({ error: 'Valid HTTPS Web Push subscription is required.' });
    }
    const nowIso = new Date().toISOString();
    ctx.wsDb.prepare(
      'INSERT INTO push_subscriptions (endpoint, p256dh, auth, label, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, label=excluded.label, updated_at=excluded.updated_at'
    ).run(endpoint, p256dh, auth, String(req.body?.label || 'Browser Device').slice(0, 64), nowIso, nowIso);
    res.json({ ok: true, subscribed: true });
  });

  router.post('/push/unsubscribe', requireAuth, requireRole('member'), (req, res) => {
    const endpoint = String(req.body?.endpoint || '').trim();
    if (endpoint) req.wsCtx.wsDb.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
    res.json({ ok: true, subscribed: false });
  });

  router.post('/push/test', requireAuth, requireRole('member'), async (req, res) => {
    const result = await req.wsCtx.dispatchWebPush({
      title: 'AI KB Duet Push Test',
      body: 'Background alerts & approval notifications are active on this device.',
      kind: 'test',
      url: '/?mode=home',
    });
    res.json({ ok: true, ...result });
  });

  router.post('/workspace/schedule-digest', requireAuth, requireRole('admin'), (req, res) => {
    const raw = req.body && typeof req.body === 'object' ? req.body : {};
    const saved = req.wsCtx.saveScheduleDigestPayload(raw, new Date().toISOString());
    res.json({ ok: true, updatedAt: saved.updatedAt });
  });

  router.get('/workspace/schedule-digest', requireAuth, (req, res) => {
    const row = req.wsCtx.wsDb.prepare('SELECT content, updated_at FROM workspace_docs WHERE key_path = ?').get('workspace/schedule_digest.json');
    if (!row) return res.json({ ok: true, digest: null });
    try {
      return res.json({ ok: true, digest: JSON.parse(row.content), updatedAt: row.updated_at });
    } catch {
      return res.json({ ok: true, digest: null });
    }
  });

  router.get('/workspace/tokens/status', requireAuth, requireRole('admin'), async (req, res) => {
    const ctx = req.wsCtx;
    const reqPackId = String(req.get('x-domain-pack-id') || req.query.packId || req.query.domainPackId || '').trim();
    const pack = ctx.getActiveDomainPack(reqPackId);
    await ctx.resolveVaultedTokensAsync({ packId: pack.id, slotDefs: pack.workspaceSlots }).catch(() => ({}));
    const slots = await ctx.getWorkspaceVaultStatusesAsync({ packId: pack.id, slotDefs: pack.workspaceSlots });
    res.json({ ok: true, packId: pack.id, slots });
  });

  router.post('/workspace/tokens', requireAuth, requireRole('admin'), async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const reqPackId = sanitizeVaultPackId(req.get('x-domain-pack-id') || body.packId || body.domainPackId || ctx.getActiveDomainPack().id);
    const pack = ctx.getActiveDomainPack(reqPackId);
    const entries = Array.isArray(body.slots)
      ? body.slots
      : Array.isArray(body.entries)
        ? body.entries
        : [body];
    const out = await ctx.upsertWorkspaceVaultTokensAsync(entries, {
      packId: pack.id,
      slotDefs: pack.workspaceSlots,
    });
    if (!out.ok || !out.updatedSlots.length) {
      return res.status(400).json({ error: 'Valid Workspace slot and OAuth accessToken are required.', packId: pack.id });
    }
    if (body.syncDigest !== false) {
      void ctx.refreshScheduleDigestFromVaultAsync({ force: false, packId: pack.id }).catch(() => {});
    }
    return res.json({
      ok: true,
      packId: out.packId,
      updatedSlots: out.updatedSlots,
      slots: out.statuses,
    });
  });

  router.delete('/workspace/tokens/:slot', requireAuth, requireRole('admin'), async (req, res) => {
    const slot = String(req.params.slot || '').trim();
    const reqPackId = String(req.get('x-domain-pack-id') || req.query.packId || req.query.domainPackId || '').trim();
    const out = await req.wsCtx.deleteVaultedSlotTokenAsync({ packId: reqPackId, slot });
    res.json({
      ok: true,
      removed: out.removed,
      packId: out.packId,
      slots: out.statuses,
    });
  });

  router.post('/workspace/sync-digest', requireAuth, requireRole('admin'), async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const reqPackId = String(req.get('x-domain-pack-id') || body.packId || body.domainPackId || '').trim();
    try {
      const out = await ctx.refreshScheduleDigestFromVaultAsync({ force: true, packId: reqPackId });
      return res.json({
        ...out,
        slots: await ctx.getWorkspaceVaultStatusesAsync({ packId: reqPackId }),
      });
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Workspace digest sync failed') });
    }
  });

  router.get('/credentials', requireAuth, requireRole('admin'), async (req, res) => {
    const targetUrl = String(req.query.url || '').trim();
    const entries = await req.wsCtx.listCredentialEntriesAsync({ targetUrl });
    return res.json({
      ok: true,
      entries,
      onepassword: getOnePasswordStatus(process.env),
    });
  });

  router.post('/credentials', requireAuth, requireRole('admin'), async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = await req.wsCtx.upsertCredentialEntryAsync(body);
    if (!out.ok) {
      return res.status(400).json({ error: out.error });
    }
    return res.status(body.id ? 200 : 201).json({
      ok: true,
      entry: out.entry,
      entries: out.entries,
    });
  });

  router.delete('/credentials/:id', requireAuth, requireRole('admin'), async (req, res) => {
    const id = String(req.params.id || '').trim();
    const out = await req.wsCtx.deleteCredentialEntryAsync(id);
    return res.json({
      ok: true,
      removed: out.removed,
      entries: out.entries,
    });
  });

  router.get('/credentials/onepassword/status', requireAuth, requireRole('admin'), (_req, res) => {
    return res.json({ ok: true, ...getOnePasswordStatus(process.env) });
  });

  router.get('/credentials/onepassword/items', requireAuth, requireRole('admin'), async (req, res) => {
    try {
      const vaultId = String(req.query.vaultId || '').trim();
      const out = await listOnePasswordItems({ env: process.env, vaultId, fetchImpl });
      return res.status(out.configured ? 200 : 503).json({ ok: out.configured, ...out });
    } catch (err) {
      return res.status(502).json({ ok: false, error: String(err?.message || 'Failed to query 1Password items.') });
    }
  });
}
