// Study Chats, MVCC Index, FeAVL Docs, AeroSketch & Merkle Sync Routes extracted from server-edge.mjs.
import fs from 'fs';
import path from 'path';
import { buildObservationFromQuotaToday } from '../web/lib/aerosketch-core.mjs';
import {
  diffCavMerkleSummaries,
  verifyCavMembershipProof,
} from '../web/lib/cav-skiplist-core.mjs';
import { evaluateQbatSketchWindowCorrelation } from '../web/lib/qbat-core.mjs';
import {
  applyServerKbShardDelta,
  consolidateServerKbDeltas,
  getServerKbMvccStats,
} from '../server-kb-tools.mjs';

export function registerEdgeAnalyticsRoutes({
  emitBroadcast,
  realRoot,
  requireAuth,
  requireRole,
  rootDir,
  router,
} = {}) {
  if (!router) return;
  router.get('/chats', requireAuth, (req, res) => {
    const ctx = req.wsCtx;
    const listed = ctx.studyChats.listChats({
      subject: String(req.query.subject || ''),
      folder: String(req.query.folder || ''),
      archivedFilter: String(req.query.archived || 'all'),
      pinnedOnly: req.query.pinned === '1' || req.query.pinned === 'true',
      limit: Number(req.query.limit) || 60,
      offset: Number(req.query.offset) || 0,
    });
    res.json({ ok: true, ...listed, stats: ctx.studyChats.getStats() });
  });

  router.post('/chats/organize', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const threadId = String(body.threadId || '').trim();
    if (!threadId) return res.status(400).json({ error: 'threadId is required' });
    const nowIso = new Date().toISOString();
    if (body.thread && typeof body.thread === 'object') {
      try { ctx.studyChats.upsertThreads([body.thread], { nowIso }); } catch {}
    }
    const updated = ctx.studyChats.organizeChat(threadId, body, { nowIso });
    if (!updated) return res.status(404).json({ error: 'Study chat not found' });
    const revision = ctx.bumpRevision(nowIso);
    emitBroadcast({ type: 'study_chat_organized', workspaceId: ctx.workspaceId, threadId: updated.threadId, org: updated.org, title: updated.title, revision });
    res.json({ ok: true, ...updated, revision, stats: ctx.studyChats.getStats() });
  });

  router.post('/chats/search', requireAuth, async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const ac = new AbortController();
    req.on('close', () => { try { ac.abort(); } catch {} });
    const out = await ctx.searchStudyChatsWithPipeline({
      query: body.query || '',
      subject: body.subject || '',
      folder: body.folder || '',
      archivedFilter: body.archivedFilter || body.archived || 'all',
      pinnedOnly: Boolean(body.pinnedOnly),
      topK: Number(body.topK) || 16,
      rerank: Boolean(body.rerank),
      snapshotVersion: body.snapshotVersion !== undefined ? body.snapshotVersion : null,
      signal: ac.signal,
    });
    res.json({ ok: true, ...out });
  });

  router.post('/chats/embed', requireAuth, requireRole('member'), async (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const limit = Math.max(1, Math.min(24, Number(body.limit) || 12));
    const ac = new AbortController();
    req.on('close', () => { try { ac.abort(); } catch {} });
    const out = await ctx.embedPendingStudyChatChunks({ limit, signal: ac.signal });
    res.json(out);
  });

  router.get('/index/mvcc', requireAuth, (req, res) => {
    const ctx = req.wsCtx;
    const sinceEpoch = Number(req.query?.sinceEpoch) || 0;
    res.json({
      ok: true,
      workspaceId: ctx.workspaceId,
      kb: getServerKbMvccStats(rootDir),
      studyChats: ctx.studyChats.getMvccStats(),
      studyChatStats: ctx.studyChats.getStats(),
      recentStudyChatDeltas: sinceEpoch > 0 ? ctx.studyChats.getDeltaLogSince(sinceEpoch, 24) : [],
    });
  });

  router.post('/index/mvcc/consolidate', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const pruneOldEpochs = body.pruneOldEpochs !== false;
    const kbRes = consolidateServerKbDeltas(rootDir, { pruneOldEpochs });
    const chatRes = ctx.studyChats.consolidateMvcc({ pruneOldEpochs });
    res.json({
      ok: true,
      workspaceId: ctx.workspaceId,
      consolidated: { kb: kbRes, studyChats: chatRes },
      kb: getServerKbMvccStats(rootDir),
      studyChats: ctx.studyChats.getMvccStats(),
      studyChatStats: ctx.studyChats.getStats(),
    });
  });

  router.post('/index/mvcc/delta', requireAuth, requireRole('member'), (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const idxPath = String(body.idxPath || '').trim().replace(/^\/+/, '');
    if (!idxPath || !idxPath.startsWith('_ai_bundles/idx/')) {
      return res.status(400).json({ error: 'idxPath starting with _ai_bundles/idx/ is required' });
    }
    const upserts = Array.isArray(body.upserts) ? body.upserts : [];
    const deletes = Array.isArray(body.deletes) ? body.deletes : [];
    if (!upserts.length && !deletes.length) {
      return res.status(400).json({ error: 'upserts or deletes must be non-empty' });
    }
    const applied = applyServerKbShardDelta(rootDir, {
      idxPath,
      upserts,
      deletes,
      reason: String(body.reason || 'edge_delta').slice(0, 64),
    });
    res.json({ ok: true, applied, kb: getServerKbMvccStats(rootDir) });
  });

  router.get('/docs/history', requireAuth, (req, res) => {
    const keyPath = String(req.query.keyPath || req.query.docKey || '').trim();
    const out = req.wsCtx.docHistory.listHistory(keyPath);
    res.json({ workspaceId: req.wsCtx.workspaceId, ...out });
  });

  router.post('/docs/commit', requireAuth, requireRole('member'), (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const keyPath = String(body.keyPath || body.docKey || '').trim().replace(/^\/+/, '');
    if (!keyPath || keyPath.includes('..') || keyPath.length > 220) {
      return res.status(400).json({ error: 'Valid keyPath is required' });
    }
    const content = String(body.content ?? '');
    const out = req.wsCtx.docHistory.commitDoc({
      keyPath,
      content,
      source: String(body.source || 'api_doc_commit').slice(0, 64),
      reason: String(body.reason || '').slice(0, 180),
      updateWorkspaceDocs: body.updateWorkspaceDocs !== false,
    });
    const revision = req.wsCtx.bumpRevision();
    res.json({ ok: true, workspaceId: req.wsCtx.workspaceId, revision, ...out });
  });

  router.get('/docs/diff', requireAuth, (req, res) => {
    const keyPath = String(req.query.keyPath || req.query.docKey || '').trim();
    const fromVersion = req.query.from ?? req.query.fromVersion ?? 'base';
    const toVersion = req.query.to ?? req.query.toVersion ?? 'latest';
    const out = req.wsCtx.docHistory.diffVersions(keyPath, fromVersion, toVersion);
    if (!out.ok) return res.status(404).json(out);
    res.json({ workspaceId: req.wsCtx.workspaceId, ...out });
  });

  router.post('/docs/seed-core', requireAuth, requireRole('member'), (req, res) => {
    const out = req.wsCtx.seedCoreDocsToFeavl();
    const revision = req.wsCtx.bumpRevision();
    res.json({ ...out, workspaceId: req.wsCtx.workspaceId, revision });
  });

  router.get('/analytics/sketch', requireAuth, (req, res) => {
    const streamKey = String(req.query.streamKey || 'global').trim().slice(0, 120) || 'global';
    const parseOptNum = v => (v !== undefined && v !== null && String(v).trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
    const fromMs = parseOptNum(req.query.fromMs);
    const toMs = parseOptNum(req.query.toMs);
    const windowMs = parseOptNum(req.query.windowMs);
    const comparePrevMs = parseOptNum(req.query.comparePrevMs);
    const queryOut = req.wsCtx.aeroSketch.query({ streamKey, fromMs, toMs, windowMs, comparePrevMs });
    const qbatCorrelation = evaluateQbatSketchWindowCorrelation(queryOut.summary);
    const streams = req.wsCtx.aeroSketch.listStreams();
    res.json({
      ok: true,
      workspaceId: req.wsCtx.workspaceId,
      ...queryOut,
      qbatCorrelation,
      streams,
    });
  });

  router.post('/analytics/sketch/record', requireAuth, requireRole('member'), (req, res) => {
    const body = req.body || {};
    const streamKey = String(body.streamKey || 'global').trim().slice(0, 120) || 'global';
    if (Array.isArray(body.observations)) {
      const out = req.wsCtx.aeroSketch.recordBatch(body.observations.slice(0, 500), { streamKey });
      const revision = req.wsCtx.bumpRevision();
      return res.json({ ...out, workspaceId: req.wsCtx.workspaceId, revision });
    }
    const rawObs = body.quotaToday
      ? buildObservationFromQuotaToday(body.quotaToday)
      : (body.observation && typeof body.observation === 'object' ? body.observation : body);
    const out = req.wsCtx.aeroSketch.record(rawObs, { streamKey });
    const revision = req.wsCtx.bumpRevision();
    res.json({ ...out, workspaceId: req.wsCtx.workspaceId, revision });
  });

  router.post('/analytics/sketch/merge', requireAuth, requireRole('member'), (req, res) => {
    const body = req.body || {};
    if (!body.snapshot || typeof body.snapshot !== 'object') {
      return res.status(400).json({ error: 'snapshot object is required' });
    }
    const streamKey = String(body.streamKey || body.snapshot.streamKey || 'global').trim().slice(0, 120) || 'global';
    const out = req.wsCtx.aeroSketch.mergeSnapshot(body.snapshot, { streamKey });
    const revision = req.wsCtx.bumpRevision();
    res.json({ ...out, workspaceId: req.wsCtx.workspaceId, revision });
  });

  router.post('/analytics/sketch/ingest-tracker', requireAuth, requireRole('member'), (req, res) => {
    const body = req.body || {};
    const streamKey = String(body.streamKey || 'global').trim().slice(0, 120) || 'global';
    const trackerQuotaPath = path.resolve(realRoot, 'tracker', 'quota_today.json');
    if (!fs.existsSync(trackerQuotaPath)) {
      return res.status(404).json({ error: 'tracker/quota_today.json not found' });
    }
    let parsedQuota = null;
    try {
      parsedQuota = JSON.parse(fs.readFileSync(trackerQuotaPath, 'utf8'));
    } catch {
      return res.status(400).json({ error: 'Invalid tracker/quota_today.json format' });
    }
    const obs = buildObservationFromQuotaToday(parsedQuota);
    const out = req.wsCtx.aeroSketch.record(obs, { streamKey, tsMs: obs.tsMs });
    const revision = req.wsCtx.bumpRevision();
    res.json({ ...out, workspaceId: req.wsCtx.workspaceId, revision });
  });

  // -------------------------------------------------------------------------
  // CAV-SkipList Authenticated Versioned Sync & Tamper-Evidence Routes
  // -------------------------------------------------------------------------
  router.get('/sync/merkle', requireAuth, (req, res) => {
    const state = req.wsCtx.cavIndex.getMerkleState();
    res.json({ ...state, workspaceId: req.wsCtx.workspaceId });
  });

  router.post('/sync/reconcile', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const inputs = ctx.collectLiveCavInputs();
    const out = ctx.cavIndex.syncFromLiveState(inputs);
    if (out.changed > 0) {
      ctx.bumpRevision();
    }
    res.json({ ...out, workspaceId: ctx.workspaceId, ...ctx.cavIndex.getMerkleState() });
  });

  router.get('/sync/delta', requireAuth, (req, res) => {
    const sinceVersion = Math.max(0, Number(req.query.sinceVersion ?? req.query.since ?? 0) || 0);
    const rawNs = String(req.query.namespaces || '').trim();
    const namespaces = rawNs
      ? rawNs.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
      : null;
    const limit = Math.max(1, Math.min(2000, Number(req.query.limit) || 500));
    const includeProofs = req.query.includeProofs === '1' || req.query.includeProofs === 'true';
    const delta = req.wsCtx.cavIndex.getDeltaSince(sinceVersion, { namespaces, limit, includeProofs });
    res.json({ ...delta, workspaceId: req.wsCtx.workspaceId });
  });

  router.post('/sync/delta', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const current = ctx.cavIndex.getMerkleState();
    if (body.baseRootHash && body.baseRootHash !== current.rootHash && !body.force) {
      const diff = body.remoteSummary
        ? diffCavMerkleSummaries(current, body.remoteSummary)
        : diffCavMerkleSummaries(current, { rootHash: body.baseRootHash });
      return res.status(409).json({
        ok: false,
        conflict: true,
        error: 'CAV root hash mismatch with baseRootHash; resolve or pass force=true.',
        workspaceId: ctx.workspaceId,
        currentRoot: current.rootHash,
        baseRootHash: body.baseRootHash,
        diff,
      });
    }
    const entries = Array.isArray(body.entries) ? body.entries : [];
    if (entries.length > 2000) {
      return res.status(400).json({
        ok: false,
        error: 'entries batch exceeds maximum limit of 2000',
        workspaceId: ctx.workspaceId,
      });
    }
    const out = ctx.cavIndex.applyRemoteDelta(entries, {
      verifyProofs: body.verifyProofs !== false,
      expectedRemoteRoot: String(body.expectedRemoteRoot || ''),
    });
    if (Array.isArray(out.rejected) && out.rejected.length > 0 && out.appliedCount === 0 && body.verifyProofs !== false) {
      return res.status(400).json({ ...out, ok: false, workspaceId: ctx.workspaceId });
    }
    const revision = out.appliedCount > 0 ? ctx.bumpRevision() : ctx.getRevision();
    res.json({ ...out, ok: out.rejected.length === 0, workspaceId: ctx.workspaceId, revision });
  });

  router.get('/sync/proof', requireAuth, (req, res) => {
    const namespace = String(req.query.namespace || 'threads').trim();
    const key = String(req.query.key || '').trim();
    if (!key) return res.status(400).json({ error: 'key query parameter is required' });
    const proof = req.wsCtx.cavIndex.getProof(namespace, key);
    if (!proof?.ok) {
      return res.status(404).json({ ok: false, error: 'proof_not_found', workspaceId: req.wsCtx.workspaceId, proof });
    }
    const verification = verifyCavMembershipProof(proof, proof.rootHash);
    res.json({ ok: Boolean(verification?.valid), workspaceId: req.wsCtx.workspaceId, proof, verification });
  });

  router.post('/sync/verify', requireAuth, (req, res) => {
    const ctx = req.wsCtx;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (body.proof && typeof body.proof === 'object') {
      const proofCheck = verifyCavMembershipProof(body.proof, body.expectedRootHash || body.proof.rootHash || '');
      return res.json({ ok: true, mode: 'proof', workspaceId: ctx.workspaceId, ...proofCheck });
    }
    if (body.remoteSummary && typeof body.remoteSummary === 'object') {
      const diff = ctx.cavIndex.diffAgainstRemote(body.remoteSummary);
      return res.json({ ok: true, mode: 'replica_diff', workspaceId: ctx.workspaceId, ...diff });
    }
    const report = ctx.cavIndex.verifyIntegrityAgainstLive(ctx.collectLiveCavInputs());
    return res.json({ ...report, mode: 'live_tamper_check', workspaceId: ctx.workspaceId });
  });

  router.get('/chats/:threadId', requireAuth, (req, res) => {
    const chat = req.wsCtx.studyChats.getChatById(String(req.params.threadId || '').trim());
    if (!chat) return res.status(404).json({ error: 'Study chat not found' });
    res.json({ ok: true, chat });
  });

  router.delete('/chats/:threadId', requireAuth, requireRole('member'), (req, res) => {
    const ctx = req.wsCtx;
    const tid = String(req.params.threadId || '').trim();
    const deleted = ctx.studyChats.deleteChat(tid);
    ctx.wsDb.prepare('DELETE FROM threads WHERE id = ?').run(tid);
    try { ctx.cavIndex.removeEntry('threads', tid); } catch {}
    const revision = ctx.bumpRevision();
    emitBroadcast({ type: 'study_chat_deleted', workspaceId: ctx.workspaceId, threadId: tid, revision });
    res.json({ ok: true, threadId: tid, deleted, revision, stats: ctx.studyChats.getStats() });
  });
}
