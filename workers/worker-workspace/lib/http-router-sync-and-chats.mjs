import {
  parseArtifacts,
} from "./content-parsers.mjs";
import {
  resolveRoutineTargetRole,
} from "../../../web/lib/duet-core.mjs";
import {
  normalizeStandingRuleAuditLog,
} from "../../../web/lib/standing-rules-core.mjs";
import {
  buildObservationFromQuotaToday,
} from "../../../web/lib/aerosketch-core.mjs";
import {
  diffCavMerkleSummaries,
  verifyCavMembershipProof,
} from "../../../web/lib/cav-skiplist-core.mjs";
import {
  evaluateQbatSketchWindowCorrelation,
} from "../../../web/lib/qbat-core.mjs";
import { logSwallowed } from "./error-log.mjs";

export function createSyncAndChatRouteHandler({
  ARTIFACT_OFFLOAD_THRESHOLD_BYTES,
  enc,
  makeUid,
  jsonRes,
  callB2Vault,
}) {
  return async function handleSyncAndChatRoutes(request, url, pathname) {
    if (pathname === "/api/edge/state" && request.method === "GET") {
      await this.loadWorkspaceVaultAsync();
      return jsonRes(this.getFullState());
    }

    if (pathname === "/api/edge/sync" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") {
        return jsonRes({ error: "Invalid JSON payload" }, 400);
      }
      const curRev = this.getRevision();
      if (
        !body.force &&
        body.baseRevision !== undefined &&
        Number.isFinite(Number(body.baseRevision)) &&
        Number(body.baseRevision) < curRev
      ) {
        return jsonRes(
          { error: "Workspace has newer cloud state", serverRevision: curRev, state: this.getFullState() },
          409
        );
      }

      const nowIso = new Date().toISOString();
      if (typeof body.instructions === "string") this.setMeta("instructions", body.instructions.slice(0, 8000), nowIso);
      if (typeof body.projectMemory === "string") this.setMeta("projectMemory", body.projectMemory.slice(0, 6000), nowIso);
      if (Array.isArray(body.memoryEntries)) this.saveMemoryEntries(body.memoryEntries, nowIso);
      if (Array.isArray(body.standingRules)) this.saveStandingRules(body.standingRules, nowIso);
      if (Array.isArray(body.standingRuleAudit)) {
        this.setMeta("standingRuleAuditJson", JSON.stringify(normalizeStandingRuleAuditLog(body.standingRuleAudit)), nowIso);
      }
      if (typeof body.activeDomainPackId === "string" && body.activeDomainPackId.trim()) {
        const packsNow = this.getDomainPacksState().packs;
        const cleanId = body.activeDomainPackId.trim().toLowerCase();
        if (packsNow.some((p) => p.id === cleanId)) {
          this.setMeta("activeDomainPackId", cleanId, nowIso);
        }
      }
      if (Array.isArray(body.pinnedIds)) this.setMeta("pinnedIds", JSON.stringify(body.pinnedIds.slice(0, 40)), nowIso);
      if (body.roleRouting && typeof body.roleRouting === "object") this.setMeta("roleRouting", JSON.stringify(body.roleRouting), nowIso);
      if (typeof body.btwEphemeral === "boolean") this.setMeta("btwEphemeral", body.btwEphemeral ? "1" : "0", nowIso);
      if (typeof body.activeThreadId === "string") this.setMeta("activeThreadId", body.activeThreadId.slice(0, 80), nowIso);

      if (Array.isArray(body.customNotes)) {
        const cleanNotes = body.customNotes.slice(0, 40);
        const notesJson = JSON.stringify(cleanNotes);
        this.setMeta("customNotes", notesJson, nowIso);
        const notesHash = await this.sha256Hex(notesJson);
        if (notesHash !== this.getMeta("syncHash:notes", "")) {
          this.setMeta("syncHash:notes", notesHash, nowIso);
          const notesPut = callB2Vault(this.env, this.getTenantB2Key("workspace/notes.json"), {
            method: "PUT",
            body: JSON.stringify({ updatedAt: nowIso, notes: cleanNotes }),
            contentType: "application/json; charset=utf-8",
          }).catch(() => {});
          if (typeof this.ctx.waitUntil === "function") {
            this.ctx.waitUntil(notesPut);
          }
        }
      }

      if (Array.isArray(body.threads)) {
        const incoming = body.threads.slice(0, 24);
        const keepIds = [];
        for (let idx = 0; idx < incoming.length; idx++) {
          const th = incoming[idx];
          if (!th || !th.id) continue;
          const id = String(th.id).slice(0, 80);
          keepIds.push(id);
          const role = resolveRoutineTargetRole(th.role, { defaultRole: "worker", allowSide: true });
          const status = String(th.status || "idle").slice(0, 24);
          const pinned = th.pinned ? 1 : 0;
          const updatedAt = String(th.updatedAt || nowIso).slice(0, 40);
          this.sql.exec(
            "INSERT INTO threads (id, role, status, pinned, sort_order, updated_at, data_json) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET role=excluded.role, status=excluded.status, pinned=excluded.pinned, sort_order=excluded.sort_order, updated_at=excluded.updated_at, data_json=excluded.data_json",
            id,
            role,
            status,
            pinned,
            idx,
            updatedAt,
            JSON.stringify(th)
          );
        }
        if (body.replaceThreads === true) {
          const existingRows = this.sql.exec("SELECT id FROM threads").toArray();
          const keepSet = new Set(keepIds);
          for (const r of existingRows) {
            if (!keepSet.has(r.id)) {
              this.sql.exec("DELETE FROM threads WHERE id = ?", r.id);
            }
          }
        }
        // Durably index all synced threads in study_chats + FTS5 (even when replaceThreads trims the 24-slot sidebar)
        const archiveList = Array.isArray(body.studyChats) ? body.studyChats : [];
        this.syncThreadsToStudyChatIndex([...incoming, ...archiveList], nowIso);
      } else if (Array.isArray(body.studyChats) && body.studyChats.length) {
        this.syncThreadsToStudyChatIndex(body.studyChats, nowIso);
      }

      // Offload large artifacts (>=10 KB) to Worker 2 B2+KV asynchronously, hash-deduped to save KV write quota
      if (Array.isArray(body.artifacts)) {
        let artHashes = {};
        try {
          const parsed = JSON.parse(this.getMeta("syncHash:artifacts", "{}"));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) artHashes = parsed;
        } catch (_err) { logSwallowed("http-router-sync-and-chats:L136", _err); }
        let artHashesDirty = false;
        for (const art of body.artifacts.slice(0, 20)) {
          if (!art?.id || typeof art.content !== "string") continue;
          if (enc.encode(art.content).byteLength >= ARTIFACT_OFFLOAD_THRESHOLD_BYTES) {
            const safeId = String(art.id).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64);
            const ext = art.type === "html" ? "html" : "md";
            const ct = ext === "html" ? "text/html; charset=utf-8" : "text/markdown; charset=utf-8";
            const hashKey = `${safeId}.${ext}`;
            const digest = await this.sha256Hex(art.content);
            if (artHashes[hashKey] === digest) continue;
            artHashes[hashKey] = digest;
            artHashesDirty = true;
            this.ctx.waitUntil?.(
              callB2Vault(this.env, this.getTenantB2Key(`workspace/artifacts/${hashKey}`), {
                method: "PUT",
                body: art.content,
                contentType: ct,
              }).catch(() => {})
            );
          }
        }
        if (artHashesDirty) {
          const entries = Object.entries(artHashes).slice(-100);
          this.setMeta("syncHash:artifacts", JSON.stringify(Object.fromEntries(entries)), nowIso);
        }
      }

      try {
        this.cavIndex.syncFromLiveState({
          threads: this.collectLiveThreadsForCav(),
          nowMs: Date.parse(nowIso) || Date.now(),
        });
      } catch {}
      const revision = this.bumpRevision(nowIso);
      this.broadcast({ type: "workspace_sync", revision, updatedAt: nowIso }, String(body.clientId || ""));
      return jsonRes({
        ok: true,
        revision,
        updatedAt: nowIso,
        studyChatStats: this.studyChats.getStats(),
        cavRoot: this.cavIndex.getMerkleState(),
      });
    }

    const pinMatch = pathname.match(/^\/api\/edge\/threads\/([a-zA-Z0-9_-]{2,80})\/pin$/);
    if (pinMatch && request.method === "POST") {
      const threadId = pinMatch[1];
      const body = await request.json().catch(() => ({}));
      const rows = this.sql.exec("SELECT pinned, data_json FROM threads WHERE id = ?", threadId).toArray();
      if (!rows.length) return jsonRes({ error: "Thread not found" }, 404);
      const nextPinned = typeof body.pinned === "boolean" ? (body.pinned ? 1 : 0) : (rows[0].pinned ? 0 : 1);
      const parsed = JSON.parse(rows[0].data_json);
      parsed.pinned = Boolean(nextPinned);
      const nowIso = new Date().toISOString();
      this.sql.exec(
        "UPDATE threads SET pinned = ?, updated_at = ?, data_json = ? WHERE id = ?",
        nextPinned,
        nowIso,
        JSON.stringify(parsed),
        threadId
      );
      this.studyChats.organizeChat(threadId, { pinned: Boolean(nextPinned) }, { nowIso });
      try {
        this.cavIndex.syncFromLiveState({
          threads: this.collectLiveThreadsForCav().filter((t) => t.id === threadId),
          nowMs: Date.parse(nowIso) || Date.now(),
        });
      } catch {}
      const revision = this.bumpRevision(nowIso);
      this.broadcast({ type: "thread_pinned", threadId, pinned: Boolean(nextPinned), revision });
      return jsonRes({ ok: true, threadId, pinned: Boolean(nextPinned), revision });
    }

    if (pathname === "/api/edge/chats" && request.method === "GET") {
      const subject = String(url.searchParams.get("subject") || "");
      const folder = String(url.searchParams.get("folder") || "");
      const archivedFilter = String(url.searchParams.get("archived") || "all");
      const pinnedOnly = url.searchParams.get("pinned") === "1" || url.searchParams.get("pinned") === "true";
      const limit = Number(url.searchParams.get("limit")) || 60;
      const offset = Number(url.searchParams.get("offset")) || 0;
      const listed = this.studyChats.listChats({ subject, folder, archivedFilter, pinnedOnly, limit, offset });
      return jsonRes({ ok: true, ...listed, stats: this.studyChats.getStats() });
    }

    if (pathname === "/api/edge/chats/organize" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      const threadId = String(body?.threadId || "").trim();
      if (!threadId) return jsonRes({ error: "threadId is required" }, 400);
      const nowIso = new Date().toISOString();
      if (body?.thread && typeof body.thread === "object") {
        this.syncThreadsToStudyChatIndex([body.thread], nowIso);
      }
      const updated = this.studyChats.organizeChat(threadId, body || {}, { nowIso });
      if (!updated) return jsonRes({ error: "Study chat not found" }, 404);
      const revision = this.bumpRevision(nowIso);
      this.broadcast({ type: "study_chat_organized", threadId: updated.threadId, org: updated.org, title: updated.title, revision });
      return jsonRes({ ok: true, ...updated, revision, stats: this.studyChats.getStats() });
    }

    if (pathname === "/api/edge/chats/search" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = await this.searchStudyChatsWithPipeline({
        query: body?.query || "",
        subject: body?.subject || "",
        folder: body?.folder || "",
        archivedFilter: body?.archivedFilter || body?.archived || "all",
        pinnedOnly: Boolean(body?.pinnedOnly),
        topK: Number(body?.topK) || 16,
        rerank: Boolean(body?.rerank),
        snapshotVersion: body?.snapshotVersion !== undefined ? body.snapshotVersion : null,
        signal: request.signal,
      });
      return jsonRes({ ok: true, ...out });
    }

    if (pathname === "/api/edge/chats/embed" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const limit = Math.max(1, Math.min(24, Number(body?.limit) || 12));
      const out = await this.embedPendingStudyChatChunks({ limit, signal: request.signal });
      return jsonRes(out);
    }

    if (pathname === "/api/edge/index/mvcc" && request.method === "GET") {
      const sinceEpoch = Number(url.searchParams.get("sinceEpoch")) || 0;
      return jsonRes({
        ok: true,
        kb: this.getKbMvccStats(),
        studyChats: this.studyChats.getMvccStats(),
        studyChatStats: this.studyChats.getStats(),
        recentStudyChatDeltas: sinceEpoch > 0 ? this.studyChats.getDeltaLogSince(sinceEpoch, 24) : [],
      });
    }

    if (pathname === "/api/edge/index/mvcc/consolidate" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const pruneOldEpochs = body?.pruneOldEpochs !== false;
      const kbRes = this.consolidateKbDeltas({ pruneOldEpochs });
      const chatRes = this.studyChats.consolidateMvcc({ pruneOldEpochs });
      return jsonRes({
        ok: true,
        consolidated: { kb: kbRes, studyChats: chatRes },
        kb: this.getKbMvccStats(),
        studyChats: this.studyChats.getMvccStats(),
        studyChatStats: this.studyChats.getStats(),
      });
    }

    if (pathname === "/api/edge/index/mvcc/delta" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const idxPath = String(body?.idxPath || "").trim().replace(/^\/+/, "");
      if (!idxPath || !idxPath.startsWith("_ai_bundles/idx/")) {
        return jsonRes({ error: "idxPath starting with _ai_bundles/idx/ is required" }, 400);
      }
      const upserts = Array.isArray(body?.upserts) ? body.upserts : [];
      const deletes = Array.isArray(body?.deletes) ? body.deletes : [];
      if (!upserts.length && !deletes.length) {
        return jsonRes({ error: "upserts or deletes must be non-empty" }, 400);
      }
      const applied = this.applyKbShardDelta({
        idxPath,
        upserts,
        deletes,
        reason: String(body?.reason || "edge_delta").slice(0, 64),
      });
      return jsonRes({ ok: true, applied, kb: this.getKbMvccStats() });
    }

    if (pathname === "/api/edge/docs/history" && request.method === "GET") {
      const keyPath = String(url.searchParams.get("keyPath") || url.searchParams.get("docKey") || "").trim();
      const out = this.docHistory.listHistory(keyPath);
      return jsonRes(out);
    }

    if (pathname === "/api/edge/docs/commit" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const keyPath = String(body?.keyPath || body?.docKey || "").trim().replace(/^\/+/, "");
      if (!keyPath || keyPath.includes("..") || keyPath.length > 220) {
        return jsonRes({ error: "Valid keyPath is required" }, 400);
      }
      const out = this.docHistory.commitDoc({
        keyPath,
        content: String(body?.content ?? ""),
        source: String(body?.source || "api_doc_commit").slice(0, 64),
        reason: String(body?.reason || "").slice(0, 180),
        updateWorkspaceDocs: false,
      });
      const revision = this.bumpRevision();
      return jsonRes({ ok: true, revision, ...out });
    }

    if (pathname === "/api/edge/docs/diff" && request.method === "GET") {
      const keyPath = String(url.searchParams.get("keyPath") || url.searchParams.get("docKey") || "").trim();
      const fromVersion = url.searchParams.get("from") ?? url.searchParams.get("fromVersion") ?? "base";
      const toVersion = url.searchParams.get("to") ?? url.searchParams.get("toVersion") ?? "latest";
      const out = this.docHistory.diffVersions(keyPath, fromVersion, toVersion);
      return jsonRes(out, out.ok ? 200 : 404);
    }

    if (pathname === "/api/edge/analytics/sketch" && request.method === "GET") {
      const streamKey = String(url.searchParams.get("streamKey") || "global").trim().slice(0, 120) || "global";
      const parseOptNum = (v) => (v !== null && v !== undefined && String(v).trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
      const fromMs = parseOptNum(url.searchParams.get("fromMs"));
      const toMs = parseOptNum(url.searchParams.get("toMs"));
      const windowMs = parseOptNum(url.searchParams.get("windowMs"));
      const comparePrevMs = parseOptNum(url.searchParams.get("comparePrevMs"));
      const queryOut = this.aeroSketch.query({ streamKey, fromMs, toMs, windowMs, comparePrevMs });
      const qbatCorrelation = evaluateQbatSketchWindowCorrelation(queryOut.summary);
      const streams = this.aeroSketch.listStreams();
      return jsonRes({ ok: true, ...queryOut, qbatCorrelation, streams });
    }

    if (pathname === "/api/edge/analytics/sketch/record" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const streamKey = String(body?.streamKey || "global").trim().slice(0, 120) || "global";
      if (Array.isArray(body?.observations)) {
        const out = this.aeroSketch.recordBatch(body.observations.slice(0, 500), { streamKey });
        const revision = this.bumpRevision();
        return jsonRes({ ...out, revision });
      }
      const rawObs = body?.quotaToday
        ? buildObservationFromQuotaToday(body.quotaToday)
        : (body?.observation && typeof body.observation === "object" ? body.observation : body);
      const out = this.aeroSketch.record(rawObs, { streamKey });
      const revision = this.bumpRevision();
      return jsonRes({ ...out, revision });
    }

    if (pathname === "/api/edge/analytics/sketch/merge" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!body?.snapshot || typeof body.snapshot !== "object") {
        return jsonRes({ error: "snapshot object is required" }, 400);
      }
      const streamKey = String(body.streamKey || body.snapshot.streamKey || "global").trim().slice(0, 120) || "global";
      const out = this.aeroSketch.mergeSnapshot(body.snapshot, { streamKey });
      const revision = this.bumpRevision();
      return jsonRes({ ...out, revision });
    }

    if (pathname === "/api/edge/sync/merkle" && request.method === "GET") {
      return jsonRes(this.cavIndex.getMerkleState());
    }

    if (pathname === "/api/edge/sync/reconcile" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const wsId = String(body?.workspaceId || "default").trim() || "default";
      const out = this.cavIndex.syncFromLiveState(this.collectLiveCavInputs(wsId));
      if (out.changed > 0) this.bumpRevision();
      return jsonRes({ ...out, workspaceId: wsId, ...this.cavIndex.getMerkleState() });
    }

    if (pathname === "/api/edge/sync/delta" && request.method === "GET") {
      const sinceVersion = Math.max(0, Number(url.searchParams.get("sinceVersion") ?? url.searchParams.get("since") ?? 0) || 0);
      const rawNs = String(url.searchParams.get("namespaces") || "").trim();
      const namespaces = rawNs
        ? rawNs.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
        : null;
      const limit = Math.max(1, Math.min(2000, Number(url.searchParams.get("limit")) || 500));
      const includeProofs = url.searchParams.get("includeProofs") === "1" || url.searchParams.get("includeProofs") === "true";
      return jsonRes(this.cavIndex.getDeltaSince(sinceVersion, { namespaces, limit, includeProofs }));
    }

    if (pathname === "/api/edge/sync/delta" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const current = this.cavIndex.getMerkleState();
      if (body?.baseRootHash && body.baseRootHash !== current.rootHash && !body.force) {
        const diff = body.remoteSummary
          ? diffCavMerkleSummaries(current, body.remoteSummary)
          : diffCavMerkleSummaries(current, { rootHash: body.baseRootHash });
        return jsonRes({
          ok: false,
          conflict: true,
          error: "CAV root hash mismatch with baseRootHash; resolve or pass force=true.",
          currentRoot: current.rootHash,
          baseRootHash: body.baseRootHash,
          diff,
        }, 409);
      }
      const entries = Array.isArray(body?.entries) ? body.entries : [];
      if (entries.length > 2000) {
        return jsonRes({ ok: false, error: "entries batch exceeds maximum limit of 2000" }, 400);
      }
      const out = this.cavIndex.applyRemoteDelta(entries, {
        verifyProofs: body?.verifyProofs !== false,
        expectedRemoteRoot: String(body?.expectedRemoteRoot || ""),
      });
      if (Array.isArray(out.rejected) && out.rejected.length > 0 && out.appliedCount === 0 && body?.verifyProofs !== false) {
        return jsonRes({ ...out, ok: false }, 400);
      }
      const revision = out.appliedCount > 0 ? this.bumpRevision() : this.getRevision();
      return jsonRes({ ...out, ok: out.rejected.length === 0, revision });
    }

    if (pathname === "/api/edge/sync/proof" && request.method === "GET") {
      const namespace = String(url.searchParams.get("namespace") || "threads").trim();
      const key = String(url.searchParams.get("key") || "").trim();
      if (!key) return jsonRes({ error: "key query parameter is required" }, 400);
      const proof = this.cavIndex.getProof(namespace, key);
      if (!proof?.ok) {
        return jsonRes({ ok: false, error: "proof_not_found", proof }, 404);
      }
      const verification = verifyCavMembershipProof(proof, proof.rootHash);
      return jsonRes({ ok: Boolean(verification?.valid), proof, verification });
    }

    if (pathname === "/api/edge/sync/verify" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (body?.proof && typeof body.proof === "object") {
        const proofCheck = verifyCavMembershipProof(body.proof, body.expectedRootHash || body.proof.rootHash || "");
        return jsonRes({ ok: true, mode: "proof", ...proofCheck });
      }
      if (body?.remoteSummary && typeof body.remoteSummary === "object") {
        const diff = this.cavIndex.diffAgainstRemote(body.remoteSummary);
        return jsonRes({ ok: true, mode: "replica_diff", ...diff });
      }
      const wsId = String(body?.workspaceId || "default").trim() || "default";
      const report = this.cavIndex.verifyIntegrityAgainstLive(this.collectLiveCavInputs(wsId));
      return jsonRes({ ...report, mode: "live_tamper_check", workspaceId: wsId });
    }

    const chatItemMatch = pathname.match(/^\/api\/edge\/chats\/([a-zA-Z0-9_-]{2,80})$/);
    if (chatItemMatch && request.method === "GET") {
      const chat = this.studyChats.getChatById(chatItemMatch[1]);
      if (!chat) return jsonRes({ error: "Study chat not found" }, 404);
      return jsonRes({ ok: true, chat });
    }
    if (chatItemMatch && request.method === "DELETE") {
      const tid = chatItemMatch[1];
      const deleted = this.studyChats.deleteChat(tid);
      this.sql.exec("DELETE FROM threads WHERE id = ?", tid);
      try { this.cavIndex.removeEntry("threads", tid); } catch {}
      const revision = this.bumpRevision();
      this.broadcast({ type: "study_chat_deleted", threadId: tid, revision });
      return jsonRes({ ok: true, threadId: tid, deleted, revision, stats: this.studyChats.getStats() });
    }

    if (pathname === "/api/edge/notifications/read" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (Array.isArray(body.ids) && body.ids.length) {
        for (const id of body.ids.slice(0, 50)) {
          this.sql.exec("UPDATE notifications SET read = 1 WHERE id = ?", String(id));
        }
      } else {
        this.sql.exec("UPDATE notifications SET read = 1");
      }
      return jsonRes({ ok: true });
    }

    if (pathname === "/api/edge/reminders" && request.method === "GET") {
      const rows = this.sql.exec("SELECT id, thread_id, message, fire_at_ms, status, created_at FROM reminders ORDER BY fire_at_ms ASC LIMIT 50").toArray();
      const reminders = rows.map((r) => ({
        id: r.id,
        threadId: r.thread_id,
        message: r.message,
        fireAtMs: Number(r.fire_at_ms) || 0,
        status: r.status,
        createdAt: r.created_at,
      }));
      return jsonRes({ ok: true, reminders });
    }

    if (pathname === "/api/edge/reminders" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const threadId = String(body.threadId || "thread-coordinator").slice(0, 80);
      const message = String(body.message || "Review thread milestone").trim().slice(0, 240);
      const delayMs = Number(body.delayMs || 0);
      const fireAtMs = Number.isFinite(Number(body.fireAtMs)) && Number(body.fireAtMs) > Date.now()
        ? Number(body.fireAtMs)
        : Date.now() + Math.max(5_000, Math.min(30 * 86_400_000, delayMs || 3_600_000));
      const id = makeUid("rem");
      const createdAt = new Date().toISOString();
      this.sql.exec(
        "INSERT INTO reminders (id, thread_id, message, fire_at_ms, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)",
        id,
        threadId,
        message,
        fireAtMs,
        createdAt
      );
      await this.scheduleNextAlarm();
      return jsonRes({ ok: true, reminder: { id, threadId, message, fireAtMs, status: "pending", createdAt } }, 201);
    }

    const remDelMatch = pathname.match(/^\/api\/edge\/reminders\/([a-zA-Z0-9_-]{4,64})$/);
    if (remDelMatch && request.method === "DELETE") {
      this.sql.exec("DELETE FROM reminders WHERE id = ?", remDelMatch[1]);
      await this.scheduleNextAlarm();
      return jsonRes({ ok: true, deleted: true });
    }

    if (pathname === "/api/edge/shares" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const threadId = String(body.threadId || "").trim();
      let threadObj = body.thread && typeof body.thread === "object" ? body.thread : null;
      if (!threadObj && threadId) {
        const rows = this.sql.exec("SELECT data_json FROM threads WHERE id = ?", threadId).toArray();
        if (rows.length) {
          try { threadObj = JSON.parse(rows[0].data_json); } catch {}
        }
      }
      if (!threadObj) {
        return jsonRes({ error: "Thread not found to share" }, 404);
      }

      const token = makeUid("sh").replace(/[^a-zA-Z0-9_-]/g, "");
      const rawNodes = Array.isArray(body.nodes)
        ? body.nodes
        : Array.isArray(threadObj.nodes)
        ? threadObj.nodes
        : [];
      const sanitizedNodes = rawNodes.slice(-40).map((n) => ({
        role: n.role === "user" ? "user" : "model",
        text: String(n.text || ""),
      }));
      const artifacts = Array.isArray(body.artifacts)
        ? body.artifacts.slice(0, 10)
        : sanitizedNodes.flatMap((n, idx) => (n.role === "model" ? parseArtifacts(n.text, `sh-${idx}`).artifacts : []));

      const snapshot = {
        schema: "ai-kb-share-v1",
        token,
        title: String(threadObj.title || "Shared Study Thread").slice(0, 120),
        role: threadObj.role === "coordinator" ? "coordinator" : "worker",
        updatedAt: threadObj.updatedAt || new Date().toISOString().slice(0, 10),
        sharedAt: new Date().toISOString(),
        nodes: sanitizedNodes,
        artifacts,
      };

      const vaultResp = await callB2Vault(this.env, `shares/${token}.json`, {
        method: "PUT",
        body: JSON.stringify(snapshot),
        contentType: "application/json; charset=utf-8",
      });
      if (!vaultResp || !vaultResp.ok) {
        return jsonRes({ error: "Unable to persist share snapshot to Worker 2 Vault" }, 502);
      }

      return jsonRes({
        ok: true,
        token,
        key: `shares/${token}.json`,
        sharePath: `/s/${token}`,
        shareUrl: `${url.origin}/s/${token}`,
      }, 201);
    }

    const shareDelMatch = pathname.match(/^\/api\/edge\/shares\/([a-zA-Z0-9_-]{8,64})$/);
    if (shareDelMatch && request.method === "DELETE") {
      const token = shareDelMatch[1];
      const vaultResp = await callB2Vault(this.env, `shares/${token}.json`, { method: "DELETE" });
      if (!vaultResp || (!vaultResp.ok && vaultResp.status !== 404)) {
        return jsonRes({ error: "Failed to delete share from Worker 2 Vault" }, 502);
      }
      return jsonRes({ ok: true, token, deleted: true });
    }

    if (pathname === "/api/edge/vault/snapshot" && request.method === "POST") {
      const snap = this.getFullState();
      const key = this.getTenantB2Key(`workspace/snapshots/${new Date().toISOString().slice(0, 10)}.json`);
      const vaultResp = await callB2Vault(this.env, key, {
        method: "PUT",
        body: JSON.stringify(snap),
        contentType: "application/json; charset=utf-8",
      });
      if (!vaultResp || !vaultResp.ok) {
        return jsonRes({ error: "Snapshot upload to Worker 2 Vault failed" }, 502);
      }
      return jsonRes({ ok: true, key, revision: snap.revision });
    }

    if (pathname === "/api/edge/vault/notes" && (request.method === "GET" || request.method === "POST")) {
      const notesKey = this.getTenantB2Key("workspace/notes.json");
      if (request.method === "GET") {
        const resp = await callB2Vault(this.env, notesKey, { method: "GET" });
        if (!resp || resp.status === 404) return jsonRes({ ok: true, notes: [] });
        if (!resp.ok) return jsonRes({ error: "Failed to read notes from Vault" }, 502);
        const data = await resp.json().catch(() => ({ notes: [] }));
        return jsonRes({ ok: true, notes: data.notes || [] });
      }
      const body = await request.json().catch(() => ({}));
      const notes = Array.isArray(body.notes) ? body.notes.slice(0, 60) : [];
      const nowIso = new Date().toISOString();
      this.setMeta("customNotes", JSON.stringify(notes), nowIso);
      const resp = await callB2Vault(this.env, notesKey, {
        method: "PUT",
        body: JSON.stringify({ updatedAt: nowIso, notes }),
        contentType: "application/json; charset=utf-8",
      });
      if (!resp || !resp.ok) return jsonRes({ error: "Failed to save notes to Vault" }, 502);
      return jsonRes({ ok: true, count: notes.length });
    }

    if (pathname === "/api/edge/vault/tracks" && (request.method === "GET" || request.method === "POST")) {
      const tracksKey = this.getTenantB2Key("workspace/tracks.json");
      if (request.method === "GET") {
        const resp = await callB2Vault(this.env, tracksKey, { method: "GET" });
        if (!resp || resp.status === 404) return jsonRes({ ok: true, tracks: [] });
        if (!resp.ok) return jsonRes({ error: "Failed to read tracks from Vault" }, 502);
        const data = await resp.json().catch(() => ({ tracks: [] }));
        return jsonRes({ ok: true, tracks: data.tracks || [] });
      }
      const body = await request.json().catch(() => ({}));
      const tags = Array.isArray(body.tracks) ? body.tracks.slice(0, 50) : [];
      await this.appendTracksToVault(tags, new Date().toISOString());
      return jsonRes({ ok: true, added: tags.length });
    }

    return null;
  };
}
