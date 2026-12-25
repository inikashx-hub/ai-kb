// GitHub, Routine & Ingestion Webhook Routes extracted from server-edge.mjs.
import crypto from 'crypto';
import {
  constantTimeEqual,
  isCodePackRoutine,
  matchesCodeRoutineTrigger,
  parseCodeRoutineWebhookEvent,
} from '../web/lib/duet-core.mjs';
import {
  decodePubSubPushMessage,
  normalizeWebhookPayloadToEvent,
  normalizeWebhookSourceRecord,
} from '../web/lib/event-ingestion-core.mjs';
import {
  DEFAULT_PERSONAL_WORKSPACE_ID,
  sanitizeTenantId,
} from '../web/lib/tenancy-core.mjs';

export function registerEdgeWebhookRoutes({
  getWorkspaceContextAsync,
  gmailPushVerificationToken,
  router,
  sha256Hex,
} = {}) {
  if (!router) return;
  const verifyGitHubHmacSha256 = async (rawBodyStr, sigHeader, secret) => {
    const provided = String(sigHeader || '').trim();
    const sec = String(secret || '').trim();
    if (!provided || !sec || !/^sha256=[0-9a-f]{64}$/i.test(provided)) return false;
    const expected = `sha256=${crypto.createHmac('sha256', sec).update(String(rawBodyStr || ''), 'utf8').digest('hex')}`;
    return Boolean(await constantTimeEqual(provided.toLowerCase(), expected.toLowerCase()));
  };

  router.post('/webhooks/github', async (req, res) => {
    const wsId = sanitizeTenantId(req.query.workspaceId || req.get('x-workspace-id') || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
    const ctx = await getWorkspaceContextAsync(wsId);
    req.wsCtx = ctx;
    const sigHeader = req.get('x-hub-signature-256') || '';
    if (!sigHeader) {
      return res.status(401).json({ error: 'Missing X-Hub-Signature-256 header' });
    }
    const rawBodyStr = typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(req.body || {});
    const envSecret = String(process.env.GITHUB_WEBHOOK_SECRET || '').trim();
    const envMatched = envSecret ? await verifyGitHubHmacSha256(rawBodyStr, sigHeader, envSecret) : false;

    const rows = ctx.wsDb
      .prepare('SELECT id, title, enabled, schedule_kind, allowed_connectors_json, event_source_json, webhook_secret FROM routines WHERE enabled = 1')
      .all();
    const authenticatedRows = [];
    for (const row of rows) {
      if (envMatched || (row.webhook_secret && (await verifyGitHubHmacSha256(rawBodyStr, sigHeader, row.webhook_secret)))) {
        authenticatedRows.push(row);
      }
    }
    if (authenticatedRows.length === 0) {
      return res.status(401).json({ error: 'Invalid GitHub webhook signature' });
    }

    const event = parseCodeRoutineWebhookEvent({
      headers: req.headers,
      body: req.body && typeof req.body === 'object' ? req.body : {},
    });
    const triggered = [];
    const skipped = [];
    for (const row of authenticatedRows) {
      let connectors = [];
      let evSrc = {};
      try { connectors = JSON.parse(row.allowed_connectors_json || '[]'); } catch {}
      try { evSrc = JSON.parse(row.event_source_json || '{}'); } catch {}
      const routineObj = { id: row.id, enabled: Boolean(row.enabled), allowedConnectors: connectors, eventSource: evSrc };
      if (!isCodePackRoutine(routineObj)) continue;
      if (!matchesCodeRoutineTrigger(routineObj, event)) {
        skipped.push({ routineId: row.id, reason: 'event_filter_mismatch' });
        continue;
      }
      const out = await ctx.triggerRoutineById(row.id, 'github_webhook', { codeEvent: event });
      triggered.push({ routineId: row.id, out });
    }
    if (triggered.length === 0) {
      return res.status(200).json({ ok: true, matched: 0, skipped: true, eventType: event.eventType, details: skipped });
    }
    return res.status(202).json({ ok: true, matched: triggered.length, eventType: event.eventType, triggered, skipped });
  });

  router.post('/webhooks/:routineId', async (req, res) => {
    const rtnId = String(req.params.routineId || '').trim();
    const wsId = sanitizeTenantId(req.query.workspaceId || req.get('x-workspace-id') || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
    const ctx = await getWorkspaceContextAsync(wsId);
    req.wsCtx = ctx;
    const row = ctx.wsDb
      .prepare('SELECT id, enabled, allowed_connectors_json, event_source_json, webhook_secret FROM routines WHERE id = ?')
      .get(rtnId);
    if (!row) return res.status(404).json({ error: 'Routine not found' });
    const sigHeader = req.get('x-hub-signature-256') || '';
    if (sigHeader) {
      const rawBodyStr = typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(req.body || {});
      if (!row.webhook_secret || !(await verifyGitHubHmacSha256(rawBodyStr, sigHeader, row.webhook_secret))) {
        return res.status(401).json({ error: 'Invalid GitHub webhook signature' });
      }
    } else {
      const authHdr = req.get('authorization') || '';
      const bearer = /^Bearer\s+(.+)$/i.test(authHdr) ? authHdr.replace(/^Bearer\s+/i, '').trim() : '';
      const provided = bearer || req.get('x-webhook-secret') || String(req.query.token || '');
      if (!row.webhook_secret || !(await constantTimeEqual(provided, row.webhook_secret))) {
        return res.status(401).json({ error: 'Invalid webhook secret' });
      }
    }
    let connectors = [];
    let evSrc = {};
    try { connectors = JSON.parse(row.allowed_connectors_json || '[]'); } catch {}
    try { evSrc = JSON.parse(row.event_source_json || '{}'); } catch {}
    const routineObj = { id: row.id, enabled: Boolean(row.enabled), allowedConnectors: connectors, eventSource: evSrc };
    const hasGithubHeaders = Boolean(req.get('x-github-event') || sigHeader);
    let codeEvent = null;
    if (isCodePackRoutine(routineObj) && (hasGithubHeaders || ['github', 'ci', 'regression'].includes(String(evSrc?.provider || '').toLowerCase()))) {
      codeEvent = parseCodeRoutineWebhookEvent({
        headers: req.headers,
        body: req.body && typeof req.body === 'object' ? req.body : {},
      });
      if (hasGithubHeaders && !matchesCodeRoutineTrigger(routineObj, codeEvent)) {
        return res.status(200).json({ ok: true, skipped: true, reason: 'event_filter_mismatch', eventType: codeEvent.eventType });
      }
    }
    const triggerSrc = hasGithubHeaders ? 'github_webhook' : 'webhook';
    const out = await ctx.triggerRoutineById(rtnId, triggerSrc, codeEvent ? { codeEvent } : {});
    if (out?.missingKey) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.', code: 'MISSING_API_KEY' });
    }
    return res.status(202).json({ ok: true, ...out });
  });

  // Public signed inbound webhook ingestion feeding proactivity-core.mjs
  router.post('/ingest/webhooks/:sourceId', async (req, res) => {
    const sourceId = String(req.params.sourceId || '').trim();
    const wsId = sanitizeTenantId(req.query.workspaceId || req.get('x-workspace-id') || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
    const ctx = await getWorkspaceContextAsync(wsId);
    req.wsCtx = ctx;
    const row = ctx.wsDb.prepare('SELECT * FROM webhook_sources WHERE id = ?').get(sourceId);
    if (!row) return res.status(404).json({ error: 'Webhook source not found' });
    if (!row.enabled) return res.status(409).json({ error: 'Webhook source is paused' });

    const authHdr = req.get('authorization') || '';
    const bearer = /^Bearer\s+(.+)$/i.test(authHdr) ? authHdr.replace(/^Bearer\s+/i, '').trim() : '';
    const provided = bearer || req.get('x-webhook-secret') || String(req.query.token || '');
    if (!provided || !row.secret_hash || !(await constantTimeEqual(sha256Hex(provided), row.secret_hash))) {
      return res.status(401).json({ error: 'Invalid webhook secret' });
    }

    let topicTags = [];
    try { topicTags = JSON.parse(row.topic_tags_json || '[]'); } catch {}
    const sourceObj = normalizeWebhookSourceRecord({
      id: row.id,
      label: row.label,
      subject: row.subject,
      topicTags,
      defaultPriority: row.default_priority,
      targetRoutineId: row.target_routine_id,
      autoTriage: Boolean(row.auto_triage),
      enabled: Boolean(row.enabled),
    });

    const nowMs = Date.now();
    const event = normalizeWebhookPayloadToEvent({
      source: sourceObj,
      body: req.body && typeof req.body === 'object' ? req.body : {},
      nowMs,
    });
    const out = await ctx.ingestCanonicalEventAsync(event, {
      targetRoutineId: sourceObj.targetRoutineId,
      autoTriage: sourceObj.autoTriage,
    });

    if (!out.duplicate) {
      ctx.wsDb.prepare('UPDATE webhook_sources SET last_event_at_ms = ?, event_count = event_count + 1, updated_at = ? WHERE id = ?')
        .run(nowMs, new Date(nowMs).toISOString(), sourceObj.id);
    }

    return res.status(out.duplicate ? 200 : 202).json({
      ok: true,
      duplicate: Boolean(out.duplicate),
      eventId: out.event.id,
      decision: out.decision,
      triageTier: out.tier1Verdict?.triageTier || '',
      wakeGated: Boolean(out.tier1Verdict?.wakeGated),
      gateReason: out.wakeGate?.gateReason || '',
      outboxId: out.outboxItem?.id || '',
      routineJobId: out.routineRun?.jobId || '',
    });
  });

  // Optional Gmail Pub/Sub Push Callback (triggers immediate incremental history poll)
  router.post('/ingest/push/gmail', async (req, res) => {
    const expectedToken = String(gmailPushVerificationToken || process.env.WORKSPACE_AUTH_SECRET || '').trim();
    if (!expectedToken) {
      return res.status(503).json({ error: 'Push verification token not configured on server.' });
    }
    const authHdr = req.get('authorization') || '';
    const bearer = /^Bearer\s+(.+)$/i.test(authHdr) ? authHdr.replace(/^Bearer\s+/i, '').trim() : '';
    const provided = bearer || req.get('x-webhook-secret') || String(req.query.token || '');
    if (!provided || !(await constantTimeEqual(provided, expectedToken))) {
      return res.status(401).json({ error: 'Invalid Gmail push verification token.' });
    }

    const decoded = decodePubSubPushMessage(req.body || {});
    if (!decoded.ok) return res.status(400).json({ error: decoded.error });

    const wsId = sanitizeTenantId(req.query.workspaceId || req.get('x-workspace-id') || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
    const ctx = await getWorkspaceContextAsync(wsId);
    req.wsCtx = ctx;
    const pack = ctx.getActiveDomainPack();
    const statuses = await ctx.getWorkspaceVaultStatusesAsync({ packId: pack.id, slotDefs: pack.workspaceSlots });
    const matchedSlot = decoded.emailAddress
      ? statuses.find(s => s.connected && String(s.email || '').toLowerCase() === decoded.emailAddress)?.slot || ''
      : '';

    const out = await ctx.runEventIngestionPassAsync({
      force: true,
      targetSlot: matchedSlot,
      providers: ['gmail'],
      evaluateCues: false,
    });
    return res.status(202).json({ ok: true, slot: matchedSlot || 'all', ...out });
  });

  // Optional Google Calendar Watch Push Callback (triggers immediate syncToken poll)
  router.post('/ingest/push/calendar', async (req, res) => {
    const channelId = String(req.get('x-goog-channel-id') || '').trim();
    const channelToken = String(req.get('x-goog-channel-token') || '').trim();
    const resourceState = String(req.get('x-goog-resource-state') || '').trim().toLowerCase();
    if (!channelId || !channelToken) {
      return res.status(401).json({ error: 'Missing Calendar watch channel headers.' });
    }
    const wsId = sanitizeTenantId(req.query.workspaceId || req.get('x-workspace-id') || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
    const ctx = await getWorkspaceContextAsync(wsId);
    req.wsCtx = ctx;
    const row = ctx.wsDb
      .prepare("SELECT slot_id, watch_token_hash FROM ingestion_cursors WHERE provider = 'calendar' AND watch_channel_id = ?")
      .get(channelId);
    if (!row || !row.watch_token_hash || !(await constantTimeEqual(sha256Hex(channelToken), row.watch_token_hash))) {
      return res.status(401).json({ error: 'Invalid Calendar watch channel token.' });
    }
    if (resourceState === 'sync') {
      return res.status(200).json({ ok: true, ack: 'sync', slot: row.slot_id });
    }
    const out = await ctx.runEventIngestionPassAsync({
      force: true,
      targetSlot: row.slot_id,
      providers: ['calendar'],
      evaluateCues: false,
    });
    return res.status(202).json({ ok: true, slot: row.slot_id, ...out });
  });
}
