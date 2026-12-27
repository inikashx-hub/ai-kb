import {
  FINAL_FILTER_MODEL,
  decomposeQueryClauses,
  shouldRunDualOrderFilter,
} from "../../../web/lib/search-core.mjs";
import {
  resolveRoutineTargetRole,
  DEFAULT_OUTBOX_LIMIT,
  normalizeOutboxItem,
  normalizeFollowupItem,
  LOCAL_NODE_DEFAULT_LEASE_MS,
  createLocalNodeLease,
  evaluateLocalNodeLease,
} from "../../../web/lib/duet-core.mjs";
import {
  DEFAULT_PRIMARY_TEXT_MODEL,
  isVertexExpressKey,
} from "../../../web/lib/gemini-cascade-core.mjs";
import {
  DEFAULT_DOMAIN_PACK_ID,
  getBuiltInDomainPack,
  isBuiltInDomainPackId,
  mergeDomainPacksRegistry,
  parseDomainPackImport,
  validateDomainPackCandidate,
} from "../../../web/lib/domain-packs-core.mjs";
import { searchStudyChatsHybrid } from "../../../web/lib/study-chats-core.mjs";

export function createWorkerDomainAndSync({ makeUid, collectGeminiKeys, buildGeminiUrl } = {}) {
  function syncThreadsToStudyChatIndex(threads = [], nowIso = new Date().toISOString()) {
    try {
      if (Array.isArray(threads) && threads.length) {
        return this.studyChats.upsertThreads(threads, { nowIso });
      }
    } catch {}
    return { upserted: 0, reindexedChunks: 0 };
  }

  async function embedStudyChatDocumentText(text = "", { title = "", signal = null } = {}) {
    const keys = collectGeminiKeys(this.env);
    const body = String(text || "").trim();
    if (!keys.length || !body) return null;
    const fetcher = typeof this.env.__FETCH_GEMINI === "function" ? this.env.__FETCH_GEMINI : fetch;
    const docPrompt = `task: search result | title: ${String(title || "none").slice(0, 120)} | text: ${body.slice(0, 5600)}`;

    for (const apiKey of keys.slice(0, 3)) {
      const invokeEmbed = async (useVertex) => {
        const url = buildGeminiUrl("gemini-embedding-2", "embedContent", apiKey, { useVertex });
        const resp = await fetcher(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify({
            content: { parts: [{ text: docPrompt }] },
            outputDimensionality: 256,
          }),
        });
        if (!resp?.ok) {
          const err = new Error(`Embed HTTP ${resp?.status || 500}`);
          err.status = resp?.status;
          throw err;
        }
        const data = await resp.json().catch(() => null);
        return Array.isArray(data?.embedding?.values) ? data.embedding.values : [];
      };
      try {
        let vec = [];
        try {
          vec = await invokeEmbed(false);
        } catch (primaryErr) {
          if (signal?.aborted) throw primaryErr;
          if (isVertexExpressKey(apiKey) && [400, 401, 403, 404].includes(Number(primaryErr?.status))) {
            vec = await invokeEmbed(true);
          } else {
            throw primaryErr;
          }
        }
        if (vec.length === 256) return vec;
      } catch (err) {
        if (signal?.aborted || err?.name === "AbortError") throw err;
      }
    }
    return null;
  }

  async function embedPendingStudyChatChunks({ limit = 8, signal = null } = {}) {
    const keys = collectGeminiKeys(this.env);
    const statsBefore = this.studyChats.getStats();
    if (!keys.length) {
      return { ok: true, embedded: 0, remaining: Math.max(0, statsBefore.totalChunks - statsBefore.embeddedChunks), skipped: "no_gemini_key", stats: statsBefore };
    }
    const pending = this.studyChats.getUnembeddedChunks(limit);
    let embedded = 0;
    const fdeTables = this.kbRuntimeCache?.fdeTables || null;
    for (const ch of pending) {
      if (signal?.aborted) break;
      const docText = `${ch.subject ? `[${ch.subject}${ch.folder ? ` / ${ch.folder}` : ""}] ` : ""}${ch.title}\n${ch.body_text}`;
      const vec = await this.embedStudyChatDocumentText(docText, { title: ch.title, signal }).catch(() => null);
      if (vec && vec.length === 256) {
        this.studyChats.saveChunkVector(ch.chunk_id, vec, fdeTables);
        embedded += 1;
      }
    }
    const statsAfter = this.studyChats.getStats();
    return {
      ok: true,
      embedded,
      remaining: Math.max(0, statsAfter.totalChunks - statsAfter.embeddedChunks),
      stats: statsAfter,
    };
  }

  function applyKbShardDelta(delta = {}) {
    return this.kbRuntimeCache.mvccRegistry.applyShardDelta(delta);
  }

  function consolidateKbDeltas(opts = {}) {
    return this.kbRuntimeCache.mvccRegistry.consolidate(opts);
  }

  function getKbMvccStats() {
    const cache = this.kbRuntimeCache;
    return {
      ...cache.mvccRegistry.getStats(),
      cachedShards: cache.shards.size,
      cachedVecShards: cache.vecShards.size,
      recentDeltas: cache.mvccRegistry.getRecentDeltas(12),
    };
  }

  async function searchStudyChatsWithPipeline({
    query = "",
    subject = "",
    folder = "",
    archivedFilter = "all",
    pinnedOnly = false,
    topK = 16,
    rerank = false,
    snapshotVersion = null,
    signal = null,
  } = {}) {
    const cleanQuery = String(query || "").trim();
    const mvccSnap = this.studyChats.beginSearchSnapshot(snapshotVersion);
    try {
      const { chunks, chunkVecsMap } = this.studyChats.getCandidateChunksForSearch({
        query: cleanQuery,
        subject,
        folder,
        archivedFilter,
        pinnedOnly,
        ftsLimit: 1000,
        fallbackLimit: 1000,
        snapshot: mvccSnap,
      });
      let queryVecs = null;
      if (cleanQuery.length >= 3 && chunkVecsMap.size > 0 && collectGeminiKeys(this.env).length > 0) {
        const clauses = decomposeQueryClauses(cleanQuery);
        queryVecs = await this.embedWorkerQueryClauses(clauses, signal).catch(() => null);
      }
      const filterCandidates = rerank && collectGeminiKeys(this.env).length > 0
        ? async ({ dual, decision, useVectors, signal: sig }) => {
            const dualGate = shouldRunDualOrderFilter(decision?.borderline || [], {
              useVectors: Boolean(useVectors),
              forceDualOrder: false,
            });
            if (!dualGate.runFilter) {
              return { candidates: decision?.borderline || [], used: false, reason: dualGate.reason, model: FINAL_FILTER_MODEL, thinkingLevel: dualGate.thinkingLevel };
            }
            if (!dualGate.dualOrder) {
              const useDualEnd = dualGate.selectionMode === "dual_end" && Boolean(dual.dualEnd);
              const singlePayload = useDualEnd ? dual.dualEnd : dual.forward;
              const fwdOnly = await this.callWorkerGeminiJson({
                prompt: singlePayload.prompt,
                responseSchema: singlePayload.responseSchema,
                thinkingLevel: dualGate.thinkingLevel,
                signal: sig,
              }).catch(() => null);
              if (!fwdOnly?.parsed) return null;
              return {
                forward: fwdOnly.parsed,
                reverse: null,
                selectionMode: singlePayload.selectionMode || "listwise",
                reason: dualGate.reason,
                model: fwdOnly.model || FINAL_FILTER_MODEL,
                thinkingLevel: fwdOnly.thinkingLevel || dualGate.thinkingLevel,
              };
            }
            const [fwdRes, revRes] = await Promise.allSettled([
              this.callWorkerGeminiJson({ prompt: dual.forward.prompt, responseSchema: dual.forward.responseSchema, thinkingLevel: dualGate.thinkingLevel, signal: sig }),
              this.callWorkerGeminiJson({ prompt: dual.reverse.prompt, responseSchema: dual.reverse.responseSchema, thinkingLevel: dualGate.thinkingLevel, signal: sig }),
            ]);
            const forward = fwdRes.status === "fulfilled" ? fwdRes.value?.parsed : null;
            const reverse = revRes.status === "fulfilled" ? revRes.value?.parsed : null;
            if (!forward && !reverse) return null;
            const used = fwdRes.status === "fulfilled" && fwdRes.value ? fwdRes.value : revRes.value;
            return {
              forward,
              reverse,
              reason: dualGate.reason,
              model: used?.model || FINAL_FILTER_MODEL,
              thinkingLevel: used?.thinkingLevel || dualGate.thinkingLevel,
            };
          }
        : null;

      const result = await searchStudyChatsHybrid({
        query: cleanQuery,
        chunks,
        chunkVecsMap,
        queryVecs,
        subject,
        folder,
        archivedFilter,
        pinnedOnly,
        topK,
        filterCandidates,
        filterEnabled: Boolean(rerank),
        signal,
      });
      return {
        ...result,
        mvcc: {
          snapshotEpoch: mvccSnap.version,
          ...this.studyChats.getMvccStats(),
        },
        stats: this.studyChats.getStats(),
      };
    } finally {
      mvccSnap.release();
    }
  }

  function getDomainPacksState() {
    const rows = this.sql.exec("SELECT id, is_builtin_override, data_json, updated_at FROM domain_packs ORDER BY updated_at ASC").toArray();
    const stored = [];
    for (const r of rows) {
      try {
        const parsed = JSON.parse(r.data_json);
        if (parsed && typeof parsed === "object") {
          stored.push({ ...parsed, id: r.id, updatedAt: r.updated_at });
        }
      } catch {}
    }
    const activePackId = this.getMeta("activeDomainPackId", DEFAULT_DOMAIN_PACK_ID) || DEFAULT_DOMAIN_PACK_ID;
    return mergeDomainPacksRegistry(stored, activePackId);
  }

  function getActiveDomainPack(requestedId = "") {
    const state = this.getDomainPacksState();
    const target = String(requestedId || "").trim().toLowerCase();
    if (target) {
      return state.packs.find((p) => p.id === target) || state.activePack;
    }
    return state.activePack || getBuiltInDomainPack(DEFAULT_DOMAIN_PACK_ID);
  }

  function setActiveDomainPackId(packId = "") {
    const state = this.getDomainPacksState();
    const target = String(packId || "").trim().toLowerCase();
    const found = state.packs.find((p) => p.id === target);
    if (!found) {
      return { ok: false, status: 404, error: `Domain Pack "${packId}" not found.` };
    }
    const nowIso = new Date().toISOString();
    this.setMeta("activeDomainPackId", found.id, nowIso);
    this.bumpRevision(nowIso);
    const nextState = this.getDomainPacksState();
    this.broadcast({ type: "domain_packs_updated", activePackId: nextState.activePackId });
    return { ok: true, ...nextState };
  }

  function upsertDomainPack(rawPack = {}, targetId = "") {
    const src = rawPack && typeof rawPack === "object" ? { ...rawPack } : {};
    if (targetId && !src.id) src.id = targetId;
    const checked = validateDomainPackCandidate(src);
    if (!checked.ok) {
      return { ok: false, status: 400, errors: checked.errors, error: checked.errors.join(" ") };
    }
    const pack = checked.pack;
    const nowIso = new Date().toISOString();
    const isBuiltIn = isBuiltInDomainPackId(pack.id);
    const toStore = { ...pack, isBuiltIn, hasOverride: isBuiltIn, updatedAt: nowIso };
    this.sql.exec(
      "INSERT INTO domain_packs (id, is_builtin_override, data_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET is_builtin_override=excluded.is_builtin_override, data_json=excluded.data_json, updated_at=excluded.updated_at",
      pack.id,
      isBuiltIn ? 1 : 0,
      JSON.stringify(toStore),
      nowIso
    );
    if (src.activate === true) {
      this.setMeta("activeDomainPackId", pack.id, nowIso);
    }
    this.bumpRevision(nowIso);
    const nextState = this.getDomainPacksState();
    this.broadcast({ type: "domain_packs_updated", activePackId: nextState.activePackId });
    return { ok: true, pack: nextState.packs.find((p) => p.id === pack.id) || toStore, ...nextState };
  }

  function deleteOrResetDomainPack(packId = "") {
    const cleanId = String(packId || "").trim().toLowerCase();
    if (!cleanId) return { ok: false, status: 400, error: "Pack ID is required." };
    const isBuiltIn = isBuiltInDomainPackId(cleanId);
    const existing = this.sql.exec("SELECT id FROM domain_packs WHERE id = ?", cleanId).toArray();
    this.sql.exec("DELETE FROM domain_packs WHERE id = ?", cleanId);
    if (!isBuiltIn && existing.length === 0) {
      return { ok: false, status: 404, error: `Domain Pack "${cleanId}" not found.` };
    }
    const nowIso = new Date().toISOString();
    if (!isBuiltIn && this.getMeta("activeDomainPackId", DEFAULT_DOMAIN_PACK_ID) === cleanId) {
      this.setMeta("activeDomainPackId", DEFAULT_DOMAIN_PACK_ID, nowIso);
    }
    this.bumpRevision(nowIso);
    const nextState = this.getDomainPacksState();
    this.broadcast({ type: "domain_packs_updated", activePackId: nextState.activePackId });
    return { ok: true, action: isBuiltIn ? "reset_builtin" : "deleted_custom", ...nextState };
  }

  function importDomainPack(rawText = "", { activate = false } = {}) {
    const parsed = parseDomainPackImport(rawText);
    if (!parsed.ok) {
      return { ok: false, status: 400, errors: parsed.errors, error: parsed.errors.join(" ") };
    }
    return this.upsertDomainPack({ ...parsed.pack, activate });
  }

  function listOutboxItems({ status = "active", limit = DEFAULT_OUTBOX_LIMIT } = {}) {
    let rows;
    if (status === "unread" || status === "read" || status === "dismissed") {
      rows = this.sql.exec("SELECT * FROM outbox_items WHERE status = ? ORDER BY created_at DESC LIMIT ?", status, limit).toArray();
    } else if (status === "all") {
      rows = this.sql.exec("SELECT * FROM outbox_items ORDER BY created_at DESC LIMIT ?", limit).toArray();
    } else {
      rows = this.sql.exec("SELECT * FROM outbox_items WHERE status != 'dismissed' ORDER BY created_at DESC LIMIT ?", limit).toArray();
    }
    return rows.map((r) => {
      let artifacts = [];
      try { artifacts = JSON.parse(r.artifacts_json || "[]"); } catch {}
      return {
        id: r.id,
        kind: r.kind,
        title: r.title,
        summary: r.summary,
        threadId: r.thread_id,
        jobId: r.job_id,
        routineId: r.routine_id,
        contentPreview: r.content_preview,
        artifacts,
        status: r.status,
        priority: r.priority,
        createdAt: r.created_at,
        readAt: r.read_at,
      };
    });
  }

  function addOutboxItem(rawItem = {}) {
    const nowIso = new Date().toISOString();
    const norm = normalizeOutboxItem(rawItem, nowIso);
    this.sql.exec(
      `INSERT INTO outbox_items (id, kind, title, summary, thread_id, job_id, routine_id, content_preview, artifacts_json, status, priority, created_at, read_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET title=excluded.title, summary=excluded.summary, content_preview=excluded.content_preview, artifacts_json=excluded.artifacts_json, status=excluded.status, priority=excluded.priority`,
      norm.id,
      norm.kind,
      norm.title,
      norm.summary,
      norm.threadId,
      norm.jobId,
      norm.routineId,
      norm.contentPreview,
      JSON.stringify(norm.artifacts || []),
      norm.status,
      norm.priority,
      norm.createdAt,
      norm.readAt
    );
    this.sql.exec("DELETE FROM outbox_items WHERE id NOT IN (SELECT id FROM outbox_items ORDER BY created_at DESC LIMIT 100)");
    this.bumpRevision(nowIso);
    this.broadcast({ type: "outbox_updated", item: norm });
    return norm;
  }

  function markOutboxItemRead(id) {
    const nowIso = new Date().toISOString();
    this.sql.exec("UPDATE outbox_items SET status = 'read', read_at = ? WHERE id = ?", nowIso, id);
    this.bumpRevision(nowIso);
    this.broadcast({ type: "outbox_updated", id, status: "read" });
    return { ok: true, id, status: "read", readAt: nowIso };
  }

  function dismissOutboxItem(id) {
    const nowIso = new Date().toISOString();
    this.sql.exec("UPDATE outbox_items SET status = 'dismissed' WHERE id = ?", id);
    this.bumpRevision(nowIso);
    this.broadcast({ type: "outbox_updated", id, status: "dismissed" });
    return { ok: true, id, status: "dismissed" };
  }

  function clearOutbox() {
    const nowIso = new Date().toISOString();
    this.sql.exec("UPDATE outbox_items SET status = 'dismissed' WHERE status != 'dismissed'");
    this.bumpRevision(nowIso);
    this.broadcast({ type: "outbox_updated", cleared: true });
    return { ok: true, cleared: true };
  }

  function listFollowups({ status = "pending", limit = 50 } = {}) {
    let rows;
    if (status && status !== "all") {
      rows = this.sql.exec("SELECT * FROM followups WHERE status = ? ORDER BY due_at_ms ASC LIMIT ?", status, limit).toArray();
    } else {
      rows = this.sql.exec("SELECT * FROM followups ORDER BY due_at_ms ASC LIMIT ?", limit).toArray();
    }
    return rows.map((r) => ({
      id: r.id,
      threadId: r.thread_id,
      targetRole: r.target_role,
      dueAtMs: Number(r.due_at_ms),
      prompt: r.prompt,
      reason: r.reason,
      status: r.status,
      createdAt: r.created_at,
    }));
  }

  function addFollowup(raw = {}) {
    const nowMs = Date.now();
    const norm = normalizeFollowupItem(raw, nowMs);
    this.sql.exec(
      `INSERT INTO followups (id, thread_id, target_role, due_at_ms, prompt, reason, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET due_at_ms=excluded.due_at_ms, prompt=excluded.prompt, reason=excluded.reason, status=excluded.status`,
      norm.id,
      norm.threadId,
      norm.targetRole,
      norm.dueAtMs,
      norm.prompt,
      norm.reason,
      norm.status,
      norm.createdAt
    );
    this.bumpRevision(new Date(nowMs).toISOString());
    this.broadcast({ type: "followup_updated", followup: norm });
    void this.scheduleNextAlarm();
    return norm;
  }

  function cancelFollowup(id) {
    this.sql.exec("UPDATE followups SET status = 'cancelled' WHERE id = ?", id);
    this.bumpRevision();
    this.broadcast({ type: "followup_updated", id, status: "cancelled" });
    void this.scheduleNextAlarm();
    return { ok: true, id, status: "cancelled" };
  }

  async function triggerFollowupById(followupId) {
    const rows = this.sql.exec("SELECT * FROM followups WHERE id = ?", followupId).toArray();
    if (!rows.length) return null;
    const fu = rows[0];
    this.sql.exec("UPDATE followups SET status = 'running' WHERE id = ?", fu.id);

    const threadId = fu.thread_id || "thread-coordinator";
    const role = resolveRoutineTargetRole(fu.target_role, { defaultRole: "worker" });
    const jobId = makeUid("job");
    const promptText = `[Scheduled Proactive Follow-Up: ${fu.reason || "Check-In"}]\n\n${fu.prompt}`;
    const activePack = this.getActiveDomainPack("");
    const workspaceTokens = await this.resolveMergedWorkspaceTokens(null, activePack);
    const enqueued = await this.enqueueOrStartWorkerJob({
      jobId,
      threadId,
      kind: "chat",
      triggerSource: "followup",
      domainPackId: activePack.id,
      workspaceTokens,
      onSettled: () => {
        const j = this.getJob(jobId);
        this.sql.exec("UPDATE followups SET status = ? WHERE id = ?", j?.status === "error" ? "failed" : "completed", fu.id);
      },
      body: {
        kind: "chat",
        threadId,
        threadRole: role,
        topicScope: "SBI PO 2027 Proactive Follow-Up",
        primaryModel: DEFAULT_PRIMARY_TEXT_MODEL,
        thinkingLevel: "HIGH",
        enableTools: true,
        isAutonomous: true,
        notifyMode: "always",
        domainPackId: activePack.id,
        messages: [{ role: "user", text: promptText }],
      },
    });
    return { ok: true, followupId: fu.id, status: enqueued.queued ? "queued" : "running", jobId: enqueued.jobId, runId: enqueued.runId };
  }

  function getLocalNodeStatus(nowMs = Date.now()) {
    const rows = this.sql.exec("SELECT * FROM local_nodes ORDER BY paired_at DESC LIMIT 1").toArray();
    if (!rows.length) {
      return {
        node: null,
        lease: evaluateLocalNodeLease(null, nowMs),
      };
    }
    const row = rows[0];
    let capabilities = [];
    try { capabilities = JSON.parse(row.capabilities_json || "[]"); } catch {}
    const node = {
      nodeId: row.node_id,
      nodeName: row.node_name,
      platform: row.platform,
      status: row.status,
      capabilities,
      leaseExpiresAtMs: Number(row.lease_expires_at_ms),
      pairedAt: row.paired_at,
      lastHeartbeatAt: row.last_heartbeat_at,
    };
    const lease = evaluateLocalNodeLease(node, nowMs);
    if (!lease.valid && node.status === "active" && lease.status === "lease_expired") {
      this.sql.exec("UPDATE local_nodes SET status = 'lease_expired' WHERE node_id = ?", node.nodeId);
      node.status = "lease_expired";
    }
    return { node, lease };
  }

  function pairLocalNode(data = {}, nowMs = Date.now()) {
    const leaseData = createLocalNodeLease({ ...data, nowMs });
    this.sql.exec(
      `INSERT INTO local_nodes (node_id, node_name, platform, status, capabilities_json, lease_expires_at_ms, paired_at, last_heartbeat_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(node_id) DO UPDATE SET
         node_name=excluded.node_name,
         platform=excluded.platform,
         status='active',
         capabilities_json=excluded.capabilities_json,
         lease_expires_at_ms=excluded.lease_expires_at_ms,
         last_heartbeat_at=excluded.last_heartbeat_at`,
      leaseData.nodeId,
      leaseData.nodeName,
      leaseData.platform,
      "active",
      JSON.stringify(leaseData.capabilities),
      leaseData.leaseExpiresAtMs,
      leaseData.pairedAt,
      leaseData.lastHeartbeatAt
    );
    this.bumpRevision(new Date(nowMs).toISOString());
    return { ok: true, node: leaseData, lease: evaluateLocalNodeLease(leaseData, nowMs) };
  }

  function renewLocalNodeLease(nodeId = "", leaseMs = LOCAL_NODE_DEFAULT_LEASE_MS, nowMs = Date.now()) {
    const rows = nodeId
      ? this.sql.exec("SELECT * FROM local_nodes WHERE node_id = ?", nodeId).toArray()
      : this.sql.exec("SELECT * FROM local_nodes ORDER BY paired_at DESC LIMIT 1").toArray();
    if (!rows.length) {
      return { ok: false, error: "No companion node found to renew." };
    }
    const row = rows[0];
    if (row.status === "revoked") {
      return { ok: false, error: "Cannot renew a revoked companion node lease. Re-pairing required." };
    }
    const newExpiresAtMs = nowMs + Math.max(60_000, Number(leaseMs) || LOCAL_NODE_DEFAULT_LEASE_MS);
    const nowIso = new Date(nowMs).toISOString();
    this.sql.exec(
      "UPDATE local_nodes SET lease_expires_at_ms = ?, status = 'active', last_heartbeat_at = ? WHERE node_id = ?",
      newExpiresAtMs,
      nowIso,
      row.node_id
    );
    this.bumpRevision(nowIso);
    return { ok: true, ...this.getLocalNodeStatus(nowMs) };
  }

  function revokeLocalNode(nodeId = "", nowMs = Date.now()) {
    const rows = nodeId
      ? this.sql.exec("SELECT * FROM local_nodes WHERE node_id = ?", nodeId).toArray()
      : this.sql.exec("SELECT * FROM local_nodes ORDER BY paired_at DESC LIMIT 1").toArray();
    if (!rows.length) {
      return { ok: false, error: "No companion node found to revoke." };
    }
    const row = rows[0];
    const nowIso = new Date(nowMs).toISOString();
    this.sql.exec(
      "UPDATE local_nodes SET status = 'revoked', last_heartbeat_at = ? WHERE node_id = ?",
      nowIso,
      row.node_id
    );
    this.bumpRevision(nowIso);
    return { ok: true, nodeId: row.node_id, status: "revoked" };
  }

  function recordLocalNodeHeartbeat(nodeId = "", nowMs = Date.now()) {
    const rows = nodeId
      ? this.sql.exec("SELECT node_id, status FROM local_nodes WHERE node_id = ?", String(nodeId)).toArray()
      : this.sql.exec("SELECT node_id, status FROM local_nodes ORDER BY paired_at DESC LIMIT 1").toArray();
    if (!rows.length || rows[0].status === "revoked") return false;
    const nowIso = new Date(nowMs).toISOString();
    this.sql.exec(
      "UPDATE local_nodes SET last_heartbeat_at = ?, status = 'active' WHERE node_id = ? AND status != 'revoked'",
      nowIso,
      rows[0].node_id
    );
    return true;
  }

  return {
    syncThreadsToStudyChatIndex,
    embedStudyChatDocumentText,
    embedPendingStudyChatChunks,
    applyKbShardDelta,
    consolidateKbDeltas,
    getKbMvccStats,
    searchStudyChatsWithPipeline,
    getDomainPacksState,
    getActiveDomainPack,
    setActiveDomainPackId,
    upsertDomainPack,
    deleteOrResetDomainPack,
    importDomainPack,
    listOutboxItems,
    addOutboxItem,
    markOutboxItemRead,
    dismissOutboxItem,
    clearOutbox,
    listFollowups,
    addFollowup,
    cancelFollowup,
    triggerFollowupById,
    getLocalNodeStatus,
    pairLocalNode,
    renewLocalNodeLease,
    revokeLocalNode,
    recordLocalNodeHeartbeat,
  };
}
