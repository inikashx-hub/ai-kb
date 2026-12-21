import express from "express";
import path from "path";
import {
  DEFAULT_OUTBOX_LIMIT,
  buildOutboxDigestSummary,
  validateLocalNodeCommand,
  randomTokenBase64Url,
} from "../web/lib/duet-core.mjs";
import {
  normalizeProspectiveIntention,
  recordInterventionFeedback,
  runHistoricalReplayCheck,
} from "../web/lib/proactivity-core.mjs";
import {
  isValidAgentRunId,
} from "../server-runs.mjs";
import {
  normalizeWorkspaceId,
} from "../server-sandbox.mjs";
import {
  normalizeWebhookSourceRecord,
} from "../web/lib/event-ingestion-core.mjs";
import {
  extractGraphUpdatesFromWorkspaceDoc,
} from "../web/lib/knowledge-graph-core.mjs";

export function registerEdgeDomainRoutes({
  emitBroadcast,
  sha256Hex,
  router,
  requireAuth,
  requireRole,
  serverRunStore = null,
  serverJobStore = null,
  serverSandbox = null,
  dockerSandboxAdapter = null,
  gmailPubSubTopic = '',
  watchPublicBaseUrl = '',
}) {
  // -------------------------------------------------------------------------
  router.get('/runs', requireAuth, async (req, res) => {
    if (!serverRunStore) return res.json({ ok: true, workspaceId: req.edgeAuth.workspaceId, runs: [] });
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 24));
    const status = String(req.query.status || '').trim();
    const runs = serverRunStore.listRunsAsync
      ? await serverRunStore.listRunsAsync({ limit, status, workspaceId: req.edgeAuth.workspaceId })
      : serverRunStore.listRuns({ limit, status, workspaceId: req.edgeAuth.workspaceId });
    res.json({
      ok: true,
      runtime: 'express',
      workspaceId: req.edgeAuth.workspaceId,
      runs,
    });
  });

  router.get('/runs/:runId', requireAuth, async (req, res) => {
    if (!serverRunStore) return res.status(404).json({ error: 'Run store unavailable' });
    const runId = String(req.params.runId || '').trim();
    if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
    const run = serverRunStore.getRunAsync
      ? await serverRunStore.getRunAsync(runId)
      : serverRunStore.getRun(runId);
    if (!run) return res.status(404).json({ error: 'Run not found' });
    if (normalizeWorkspaceId(run.workspaceId || 'default') !== req.edgeAuth.workspaceId) {
      return res.status(403).json({ error: 'Run belongs to another workspace.' });
    }
    return res.json({ ok: true, ...run });
  });

  router.get('/runs/:runId/events', requireAuth, async (req, res) => {
    if (!serverRunStore) return res.status(404).json({ error: 'Run store unavailable' });
    const runId = String(req.params.runId || '').trim();
    if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
    const run = serverRunStore.getRunAsync
      ? await serverRunStore.getRunAsync(runId)
      : serverRunStore.getRun(runId);
    if (!run) return res.status(404).json({ error: 'Run not found' });
    if (normalizeWorkspaceId(run.workspaceId || 'default') !== req.edgeAuth.workspaceId) {
      return res.status(403).json({ error: 'Run belongs to another workspace.' });
    }
    const afterSeq = Math.max(0, Number(req.query.afterSeq ?? req.get('last-event-id')) || 0);
    const events = serverRunStore.getEventsAfterAsync
      ? await serverRunStore.getEventsAfterAsync(runId, afterSeq)
      : serverRunStore.getEventsAfter(runId, afterSeq);
    if (String(req.query.format || '') === 'json') {
      return res.json({ ok: true, run, events, steps: events.map(e => e.step) });
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    const sendEvt = (eventName, payload, id) => {
      try {
        if (id !== undefined) res.write(`id: ${id}\n`);
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
      } catch {}
    };
    sendEvt('run_state', { type: 'run_state', seq: run.currentStep, run });
    for (const evt of events) {
      sendEvt(evt.type, evt, evt.seq);
    }
    if (['completed', 'failed', 'cancelled', 'budget_exceeded'].includes(run.status)) {
      sendEvt('run_settled', { type: 'run_settled', seq: run.currentStep, status: run.status, run });
      res.end();
      return;
    }
    let closed = false;
    const unsub = serverRunStore.subscribe(runId, evt => {
      if (closed) return;
      sendEvt(evt.type, evt, evt.seq);
      if (evt.type === 'run_settled') {
        closed = true;
        unsub();
        res.end();
      }
    });
    req.on('close', () => {
      closed = true;
      unsub();
    });
  });

  router.post('/runs/:runId/cancel', requireAuth, requireRole('member'), async (req, res) => {
    if (!serverRunStore) return res.status(404).json({ error: 'Run store unavailable' });
    const runId = String(req.params.runId || '').trim();
    if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
    const run = serverRunStore.getRunAsync
      ? await serverRunStore.getRunAsync(runId)
      : serverRunStore.getRun(runId);
    if (!run) return res.status(404).json({ error: 'Run not found' });
    if (normalizeWorkspaceId(run.workspaceId || 'default') !== req.edgeAuth.workspaceId) {
      return res.status(403).json({ error: 'Run belongs to another workspace.' });
    }
    if (run.jobId && serverJobStore) {
      if (serverJobStore.cancelJobAsync) await serverJobStore.cancelJobAsync(run.jobId);
      else serverJobStore.cancelJob(run.jobId);
    }
    const cancelled = serverRunStore.cancelRunAsync
      ? await serverRunStore.cancelRunAsync(runId)
      : serverRunStore.cancelRun(runId);
    return res.json({ ok: true, run: cancelled });
  });

  router.get('/workspace/files', requireAuth, async (req, res) => {
    if (!serverSandbox) return res.json({ ok: true, files: [], workspaceId: req.edgeAuth.workspaceId });
    const workspaceId = normalizeWorkspaceId(req.edgeAuth.workspaceId || 'default');
    const dirPath = String(req.query.path || '.');
    try {
      await serverSandbox.ensureWorkspace(workspaceId);
      const out = await serverSandbox.listFiles(workspaceId, dirPath);
      if (!out.ok) return res.status(400).json({ error: out.error || 'Failed to list files' });
      return res.json({
        ...out,
        lease: serverSandbox.getLeaseStatus(workspaceId),
        networkPolicy: serverSandbox.getWorkspaceNetworkPolicy?.(workspaceId) || 'offline',
        isolation: dockerSandboxAdapter?.getIsolationStatus?.() || serverSandbox.getIsolationCapabilities?.() || null,
      });
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Workspace list failed') });
    }
  });

  router.get('/workspace/file', requireAuth, async (req, res) => {
    if (!serverSandbox) return res.status(404).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.edgeAuth.workspaceId || 'default');
    const filePath = String(req.query.path || '').trim();
    if (!filePath) return res.status(400).json({ error: 'path is required' });
    try {
      const out = await serverSandbox.readFile(workspaceId, filePath, Number(req.query.maxChars) || 32_000);
      if (!out.ok) return res.status(400).json({ error: out.error || 'Failed to read file' });
      return res.json(out);
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Workspace read failed') });
    }
  });

  router.post('/workspace/write', requireAuth, requireRole('member'), async (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.edgeAuth.workspaceId || 'default');
    try {
      const out = await serverSandbox.writeFile(workspaceId, req.body?.path || '', req.body?.content ?? '');
      if (!out.ok) return res.status(400).json({ error: out.error || 'Failed to write file' });
      return res.json(out);
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Workspace write failed') });
    }
  });

  router.post('/workspace/snapshot', requireAuth, requireRole('member'), async (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.edgeAuth.workspaceId || 'default');
    try {
      const out = await serverSandbox.snapshot(workspaceId);
      if (req.body?.includeArchiveB64) {
        const bytes = serverSandbox.getSnapshotArchiveBytes?.(workspaceId);
        if (bytes) out.archiveB64 = bytes.toString('base64');
      }
      return res.json(out);
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Workspace snapshot failed') });
    }
  });

  router.post('/workspace/hibernate', requireAuth, requireRole('member'), async (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.edgeAuth.workspaceId || 'default');
    try {
      const out = dockerSandboxAdapter?.hibernate
        ? await dockerSandboxAdapter.hibernate(workspaceId)
        : await serverSandbox.hibernate(workspaceId);
      return res.json(out);
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Workspace hibernate failed') });
    }
  });

  router.get('/workspace/network-policy', requireAuth, (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.edgeAuth.workspaceId || 'default');
    return res.json({
      ok: true,
      workspaceId,
      networkPolicy: serverSandbox.getWorkspaceNetworkPolicy?.(workspaceId) || 'offline',
      isolation: dockerSandboxAdapter?.getIsolationStatus?.() || serverSandbox.getIsolationCapabilities?.() || null,
    });
  });

  router.post('/workspace/network-policy', requireAuth, requireRole('admin'), (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.edgeAuth.workspaceId || 'default');
    const out = dockerSandboxAdapter?.setWorkspaceNetworkPolicy
      ? dockerSandboxAdapter.setWorkspaceNetworkPolicy(workspaceId, req.body?.networkPolicy || 'offline')
      : serverSandbox.setWorkspaceNetworkPolicy?.(workspaceId, req.body?.networkPolicy || 'offline') || { ok: false };
    return res.json(out);
  });

  router.get('/workspace/taint', requireAuth, (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.edgeAuth.workspaceId || 'default');
    return res.json(serverSandbox.getWorkspaceTaintStatus?.(workspaceId) || { ok: true, workspaceId, workspaceTainted: false, fileCount: 0, files: {} });
  });

  router.post('/workspace/taint/clear', requireAuth, requireRole('admin'), (req, res) => {
    if (!serverSandbox) return res.status(503).json({ error: 'Workspace unavailable' });
    const workspaceId = normalizeWorkspaceId(req.edgeAuth.workspaceId || 'default');
    const targetPath = String(req.body?.path || '').trim();
    const out = serverSandbox.clearWorkspaceTaint?.(workspaceId, targetPath) || { ok: false };
    try {
      if (out?.ok) {
        req.wsCtx.cavIndex.recordTaintStatus({
          workspaceId,
          taintState: out,
          episodes: req.wsCtx.collectLiveEpisodesForCav(200),
        });
      }
    } catch {}
    return res.json(out);
  });

  // -------------------------------------------------------------------------
  // P2: Outbox & Deliverables Queue Routes
  // -------------------------------------------------------------------------
  router.get('/outbox', requireAuth, (req, res) => {
    const status = String(req.query.status || 'active');
    if (status === 'active' || status === 'unread') {
      try { req.wsCtx.pruneProactiveQueues?.(); } catch {}
    }
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || DEFAULT_OUTBOX_LIMIT));
    const items = req.wsCtx.listOutboxItems({ status, limit });
    const summary = buildOutboxDigestSummary(items);
    res.json({ ok: true, items, summary });
  });

  router.post('/outbox', requireAuth, requireRole('member'), (req, res) => {
    if (!req.body || typeof req.body !== 'object' || !String(req.body.title || '').trim()) {
      return res.status(400).json({ error: 'title is required' });
    }
    const item = req.wsCtx.addOutboxItem(req.body);
    res.status(201).json({ ok: true, item });
  });

  router.post('/outbox/:id/read', requireAuth, requireRole('member'), (req, res) => {
    const result = req.wsCtx.markOutboxItemRead(String(req.params.id || ''));
    res.json(result);
  });

  router.post('/outbox/:id/dismiss', requireAuth, requireRole('member'), (req, res) => {
    const result = req.wsCtx.dismissOutboxItem(String(req.params.id || ''));
    res.json(result);
  });

  router.post('/outbox/clear', requireAuth, requireRole('member'), (req, res) => {
    res.json(req.wsCtx.clearOutbox());
  });

  // -------------------------------------------------------------------------
  // P2: Event Inbox & Follow-Up Routes
  // -------------------------------------------------------------------------
  router.get('/followups', requireAuth, (req, res) => {
    const status = String(req.query.status || 'pending');
    if (status === 'pending') {
      try { req.wsCtx.pruneProactiveQueues?.(); } catch {}
    }
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    res.json({ ok: true, followups: req.wsCtx.listFollowups({ status, limit }) });
  });

  router.post('/followups', requireAuth, requireRole('member'), (req, res) => {
    if (!req.body || typeof req.body !== 'object' || !String(req.body.prompt || '').trim()) {
      return res.status(400).json({ error: 'prompt is required' });
    }
    const item = req.wsCtx.addFollowup(req.body);
    res.status(201).json({ ok: true, followup: item });
  });

  router.delete('/followups/:id', requireAuth, requireRole('member'), (req, res) => {
    res.json(req.wsCtx.cancelFollowup(String(req.params.id || '')));
  });

  // -------------------------------------------------------------------------
  // P2: Local Companion Node Lease Routes
  // -------------------------------------------------------------------------
  router.get('/node/status', requireAuth, (req, res) => {
    res.json({ ok: true, ...req.wsCtx.getLocalNodeStatus() });
  });

  router.post('/node/pair', requireAuth, requireRole('admin'), (req, res) => {
    res.status(201).json(req.wsCtx.pairLocalNode(req.body || {}));
  });

  router.post('/node/renew-lease', requireAuth, requireRole('admin'), (req, res) => {
    const { nodeId, leaseMs } = req.body || {};
    res.json(req.wsCtx.renewLocalNodeLease(nodeId, leaseMs));
  });

  router.post('/node/revoke', requireAuth, requireRole('admin'), (req, res) => {
    const { nodeId } = req.body || {};
    res.json(req.wsCtx.revokeLocalNode(nodeId));
  });

  router.post('/node/validate-command', requireAuth, (req, res) => {
    const cmd = String(req.body?.command || '');
    res.json(validateLocalNodeCommand(cmd));
  });

  // -------------------------------------------------------------------------
  // Proactive Policy, Prospective Memory & 3T Calibration Routes
  // -------------------------------------------------------------------------
  router.get('/proactive', requireAuth, (req, res) => {
    const ctx = req.wsCtx;
    const telemetry = ctx.getStudyTelemetrySnapshot();
    const domainTelemetry = {
      syncedAtMs: telemetry.syncedAtMs,
      pendingReviews: telemetry.pendingReviews ?? telemetry.dueCards,
      signalsCount: Array.isArray(telemetry.signals) ? telemetry.signals.length : telemetry.mistakes.length,
      benchmarksCount: Array.isArray(telemetry.benchmarks) ? telemetry.benchmarks.length : telemetry.mocks.length,
      nextMilestoneDays: telemetry.nextMilestoneDays ?? telemetry.prelimsDays,
      milestoneLabel: telemetry.milestoneLabel || 'Milestone',
    };
    res.json({
      ok: true,
      calibration: ctx.getProactiveCalibration(),
      intentions: ctx.getProspectiveIntentions(),
      auditLog: ctx.getProactiveAuditLog(),
      domainTelemetry,
      telemetrySummary: {
        syncedAtMs: telemetry.syncedAtMs,
        dueCards: telemetry.dueCards,
        mistakesCount: telemetry.mistakes.length,
        mocksCount: telemetry.mocks.length,
        prelimsDays: telemetry.prelimsDays,
      },
      knowledgeGraphStats: ctx.kgStore.listGraphSnapshot({ limit: 1 }).stats,
      prewarm: ctx.getPrewarmStatus(),
      ingestion: {
        cursors: ctx.listIngestionCursors(),
        webhookSources: ctx.listWebhookSources(),
        recentEvents: ctx.listRecentIngestedEvents({ limit: 25 }),
        wakeGateStats: ctx.getWakeGateStats(),
      },
    });
  });

  router.post('/proactive/prewarm', requireAuth, requireRole('member'), async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = await ctx.runIdlePrewarmPassAsync({
      force: body.force === true,
      reason: String(body.reason || 'api_prewarm').slice(0, 48),
      nowMs: Number.isFinite(Number(body.nowMs)) ? Number(body.nowMs) : Date.now(),
    });
    res.json({
      ...out,
      prewarm: ctx.getPrewarmStatus(),
    });
  });

  router.get('/knowledge-graph', requireAuth, (req, res) => {
    const sourceKind = String(req.query.sourceKind || 'all').trim();
    const taintStatus = String(req.query.taintStatus || 'all').trim();
    const query = String(req.query.q || req.query.query || '').trim();
    const limit = Math.max(1, Math.min(120, Number(req.query.limit) || 50));
    const startMs = Number(req.query.startMs) || 0;
    const endMs = Number(req.query.endMs) || 0;
    const asOfMs = Number(req.query.asOfMs) || 0;
    const recencyDays = Number(req.query.recencyDays) || 0;
    const dateFrom = String(req.query.dateFrom || '').trim();
    const dateTo = String(req.query.dateTo || '').trim();
    const snap = req.wsCtx.kgStore.listGraphSnapshot({
      sourceKind,
      taintStatus,
      query,
      limit,
      startMs,
      endMs,
      asOfMs,
      recencyDays,
      dateFrom,
      dateTo,
    });
    res.json({ ok: true, ...snap });
  });

  router.post('/knowledge-graph/query', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = req.wsCtx.kgStore.queryRelevantGraphContext({
      query: String(body.query || body.q || ''),
      topicScope: String(body.topicScope || ''),
      sourceKind: String(body.sourceKind || 'all'),
      limitEntities: Math.max(1, Math.min(50, Number(body.limitEntities) || 10)),
      limitEpisodes: Math.max(1, Math.min(50, Number(body.limitEpisodes) || 10)),
      startMs: body.startMs,
      endMs: body.endMs,
      asOfMs: body.asOfMs,
      dateFrom: body.dateFrom,
      dateTo: body.dateTo,
      recencyDays: body.recencyDays,
      timeRange: body.timeRange,
      useGraphIndex: body.useGraphIndex,
    });
    res.json({ ok: true, ...out });
  });

  router.post('/knowledge-graph/compare', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = req.wsCtx.kgStore.compareGraphTimeWindows({
      baselineWindow: body.baselineWindow || {},
      targetWindow: body.targetWindow || {},
      query: String(body.query || ''),
      topicScope: String(body.topicScope || ''),
      sourceKind: String(body.sourceKind || 'all'),
      entityTypes: Array.isArray(body.entityTypes) ? body.entityTypes : null,
      limit: Math.max(1, Math.min(30, Number(body.limit) || 10)),
    });
    res.json({ ok: true, ...out });
  });

  router.post('/knowledge-graph/timeline', requireAuth, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    try {
      const out = await req.wsCtx.kgStore.queryEpisodicTimeline({
        query: String(body.query || ''),
        topicScope: String(body.topicScope || ''),
        entityKey: String(body.entityKey || ''),
        sourceKind: String(body.sourceKind || 'all'),
        startMs: body.startMs,
        endMs: body.endMs,
        asOfMs: body.asOfMs,
        dateFrom: body.dateFrom,
        dateTo: body.dateTo,
        recencyDays: body.recencyDays,
        timeRange: body.timeRange,
        maxHops: Math.max(1, Math.min(6, Number(body.maxHops) || 4)),
        limitEpisodes: Math.max(1, Math.min(25, Number(body.limitEpisodes) || 12)),
        direction: String(body.direction || 'both'),
        includeQuarantined: Boolean(body.includeQuarantined),
      });
      return res.json({ ok: true, ...out });
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Episodic timeline query failed') });
    }
  });

  router.get('/knowledge-graph/facts', requireAuth, (req, res) => {
    const episodeId = String(req.query.episodeId || '').trim();
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 50));
    const includeQuarantined = String(req.query.includeQuarantined || '') === '1';
    const out = req.wsCtx.kgStore.getEpisodeFactsAndLinks({ episodeId, includeQuarantined, limit });
    if (!out.ok) return res.status(out.quarantined ? 403 : 404).json(out);
    return res.json(out);
  });

  router.get('/knowledge-graph/history', requireAuth, (req, res) => {
    const entityKey = String(req.query.entityKey || '').trim();
    const edgeId = String(req.query.edgeId || '').trim();
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30));
    const hist = req.wsCtx.kgStore.getEntityHistory({ entityKey, edgeId, limit });
    res.json({ ok: true, ...hist });
  });

  router.post('/knowledge-graph/resolve', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const action = body.action === 'discard' ? 'discard' : 'approve';
    const out = ctx.kgStore.resolveQuarantinedEpisode({
      episodeId: String(body.episodeId || ''),
      action,
      endorsedBy: req.tenantUser?.userId || 'workspace_member',
      endorsementId: String(body.endorsementId || ''),
    });
    if (!out.ok) return res.status(out.tampered ? 409 : 404).json(out);
    if (action === 'approve' && out.summary) {
      const nextMem = ctx.kgStore.projectMemorySummary({
        existingMemory: ctx.getMeta('projectMemory', ''),
      });
      const nowIso = new Date().toISOString();
      ctx.setMeta('projectMemory', nextMem, nowIso);
      ctx.bumpRevision(nowIso);
    }
    try {
      ctx.cavIndex.syncFromLiveState({
        kgEpisodes: ctx.collectLiveEpisodesForCav(200),
        workspaceId: ctx.workspaceId,
        workspaceTaint: serverSandbox?.getWorkspaceTaintStatus?.(ctx.workspaceId) || null,
      });
    } catch {}
    emitBroadcast({ type: 'proactive_updated', workspaceId: ctx.workspaceId });
    return res.json({ ...out, stats: ctx.kgStore.listGraphSnapshot({ limit: 1 }).stats });
  });

  router.post('/knowledge-graph/consolidate', requireAuth, requireRole('member'), async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const nowMs = Number(body.nowMs) > 0 ? Number(body.nowMs) : Date.now();
    const nowIso = new Date(nowMs).toISOString();
    try {
      const digestRow = ctx.wsDb.prepare('SELECT content FROM workspace_docs WHERE key_path = ?').get('workspace/schedule_digest.json');
      if (digestRow?.content) {
        const upDoc = extractGraphUpdatesFromWorkspaceDoc({
          keyPath: 'workspace/schedule_digest.json',
          content: digestRow.content,
          nowMs,
        });
        ctx.kgStore.upsertGraphUpdates({ ...upDoc, nowMs });
      }
      const sleepRes = ctx.runMemorySleepConsolidation
        ? ctx.runMemorySleepConsolidation({
            nowMs,
            ...(Number(body.maxActiveEpisodes) > 0 ? { maxActiveEpisodes: Number(body.maxActiveEpisodes) } : {}),
            ...(body.minUtility !== undefined ? { minUtility: Number(body.minUtility) } : {}),
            ...(body.minNoveltyThreshold !== undefined ? { minNoveltyThreshold: Number(body.minNoveltyThreshold) } : {}),
          })
        : (() => {
            const nextMemory = ctx.kgStore.projectMemorySummary({ existingMemory: ctx.getMeta('projectMemory', '') });
            ctx.setMeta('projectMemory', nextMemory, nowIso);
            ctx.kgStore.pruneOldRecords();
            return {
              ok: true,
              projectMemoryLength: nextMemory.length,
              forgottenEpisodesCount: 0,
              prunedMemoryEntriesCount: 0,
              lightMem: null,
            };
          })();
      const rememIndexed = ctx.kgStore.indexEpisodicGistsAndFacts({ nowMs });
      ctx.bumpRevision(nowIso);
      emitBroadcast({ type: 'proactive_updated', workspaceId: ctx.workspaceId });
      return res.json({
        ok: true,
        projectMemoryLength: Number(sleepRes.projectMemoryLength || 0),
        sleepMaintenance: sleepRes,
        rememIndexed,
        ...ctx.kgStore.listGraphSnapshot({ limit: 25 }),
      });
    } catch (err) {
      return res.status(500).json({ error: String(err?.message || 'Knowledge graph consolidation failed') });
    }
  });

  router.post('/proactive/telemetry', requireAuth, requireRole('member'), async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const nowMs = Date.now();
    const saved = ctx.saveStudyTelemetrySnapshot(body.domainState || body.studyState || body, nowMs);
    const queuePruneResult = ctx.pruneProactiveQueues?.({
      studyState: saved,
      nowMs,
    }) || { totalPruned: 0, currentStateHash: '' };
    let evaluation = null;
    if (body.evaluateNow === true) {
      const evOut = await ctx.evaluateServerProactiveCuesAsync({
        focusState: String(body.focusState || saved.focusStateHint || 'idle'),
        recordDecision: body.recordDecision !== false,
      });
      evaluation = evOut.evaluation;
    }
    res.json({
      ok: true,
      syncedAtMs: saved.syncedAtMs,
      prunedQueues: {
        totalPruned: queuePruneResult.totalPruned || 0,
        currentStateHash: queuePruneResult.currentStateHash || '',
      },
      domainTelemetry: {
        syncedAtMs: saved.syncedAtMs,
        pendingReviews: saved.pendingReviews ?? saved.dueCards,
        signalsCount: Array.isArray(saved.signals) ? saved.signals.length : saved.mistakes.length,
        benchmarksCount: Array.isArray(saved.benchmarks) ? saved.benchmarks.length : saved.mocks.length,
        nextMilestoneDays: saved.nextMilestoneDays ?? saved.prelimsDays,
        milestoneLabel: saved.milestoneLabel || 'Milestone',
      },
      telemetrySummary: {
        syncedAtMs: saved.syncedAtMs,
        dueCards: saved.dueCards,
        mistakesCount: saved.mistakes.length,
        mocksCount: saved.mocks.length,
        prelimsDays: saved.prelimsDays,
      },
      ...(evaluation ? { evaluation } : {}),
    });
  });

  router.post('/proactive/intentions', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const raw = req.body && typeof req.body === 'object' ? req.body : {};
    const nowIso = new Date().toISOString();
    const item = normalizeProspectiveIntention(raw);
    const existing = ctx.getProspectiveIntentions().filter(x => x.id !== item.id);
    const intentions = ctx.saveProspectiveIntentions([item, ...existing], nowIso);
    ctx.bumpRevision(nowIso);
    emitBroadcast({ type: 'proactive_updated', workspaceId: ctx.workspaceId });
    res.status(201).json({ ok: true, intention: item, intentions });
  });

  router.delete('/proactive/intentions/:id', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const id = String(req.params.id || '').trim();
    const nowIso = new Date().toISOString();
    const intentions = ctx.saveProspectiveIntentions(ctx.getProspectiveIntentions().filter(x => x.id !== id), nowIso);
    ctx.bumpRevision(nowIso);
    emitBroadcast({ type: 'proactive_updated', workspaceId: ctx.workspaceId });
    res.json({ ok: true, deleted: true, intentions });
  });

  router.post('/proactive/feedback', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let nextCal = ctx.getProactiveCalibration();
    if (typeof body.dndEnabled === 'boolean') nextCal.dndEnabled = body.dndEnabled;
    if (body.posture) nextCal.posture = String(body.posture);
    if (body.outcome) {
      nextCal = recordInterventionFeedback(nextCal, body.outcome, nowMs);
    }
    const calibration = ctx.saveProactiveCalibration(nextCal, nowIso);
    if (body.auditEntry && typeof body.auditEntry === 'object') {
      ctx.appendProactiveAudit(body.auditEntry, nowIso);
    }
    ctx.bumpRevision(nowIso);
    emitBroadcast({ type: 'proactive_updated', workspaceId: ctx.workspaceId });
    res.json({ ok: true, calibration, auditLog: ctx.getProactiveAuditLog() });
  });

  router.post('/proactive/replay', requireAuth, async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const intention = body.intention || ctx.getProspectiveIntentions().find(x => x.id === body.intentionId);
    if (!intention) return res.status(404).json({ error: 'Intention not found' });
    const studyState = await ctx.buildServerStudyStateAsync({ overrideStudyState: body.studyState || null });
    const replay = runHistoricalReplayCheck(intention, studyState);
    res.json({ ok: true, replay });
  });

  router.post('/proactive/evaluate', requireAuth, requireRole('member'), async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (body.studyState && typeof body.studyState === 'object' && Object.keys(body.studyState).length > 0) {
      ctx.saveStudyTelemetrySnapshot(body.studyState, Date.now());
    }
    const out = await ctx.evaluateServerProactiveCuesAsync({
      overrideStudyState: body.useServerState === true ? null : body.studyState || null,
      focusState: String(body.focusState || ''),
      recordDecision: body.recordDecision !== false,
    });
    res.json({
      ok: true,
      evaluation: out.evaluation,
      calibration: out.calibration,
      auditLog: out.auditLog,
      usedServerStudyState: !(body.studyState && Object.keys(body.studyState).length > 0),
    });
  });

  // -------------------------------------------------------------------------
  // Event Ingestion Status, Manual Sync & Custom Webhook Sources CRUD
  // -------------------------------------------------------------------------
  router.get('/ingest/status', requireAuth, (req, res) => {
    const ctx = req.wsCtx;
    const telemetry = ctx.getStudyTelemetrySnapshot();
    res.json({
      ok: true,
      cursors: ctx.listIngestionCursors(),
      webhookSources: ctx.listWebhookSources(),
      recentEvents: ctx.listRecentIngestedEvents({ limit: 25 }),
      wakeGateStats: ctx.getWakeGateStats(),
      domainTelemetry: {
        syncedAtMs: telemetry.syncedAtMs,
        pendingReviews: telemetry.pendingReviews ?? telemetry.dueCards,
        signalsCount: Array.isArray(telemetry.signals) ? telemetry.signals.length : telemetry.mistakes.length,
        benchmarksCount: Array.isArray(telemetry.benchmarks) ? telemetry.benchmarks.length : telemetry.mocks.length,
      },
      telemetrySummary: {
        syncedAtMs: telemetry.syncedAtMs,
        dueCards: telemetry.dueCards,
        mistakesCount: telemetry.mistakes.length,
        mocksCount: telemetry.mocks.length,
      },
      pushConfigured: {
        gmailPubSub: Boolean(gmailPubSubTopic),
        calendarWatch: /^https:\/\//i.test(String(watchPublicBaseUrl || '').trim()),
      },
    });
  });

  router.post('/ingest/sync', requireAuth, requireRole('member'), async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = await ctx.runEventIngestionPassAsync({
      force: true,
      targetSlot: String(body.slot || '').trim().toLowerCase(),
      providers: Array.isArray(body.providers) ? body.providers : null,
      evaluateCues: body.evaluateCues !== false,
    });
    res.json({
      ...out,
      cursors: ctx.listIngestionCursors(),
      recentEvents: ctx.listRecentIngestedEvents({ limit: 25 }),
    });
  });

  router.get('/ingest/sources', requireAuth, (req, res) => {
    res.json({ ok: true, sources: req.wsCtx.listWebhookSources() });
  });

  router.post('/ingest/sources', requireAuth, requireRole('admin'), (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (!String(body.label || body.name || '').trim()) {
      return res.status(400).json({ error: 'Webhook source label is required.' });
    }
    const nowMs = Date.now();
    const norm = normalizeWebhookSourceRecord(body, { nowMs });
    const existing = ctx.wsDb.prepare('SELECT id, secret_hash FROM webhook_sources WHERE id = ?').get(norm.id);
    const plainSecret = existing ? '' : `whsec_${randomTokenBase64Url(24)}`;
    const secretHash = existing ? existing.secret_hash : sha256Hex(plainSecret);
    ctx.wsDb.prepare(
      `INSERT INTO webhook_sources (
        id, label, subject, topic_tags_json, default_priority, target_routine_id,
        auto_triage, secret_hash, enabled, last_event_at_ms, event_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        label=excluded.label,
        subject=excluded.subject,
        topic_tags_json=excluded.topic_tags_json,
        default_priority=excluded.default_priority,
        target_routine_id=excluded.target_routine_id,
        auto_triage=excluded.auto_triage,
        enabled=excluded.enabled,
        updated_at=excluded.updated_at`
    ).run(
      norm.id,
      norm.label,
      norm.subject,
      JSON.stringify(norm.topicTags),
      norm.defaultPriority,
      norm.targetRoutineId,
      norm.autoTriage ? 1 : 0,
      secretHash,
      norm.enabled ? 1 : 0,
      norm.lastEventAtMs,
      norm.eventCount,
      norm.createdAt,
      norm.updatedAt
    );
    const saved = ctx.listWebhookSources().find(s => s.id === norm.id);
    emitBroadcast({ type: 'ingestion_updated', workspaceId: ctx.workspaceId });
    return res.status(existing ? 200 : 201).json({
      ok: true,
      source: saved,
      webhookPath: `/api/edge/ingest/webhooks/${encodeURIComponent(norm.id)}?workspaceId=${encodeURIComponent(ctx.workspaceId)}`,
      ...(plainSecret ? { webhookSecret: plainSecret } : {}),
    });
  });

  router.put('/ingest/sources/:id', requireAuth, requireRole('admin'), (req, res) => {
    const ctx = req.wsCtx;
    const id = String(req.params.id || '').trim();
    const existing = ctx.wsDb.prepare('SELECT * FROM webhook_sources WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Webhook source not found' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    let existingTags = [];
    try { existingTags = JSON.parse(existing.topic_tags_json || '[]'); } catch {}
    const norm = normalizeWebhookSourceRecord(
      {
        id,
        label: body.label ?? existing.label,
        subject: body.subject ?? existing.subject,
        topicTags: body.topicTags ?? existingTags,
        defaultPriority: body.defaultPriority ?? existing.default_priority,
        targetRoutineId: body.targetRoutineId ?? existing.target_routine_id,
        autoTriage: body.autoTriage ?? Boolean(existing.auto_triage),
        enabled: body.enabled ?? Boolean(existing.enabled),
        createdAt: existing.created_at,
      },
      { nowMs: Date.now() }
    );
    ctx.wsDb.prepare(
      'UPDATE webhook_sources SET label=?, subject=?, topic_tags_json=?, default_priority=?, target_routine_id=?, auto_triage=?, enabled=?, updated_at=? WHERE id=?'
    ).run(
      norm.label,
      norm.subject,
      JSON.stringify(norm.topicTags),
      norm.defaultPriority,
      norm.targetRoutineId,
      norm.autoTriage ? 1 : 0,
      norm.enabled ? 1 : 0,
      norm.updatedAt,
      id
    );
    const saved = ctx.listWebhookSources().find(s => s.id === id);
    emitBroadcast({ type: 'ingestion_updated', workspaceId: ctx.workspaceId });
    return res.json({ ok: true, source: saved });
  });

  router.delete('/ingest/sources/:id', requireAuth, requireRole('admin'), (req, res) => {
    const ctx = req.wsCtx;
    const id = String(req.params.id || '').trim();
    ctx.wsDb.prepare('DELETE FROM webhook_sources WHERE id = ?').run(id);
    emitBroadcast({ type: 'ingestion_updated', workspaceId: ctx.workspaceId });
    res.json({ ok: true, deleted: true, sources: ctx.listWebhookSources() });
  });

  router.get('/standing-rules', requireAuth, (req, res) => {
    res.json({ ok: true, ...req.wsCtx.getStandingRulesSnapshot() });
  });

  router.post('/standing-rules', requireAuth, requireRole('admin'), (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = req.wsCtx.upsertStandingRule(body, body.meta || {});
    if (!out.ok) {
      return res.status(out.hardBlocked ? 403 : 400).json(out);
    }
    return res.status(201).json(out);
  });

  router.put('/standing-rules/:id', requireAuth, requireRole('admin'), (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = req.wsCtx.toggleStandingRule(req.params.id, body);
    if (!out.ok) {
      return res.status(out.status || 400).json(out);
    }
    return res.json(out);
  });

  router.delete('/standing-rules/:id', requireAuth, requireRole('admin'), (req, res) => {
    const out = req.wsCtx.deleteStandingRule(req.params.id);
    if (!out.ok) {
      return res.status(out.status || 404).json(out);
    }
    return res.json(out);
  });

  router.post('/standing-rules/evaluate', requireAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const evaluation = req.wsCtx.evaluateStandingRuleForTool({
      toolName: String(body.toolName || ''),
      args: body.args && typeof body.args === 'object' ? body.args : {},
      connectorId: String(body.connectorId || ''),
      workspaceSlot: String(body.workspaceSlot || ''),
      taintedReasons: Array.isArray(body.taintedReasons) ? body.taintedReasons : [],
      meta: body.meta && typeof body.meta === 'object' ? body.meta : {},
    });
    res.json({ ok: true, evaluation });
  });

  router.get('/domain-packs', requireAuth, (req, res) => {
    res.json({ ok: true, ...req.wsCtx.getDomainPacksState() });
  });

  router.post('/domain-packs/active', requireAuth, requireRole('admin'), (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = req.wsCtx.setActiveDomainPackId(String(body.packId || body.id || ''));
    if (!out.ok) return res.status(out.status || 400).json(out);
    return res.json(out);
  });

  router.put('/domain-packs/:id', requireAuth, requireRole('admin'), (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = req.wsCtx.upsertDomainPack(body, String(req.params.id || ''));
    if (!out.ok) return res.status(out.status || 400).json(out);
    return res.json(out);
  });

  router.delete('/domain-packs/:id', requireAuth, requireRole('admin'), (req, res) => {
    const out = req.wsCtx.deleteOrResetDomainPack(String(req.params.id || ''));
    if (!out.ok) return res.status(out.status || 404).json(out);
    return res.json(out);
  });

  router.post('/domain-packs/import', requireAuth, requireRole('admin'), (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rawText = typeof body.rawText === 'string'
      ? body.rawText
      : (typeof body.text === 'string'
        ? body.text
        : (typeof body.content === 'string' ? body.content : JSON.stringify(body.pack || body)));
    const out = req.wsCtx.importDomainPack(rawText, { activate: body.activate === true });
    if (!out.ok) return res.status(out.status || 400).json(out);
    return res.json(out);
  });
}
