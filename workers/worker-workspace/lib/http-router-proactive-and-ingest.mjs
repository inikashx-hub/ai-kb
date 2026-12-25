import {
  buildDualOrderFilterPayloads,
  fuseDualOrderFilterVerdicts,
  shouldRunDualOrderFilter,
} from "../../../web/lib/search-core.mjs";
import {
  randomTokenBase64Url,
  DEFAULT_OUTBOX_LIMIT,
  buildOutboxDigestSummary,
  validateLocalNodeCommand,
} from "../../../web/lib/duet-core.mjs";
import {
  DEFAULT_PRIMARY_TEXT_MODEL,
} from "../../../web/lib/gemini-cascade-core.mjs";
import {
  normalizeProspectiveIntention,
  recordInterventionFeedback,
  runHistoricalReplayCheck,
} from "../../../web/lib/proactivity-core.mjs";
import {
  decodePubSubPushMessage,
  normalizeWebhookPayloadToEvent,
  normalizeWebhookSourceRecord,
} from "../../../web/lib/event-ingestion-core.mjs";
import {
  extractGraphUpdatesFromWorkspaceDoc,
} from "../../../web/lib/knowledge-graph-core.mjs";

export function createProactiveAndIngestRouteHandler({
  constantTimeEqual,
  jsonRes,
}) {
  return async function handleProactiveAndIngestRoutes(request, url, pathname) {
    // Unified Cross-Session Knowledge Graph & Proactivity Triage Endpoints
    if (pathname === "/api/edge/knowledge-graph" && request.method === "GET") {
      const sourceKind = String(url.searchParams.get("sourceKind") || "all").trim();
      const taintStatus = String(url.searchParams.get("taintStatus") || "all").trim();
      const query = String(url.searchParams.get("q") || url.searchParams.get("query") || "").trim();
      const limit = Math.max(1, Math.min(120, Number(url.searchParams.get("limit")) || 50));
      const startMs = Number(url.searchParams.get("startMs")) || 0;
      const endMs = Number(url.searchParams.get("endMs")) || 0;
      const asOfMs = Number(url.searchParams.get("asOfMs")) || 0;
      const recencyDays = Number(url.searchParams.get("recencyDays")) || 0;
      const dateFrom = String(url.searchParams.get("dateFrom") || "").trim();
      const dateTo = String(url.searchParams.get("dateTo") || "").trim();
      const snap = this.kgStore.listGraphSnapshot({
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
      return jsonRes({ ok: true, ...snap });
    }

    if (pathname === "/api/edge/knowledge-graph/query" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = this.kgStore.queryRelevantGraphContext({
        query: String(body?.query || body?.q || ""),
        topicScope: String(body?.topicScope || ""),
        sourceKind: String(body?.sourceKind || "all"),
        limitEntities: Math.max(1, Math.min(50, Number(body?.limitEntities) || 10)),
        limitEpisodes: Math.max(1, Math.min(50, Number(body?.limitEpisodes) || 10)),
        startMs: body?.startMs,
        endMs: body?.endMs,
        asOfMs: body?.asOfMs,
        dateFrom: body?.dateFrom,
        dateTo: body?.dateTo,
        recencyDays: body?.recencyDays,
        timeRange: body?.timeRange,
        useGraphIndex: body?.useGraphIndex,
      });
      return jsonRes({ ok: true, ...out });
    }

    if (pathname === "/api/edge/knowledge-graph/compare" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = this.kgStore.compareGraphTimeWindows({
        baselineWindow: body?.baselineWindow || {},
        targetWindow: body?.targetWindow || {},
        query: String(body?.query || ""),
        topicScope: String(body?.topicScope || ""),
        sourceKind: String(body?.sourceKind || "all"),
        entityTypes: Array.isArray(body?.entityTypes) ? body.entityTypes : null,
        limit: Math.max(1, Math.min(30, Number(body?.limit) || 10)),
      });
      return jsonRes({ ok: true, ...out });
    }

    if (pathname === "/api/edge/knowledge-graph/timeline" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = await this.kgStore.queryEpisodicTimeline({
        query: String(body?.query || ""),
        topicScope: String(body?.topicScope || ""),
        entityKey: String(body?.entityKey || ""),
        sourceKind: String(body?.sourceKind || "all"),
        startMs: body?.startMs,
        endMs: body?.endMs,
        asOfMs: body?.asOfMs,
        dateFrom: body?.dateFrom,
        dateTo: body?.dateTo,
        recencyDays: body?.recencyDays,
        timeRange: body?.timeRange,
        maxHops: Math.max(1, Math.min(6, Number(body?.maxHops) || 4)),
        limitEpisodes: Math.max(1, Math.min(25, Number(body?.limitEpisodes) || 12)),
        direction: String(body?.direction || "both"),
        includeQuarantined: Boolean(body?.includeQuarantined),
      });
      return jsonRes({ ok: true, ...out });
    }

    if (pathname === "/api/edge/knowledge-graph/facts" && request.method === "GET") {
      const episodeId = String(url.searchParams.get("episodeId") || "").trim();
      const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit")) || 50));
      const includeQuarantined = url.searchParams.get("includeQuarantined") === "1";
      const out = this.kgStore.getEpisodeFactsAndLinks({ episodeId, includeQuarantined, limit });
      if (!out.ok) return jsonRes(out, out.quarantined ? 403 : 404);
      return jsonRes(out);
    }

    if (pathname === "/api/edge/knowledge-graph/history" && request.method === "GET") {
      const entityKey = String(url.searchParams.get("entityKey") || "").trim();
      const edgeId = String(url.searchParams.get("edgeId") || "").trim();
      const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit")) || 30));
      const hist = this.kgStore.getEntityHistory({ entityKey, edgeId, limit });
      return jsonRes({ ok: true, ...hist });
    }

    if (pathname === "/api/edge/knowledge-graph/resolve" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const action = body?.action === "discard" ? "discard" : "approve";
      const out = this.kgStore.resolveQuarantinedEpisode({
        episodeId: String(body?.episodeId || ""),
        action,
        endorsedBy: String(body?.endorsedBy || "passkey_hitl"),
        endorsementId: String(body?.endorsementId || ""),
      });
      if (!out.ok) return jsonRes(out, out.tampered ? 409 : 404);
      if (action === "approve" && out.summary) {
        const nextMem = this.kgStore.projectMemorySummary({
          existingMemory: this.getMeta("projectMemory", ""),
        });
        const nowIso = new Date().toISOString();
        this.setMeta("projectMemory", nextMem, nowIso);
        this.bumpRevision(nowIso);
      }
      try {
        this.cavIndex.syncFromLiveState({
          kgEpisodes: this.collectLiveEpisodesForCav(200),
          workspaceId: "default",
          workspaceTaint: this.getWorkspaceTaintStatusSync("default"),
        });
      } catch {}
      this.broadcast({ type: "proactive_updated" });
      return jsonRes({ ...out, stats: this.kgStore.listGraphSnapshot({ limit: 1 }).stats });
    }

    if (pathname === "/api/edge/knowledge-graph/consolidate" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const nowMs = Number(body?.nowMs) > 0 ? Number(body.nowMs) : Date.now();
      const nowIso = new Date(nowMs).toISOString();
      try {
        const digestRaw = this.getMeta("scheduleDigestJson", "");
        if (digestRaw) {
          const upDoc = extractGraphUpdatesFromWorkspaceDoc({
            keyPath: "workspace/schedule_digest.json",
            content: digestRaw,
            nowMs,
          });
          this.kgStore.upsertGraphUpdates({ ...upDoc, nowMs });
        }
        const sleepRes = this.runMemorySleepConsolidation({
          nowMs,
          ...(Number(body?.maxActiveEpisodes) > 0 ? { maxActiveEpisodes: Number(body.maxActiveEpisodes) } : {}),
          ...(body?.minUtility !== undefined ? { minUtility: Number(body.minUtility) } : {}),
          ...(body?.minNoveltyThreshold !== undefined ? { minNoveltyThreshold: Number(body.minNoveltyThreshold) } : {}),
        });
        const rememIndexed = this.kgStore.indexEpisodicGistsAndFacts({ nowMs });
        this.bumpRevision(nowIso);
        this.broadcast({ type: "proactive_updated" });
        return jsonRes({
          ok: true,
          projectMemoryLength: Number(sleepRes.projectMemoryLength || 0),
          sleepMaintenance: sleepRes,
          rememIndexed,
          ...this.kgStore.listGraphSnapshot({ limit: 25 }),
        });
      } catch (err) {
        return jsonRes({ error: String(err?.message || "Knowledge graph consolidation failed") }, 500);
      }
    }

    if (pathname === "/api/edge/proactive/telemetry" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const nowMs = Date.now();
      const saved = this.saveStudyTelemetrySnapshot(body?.studyState || body, nowMs);
      let evaluation = null;
      if (body?.evaluateNow === true) {
        const evOut = await this.evaluateWorkerProactiveCuesAsync({
          focusState: String(body?.focusState || saved.focusStateHint || "idle"),
          recordDecision: body?.recordDecision !== false,
        });
        evaluation = evOut.evaluation;
      }
      return jsonRes({
        ok: true,
        syncedAtMs: saved.syncedAtMs,
        telemetrySummary: {
          syncedAtMs: saved.syncedAtMs,
          dueCards: saved.dueCards,
          mistakesCount: saved.mistakes.length,
          mocksCount: saved.mocks.length,
          prelimsDays: saved.prelimsDays,
        },
        ...(evaluation ? { evaluation } : {}),
      });
    }

    if (pathname === "/api/edge/proactive/intentions" && request.method === "POST") {
      const raw = await request.json().catch(() => ({}));
      const nowIso = new Date().toISOString();
      const item = normalizeProspectiveIntention(raw);
      const existing = this.getProspectiveIntentions().filter((x) => x.id !== item.id);
      const intentions = this.saveProspectiveIntentions([item, ...existing], nowIso);
      this.bumpRevision(nowIso);
      this.broadcast({ type: "proactive_updated" });
      return jsonRes({ ok: true, intention: item, intentions }, 201);
    }

    const proactiveIntDelMatch = pathname.match(/^\/api\/edge\/proactive\/intentions\/([a-zA-Z0-9_-]{3,64})$/);
    if (proactiveIntDelMatch && request.method === "DELETE") {
      const id = proactiveIntDelMatch[1];
      const nowIso = new Date().toISOString();
      const intentions = this.saveProspectiveIntentions(this.getProspectiveIntentions().filter((x) => x.id !== id), nowIso);
      this.bumpRevision(nowIso);
      this.broadcast({ type: "proactive_updated" });
      return jsonRes({ ok: true, deleted: true, intentions });
    }

    if (pathname === "/api/edge/proactive/feedback" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      let nextCal = this.getProactiveCalibration();
      if (typeof body?.dndEnabled === "boolean") nextCal.dndEnabled = body.dndEnabled;
      if (body?.posture) nextCal.posture = String(body.posture);
      if (body?.outcome) {
        nextCal = recordInterventionFeedback(nextCal, body.outcome, nowMs);
      }
      const calibration = this.saveProactiveCalibration(nextCal, nowIso);
      if (body?.auditEntry && typeof body.auditEntry === "object") {
        this.appendProactiveAudit(body.auditEntry, nowIso);
      }
      this.bumpRevision(nowIso);
      this.broadcast({ type: "proactive_updated" });
      return jsonRes({ ok: true, calibration, auditLog: this.getProactiveAuditLog() });
    }

    if (pathname === "/api/edge/proactive/replay" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const intention = body?.intention || this.getProspectiveIntentions().find((x) => x.id === body?.intentionId);
      if (!intention) return jsonRes({ error: "Intention not found" }, 404);
      const studyState = await this.buildWorkerStudyStateAsync({ overrideStudyState: body?.studyState || null });
      const replay = runHistoricalReplayCheck(intention, studyState);
      return jsonRes({ ok: true, replay });
    }

    if (pathname === "/api/edge/proactive/evaluate" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (body?.studyState && typeof body.studyState === "object" && Object.keys(body.studyState).length > 0) {
        this.saveStudyTelemetrySnapshot(body.studyState, Date.now());
      }
      const out = await this.evaluateWorkerProactiveCuesAsync({
        overrideStudyState: body?.useServerState === true ? null : body?.studyState || null,
        focusState: String(body?.focusState || ""),
        recordDecision: body?.recordDecision !== false,
      });
      return jsonRes({
        ok: true,
        evaluation: out.evaluation,
        calibration: out.calibration,
        auditLog: out.auditLog,
        usedServerStudyState: !(body?.studyState && Object.keys(body.studyState).length > 0),
      });
    }

    if (pathname === "/api/edge/proactive/prewarm" && request.method === "GET") {
      return jsonRes({ ok: true, prewarm: this.getPrewarmStatus() });
    }

    if (pathname === "/api/edge/proactive/prewarm" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = await this.runWorkerIdlePrewarmPassAsync({
        force: body?.force === true,
        reason: String(body?.reason || "api_prewarm").slice(0, 48),
        nowMs: Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : Date.now(),
      });
      return jsonRes({
        ...out,
        prewarm: this.getPrewarmStatus(),
      });
    }

    if (pathname === "/api/edge/sleep-compute" && request.method === "GET") {
      const snap = this.sleepCompute?.getSnapshot?.() || { consolidatedState: null, inferences: [], followupDrafts: [] };
      return jsonRes({
        ok: true,
        stats: this.sleepCompute?.getStats?.() || null,
        consolidatedState: snap.consolidatedState,
        inferences: snap.inferences,
        followupDrafts: snap.followupDrafts,
      });
    }

    if (pathname === "/api/edge/sleep-compute/run" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const triggerKind = body?.triggerKind === "webhook_burst" || body?.triggerKind === "idle_gap"
        ? body.triggerKind
        : "manual";
      const out = await this.runWorkerSleepComputePassAsync({
        triggerKind,
        force: body?.force === true,
        ignoreIdleGapCheck: body?.ignoreIdleGapCheck === true || triggerKind === "manual",
        threadId: String(body?.threadId || "").slice(0, 80),
        topicScope: String(body?.topicScope || "").slice(0, 120),
        recentMessages: Array.isArray(body?.recentMessages) ? body.recentMessages : null,
        ingestedEvents: Array.isArray(body?.ingestedEvents) ? body.ingestedEvents : null,
        nowMs: Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : Date.now(),
      });
      const snap = this.sleepCompute?.getSnapshot?.() || { consolidatedState: null, inferences: [], followupDrafts: [] };
      return jsonRes({
        ...out,
        stats: this.sleepCompute?.getStats?.() || null,
        consolidatedState: snap.consolidatedState,
        inferences: snap.inferences,
        followupDrafts: snap.followupDrafts,
      });
    }

    if (pathname === "/api/edge/sleep-compute" && request.method === "DELETE") {
      this.sleepCompute?.clear?.();
      return jsonRes({
        ok: true,
        cleared: true,
        stats: this.sleepCompute?.getStats?.() || null,
      });
    }

    if (pathname === "/api/edge/ingest/status" && request.method === "GET") {
      const telemetry = this.getStudyTelemetrySnapshot();
      return jsonRes({
        ok: true,
        cursors: this.listIngestionCursors(),
        webhookSources: this.listWebhookSources(),
        recentEvents: this.listRecentIngestedEvents({ limit: 25 }),
        wakeGateStats: this.getWakeGateStats(),
        telemetrySummary: {
          syncedAtMs: telemetry.syncedAtMs,
          dueCards: telemetry.dueCards,
          mistakesCount: telemetry.mistakes.length,
          mocksCount: telemetry.mocks.length,
        },
        pushConfigured: {
          gmailPubSub: Boolean(String(this.env?.GMAIL_PUBSUB_TOPIC || "").trim()),
          calendarWatch: /^https:\/\//i.test(String(this.lastPublicOrigin || this.getMeta("lastPublicOrigin", "") || "").trim()),
        },
      });
    }

    if (pathname === "/api/edge/ingest/sync" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = await this.runWorkerEventIngestionPassAsync({
        force: true,
        targetSlot: String(body?.slot || "").trim().toLowerCase(),
        providers: Array.isArray(body?.providers) ? body.providers : null,
        evaluateCues: body?.evaluateCues !== false,
      });
      return jsonRes({
        ...out,
        cursors: this.listIngestionCursors(),
        recentEvents: this.listRecentIngestedEvents({ limit: 25 }),
      });
    }

    if ((pathname === "/api/edge/ingest/sources" || pathname === "/api/edge/proactive/ingest/sources") && request.method === "GET") {
      return jsonRes({ ok: true, sources: this.listWebhookSources() });
    }

    if ((pathname === "/api/edge/ingest/sources" || pathname === "/api/edge/proactive/ingest/sources") && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!String(body?.label || body?.name || "").trim()) {
        return jsonRes({ error: "Webhook source label is required." }, 400);
      }
      const nowMs = Date.now();
      const norm = normalizeWebhookSourceRecord(body, { nowMs });
      const existingRows = this.sql.exec("SELECT id, secret_hash FROM webhook_sources WHERE id = ?", norm.id).toArray();
      const existing = existingRows[0] || null;
      const plainSecret = existing ? "" : `whsec_${randomTokenBase64Url(24)}`;
      const secretHash = existing ? existing.secret_hash : await this.sha256Hex(plainSecret);
      this.sql.exec(
        `INSERT INTO webhook_sources (
          id, label, subject, topic_tags_json, default_priority, target_routine_id,
          auto_triage, secret_hash, enabled, last_event_at_ms, event_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          label=excluded.label, subject=excluded.subject, topic_tags_json=excluded.topic_tags_json,
          default_priority=excluded.default_priority, target_routine_id=excluded.target_routine_id,
          auto_triage=excluded.auto_triage, enabled=excluded.enabled, updated_at=excluded.updated_at`,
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
      const saved = this.listWebhookSources().find((s) => s.id === norm.id);
      this.broadcast({ type: "ingestion_updated" });
      return jsonRes(
        {
          ok: true,
          source: saved,
          webhookPath: `/api/edge/ingest/webhooks/${encodeURIComponent(norm.id)}`,
          ...(plainSecret ? { webhookSecret: plainSecret } : {}),
        },
        existing ? 200 : 201
      );
    }

    const ingestSrcMatch = pathname.match(/^\/api\/edge\/(?:proactive\/)?ingest\/sources\/([a-zA-Z0-9_-]{3,48})$/);
    if (ingestSrcMatch && request.method === "PUT") {
      const id = ingestSrcMatch[1];
      const rows = this.sql.exec("SELECT * FROM webhook_sources WHERE id = ?", id).toArray();
      if (!rows.length) return jsonRes({ error: "Webhook source not found" }, 404);
      const existing = rows[0];
      const body = await request.json().catch(() => ({}));
      let existingTags = [];
      try { existingTags = JSON.parse(existing.topic_tags_json || "[]"); } catch {}
      const norm = normalizeWebhookSourceRecord(
        {
          id,
          label: body?.label ?? existing.label,
          subject: body?.subject ?? existing.subject,
          topicTags: body?.topicTags ?? existingTags,
          defaultPriority: body?.defaultPriority ?? existing.default_priority,
          targetRoutineId: body?.targetRoutineId ?? existing.target_routine_id,
          autoTriage: body?.autoTriage ?? Boolean(existing.auto_triage),
          enabled: body?.enabled ?? Boolean(existing.enabled),
          createdAt: existing.created_at,
        },
        { nowMs: Date.now() }
      );
      this.sql.exec(
        "UPDATE webhook_sources SET label=?, subject=?, topic_tags_json=?, default_priority=?, target_routine_id=?, auto_triage=?, enabled=?, updated_at=? WHERE id=?",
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
      const saved = this.listWebhookSources().find((s) => s.id === id);
      this.broadcast({ type: "ingestion_updated" });
      return jsonRes({ ok: true, source: saved });
    }
    if (ingestSrcMatch && request.method === "DELETE") {
      const id = ingestSrcMatch[1];
      this.sql.exec("DELETE FROM webhook_sources WHERE id = ?", id);
      this.broadcast({ type: "ingestion_updated" });
      return jsonRes({ ok: true, deleted: true, sources: this.listWebhookSources() });
    }

    const ingestWebhookMatch = pathname.match(/^\/api\/edge\/(?:proactive\/)?ingest\/(?:webhooks|webhook)\/([a-zA-Z0-9_-]{3,48})$/);
    if (ingestWebhookMatch && request.method === "POST") {
      const sourceId = ingestWebhookMatch[1];
      const rows = this.sql.exec("SELECT * FROM webhook_sources WHERE id = ?", sourceId).toArray();
      if (!rows.length) return jsonRes({ error: "Webhook source not found" }, 404);
      const row = rows[0];
      if (!row.enabled) return jsonRes({ error: "Webhook source is paused" }, 409);
      const authHdr = request.headers.get("Authorization") || "";
      const bearer = /^Bearer\s+(.+)$/i.test(authHdr) ? authHdr.replace(/^Bearer\s+/i, "").trim() : "";
      const provided = bearer || request.headers.get("X-Webhook-Secret") || url.searchParams.get("token") || "";
      if (!provided || !row.secret_hash || !(await constantTimeEqual(await this.sha256Hex(provided), row.secret_hash))) {
        return jsonRes({ error: "Invalid webhook secret" }, 401);
      }
      let topicTags = [];
      try { topicTags = JSON.parse(row.topic_tags_json || "[]"); } catch {}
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
      const body = await request.json().catch(() => ({}));
      const event = normalizeWebhookPayloadToEvent({
        source: sourceObj,
        body: body && typeof body === "object" ? body : {},
        nowMs,
      });
      const out = await this.ingestCanonicalEventAsync(event, {
        targetRoutineId: sourceObj.targetRoutineId,
        autoTriage: sourceObj.autoTriage,
      });
      if (!out.duplicate) {
        this.sql.exec(
          "UPDATE webhook_sources SET last_event_at_ms = ?, event_count = event_count + 1, updated_at = ? WHERE id = ?",
          nowMs,
          new Date(nowMs).toISOString(),
          sourceObj.id
        );
      }
      return jsonRes(
        {
          ok: true,
          duplicate: Boolean(out.duplicate),
          eventId: out.event.id,
          decision: out.decision,
          triageTier: out.tier1Verdict?.triageTier || "",
          wakeGated: Boolean(out.tier1Verdict?.wakeGated),
          gateReason: out.wakeGate?.gateReason || "",
          tier1Verdict: out.tier1Verdict,
          diffStatus: out.diffStatus,
          outboxId: out.outboxItem?.id || "",
          routineJobId: out.routineRun?.jobId || "",
        },
        out.duplicate ? 200 : 202
      );
    }

    if (pathname === "/api/edge/ingest/push/gmail" && request.method === "POST") {
      const expectedToken = String(this.env?.GMAIL_PUSH_VERIFICATION_TOKEN || this.env?.WORKSPACE_AUTH_SECRET || "").trim();
      if (!expectedToken) {
        return jsonRes({ error: "Push verification token not configured on worker." }, 503);
      }
      const authHdr = request.headers.get("Authorization") || "";
      const bearer = /^Bearer\s+(.+)$/i.test(authHdr) ? authHdr.replace(/^Bearer\s+/i, "").trim() : "";
      const provided = bearer || request.headers.get("X-Webhook-Secret") || url.searchParams.get("token") || "";
      if (!provided || !(await constantTimeEqual(provided, expectedToken))) {
        return jsonRes({ error: "Invalid Gmail push verification token." }, 401);
      }
      const body = await request.json().catch(() => ({}));
      const decoded = decodePubSubPushMessage(body);
      if (!decoded.ok) return jsonRes({ error: decoded.error }, 400);
      const pack = this.getActiveDomainPack("");
      const statuses = this.getWorkspaceVaultStatusesSync({ packId: pack.id, slotDefs: pack.workspaceSlots });
      const matchedSlot = decoded.emailAddress
        ? statuses.find((s) => s.connected && String(s.email || "").toLowerCase() === decoded.emailAddress)?.slot || ""
        : "";
      const out = await this.runWorkerEventIngestionPassAsync({
        force: true,
        targetSlot: matchedSlot,
        providers: ["gmail"],
        evaluateCues: false,
      });
      return jsonRes({ ok: true, slot: matchedSlot || "all", ...out }, 202);
    }

    if (pathname === "/api/edge/ingest/push/calendar" && request.method === "POST") {
      const channelId = String(request.headers.get("x-goog-channel-id") || "").trim();
      const channelToken = String(request.headers.get("x-goog-channel-token") || "").trim();
      const resourceState = String(request.headers.get("x-goog-resource-state") || "").trim().toLowerCase();
      if (!channelId || !channelToken) {
        return jsonRes({ error: "Missing Calendar watch channel headers." }, 401);
      }
      const rows = this.sql
        .exec("SELECT slot_id, watch_token_hash FROM ingestion_cursors WHERE provider = 'calendar' AND watch_channel_id = ?", channelId)
        .toArray();
      if (!rows.length || !rows[0].watch_token_hash || !(await constantTimeEqual(await this.sha256Hex(channelToken), rows[0].watch_token_hash))) {
        return jsonRes({ error: "Invalid Calendar watch channel token." }, 401);
      }
      if (resourceState === "sync") {
        return jsonRes({ ok: true, ack: "sync", slot: rows[0].slot_id }, 200);
      }
      const out = await this.runWorkerEventIngestionPassAsync({
        force: true,
        targetSlot: rows[0].slot_id,
        providers: ["calendar"],
        evaluateCues: false,
      });
      return jsonRes({ ok: true, slot: rows[0].slot_id, ...out }, 202);
    }

    // Web Push VAPID & Subscription endpoints
    if (pathname === "/api/edge/push/vapid-public-key" && request.method === "GET") {
      const v = await this.getOrCreateVapidKeys();
      return jsonRes({ ok: true, publicKey: v.publicKey });
    }

    if (pathname === "/api/edge/push/subscribe" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const sub = body.subscription || body;
      const endpoint = String(sub?.endpoint || "").trim();
      const p256dh = String(sub?.keys?.p256dh || "").trim();
      const auth = String(sub?.keys?.auth || "").trim();
      if (!/^https:\/\//i.test(endpoint) || !p256dh || !auth) {
        return jsonRes({ error: "Valid HTTPS Web Push subscription is required." }, 400);
      }
      const nowIso = new Date().toISOString();
      this.sql.exec(
        `INSERT INTO push_subscriptions (endpoint, p256dh, auth, label, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, label=excluded.label, updated_at=excluded.updated_at`,
        endpoint,
        p256dh,
        auth,
        String(body.label || "Browser Device").slice(0, 64),
        nowIso,
        nowIso
      );
      return jsonRes({ ok: true, subscribed: true });
    }

    if (pathname === "/api/edge/push/unsubscribe" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const endpoint = String(body.endpoint || "").trim();
      if (endpoint) this.sql.exec("DELETE FROM push_subscriptions WHERE endpoint = ?", endpoint);
      return jsonRes({ ok: true, subscribed: false });
    }

    if (pathname === "/api/edge/push/test" && request.method === "POST") {
      const res = await this.dispatchWebPush({
        title: "AI KB Duet Push Test",
        body: "Background alerts & approval notifications are active on this device.",
        kind: "test",
        url: "/?mode=home",
      });
      return jsonRes({ ok: true, ...res });
    }

    // -----------------------------------------------------------------------
    // P2: Outbox & Deliverables Queue Endpoints
    // -----------------------------------------------------------------------
    if (pathname === "/api/edge/outbox" && request.method === "GET") {
      const status = String(url.searchParams.get("status") || "active");
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || DEFAULT_OUTBOX_LIMIT));
      const items = this.listOutboxItems({ status, limit });
      const summary = buildOutboxDigestSummary(items);
      return jsonRes({ ok: true, items, summary });
    }

    if (pathname === "/api/edge/outbox" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!body || typeof body !== "object" || !String(body.title || "").trim()) {
        return jsonRes({ error: "title is required" }, 400);
      }
      const item = this.addOutboxItem(body);
      return jsonRes({ ok: true, item }, 201);
    }

    const obReadMatch = pathname.match(/^\/api\/edge\/outbox\/([a-zA-Z0-9_-]{4,64})\/read$/);
    if (obReadMatch && request.method === "POST") {
      return jsonRes(this.markOutboxItemRead(obReadMatch[1]));
    }

    const obDismissMatch = pathname.match(/^\/api\/edge\/outbox\/([a-zA-Z0-9_-]{4,64})\/dismiss$/);
    if (obDismissMatch && request.method === "POST") {
      return jsonRes(this.dismissOutboxItem(obDismissMatch[1]));
    }

    if (pathname === "/api/edge/outbox/clear" && request.method === "POST") {
      return jsonRes(this.clearOutbox());
    }

    // -----------------------------------------------------------------------
    // P2: Event Inbox & Follow-Up Endpoints
    // -----------------------------------------------------------------------
    if (pathname === "/api/edge/followups" && request.method === "GET") {
      const status = String(url.searchParams.get("status") || "pending");
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 50));
      return jsonRes({ ok: true, followups: this.listFollowups({ status, limit }) });
    }

    if (pathname === "/api/edge/followups" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!body || typeof body !== "object" || !String(body.prompt || "").trim()) {
        return jsonRes({ error: "prompt is required" }, 400);
      }
      const item = this.addFollowup(body);
      return jsonRes({ ok: true, followup: item }, 201);
    }

    const fuDelMatch = pathname.match(/^\/api\/edge\/followups\/([a-zA-Z0-9_-]{4,64})$/);
    if (fuDelMatch && request.method === "DELETE") {
      return jsonRes(this.cancelFollowup(fuDelMatch[1]));
    }

    // -----------------------------------------------------------------------
    // P2: Local Companion Node Lease Endpoints
    // -----------------------------------------------------------------------
    if ((pathname === "/api/edge/node/status" || pathname === "/api/node/status") && request.method === "GET") {
      return jsonRes({ ok: true, ...this.getLocalNodeStatus() });
    }

    if ((pathname === "/api/edge/node/pair" || pathname === "/api/node/pair") && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      return jsonRes(this.pairLocalNode(body), 201);
    }

    if ((pathname === "/api/edge/node/renew-lease" || pathname === "/api/node/renew-lease") && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      return jsonRes(this.renewLocalNodeLease(body?.nodeId, body?.leaseMs));
    }

    if ((pathname === "/api/edge/node/revoke" || pathname === "/api/node/revoke") && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      return jsonRes(this.revokeLocalNode(body?.nodeId));
    }

    if ((pathname === "/api/edge/node/validate-command" || pathname === "/api/node/validate-command") && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      return jsonRes(validateLocalNodeCommand(String(body?.command || "")));
    }

    // Coordinator Dispatch & Dual-Order Final Filter on Edge
    if (pathname === "/api/edge/dispatch" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const goal = String(body.goal || "").trim().slice(0, 4000);
      if (!goal) return jsonRes({ error: "Goal prompt is required" }, 400);
      const gen = await this.callWorkerGeminiJson({
        model: DEFAULT_PRIMARY_TEXT_MODEL,
        thinkingLevel: "LOW",
        prompt: `Break this SBI PO 2027 study goal into 2 to 4 parallel specialist worker threads (quant, reasoning, english, ga):\nGoal: ${goal}`,
        responseSchema: {
          type: "OBJECT",
          properties: {
            planSummary: { type: "STRING" },
            tasks: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  title: { type: "STRING" },
                  topicScope: { type: "STRING" },
                  prompt: { type: "STRING" },
                },
                required: ["title", "prompt"],
              },
            },
          },
          required: ["planSummary", "tasks"],
        },
      });
      if (!gen?.parsed?.tasks?.length) {
        return jsonRes({ error: "Unable to dispatch sub-tasks" }, 502);
      }
      return jsonRes({ ok: true, planSummary: gen.parsed.planSummary || "", tasks: gen.parsed.tasks.slice(0, 4) });
    }

    if (pathname === "/api/edge/filter" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const query = String(body.query || "").trim();
      const candidates = Array.isArray(body.candidates) ? body.candidates : [];
      if (!query || !candidates.length) return jsonRes({ ok: true, candidates, used: false });
      const pool = candidates.slice(0, 8);
      const dualGate = shouldRunDualOrderFilter(pool, { forceDualOrder: body.forceDualOrder === true });
      if (!dualGate.runFilter) {
        return jsonRes({ ok: true, candidates, used: false, reason: dualGate.reason });
      }
      const dual = buildDualOrderFilterPayloads(query, pool, { intent: body.intent || "search" });
      if (!dualGate.dualOrder) {
        const fwd = await this.callWorkerGeminiJson({
          prompt: dual.forward.prompt,
          responseSchema: dual.forward.responseSchema,
          thinkingLevel: dualGate.thinkingLevel,
        }).catch(() => null);
        if (!fwd?.parsed) return jsonRes({ ok: true, candidates, used: false });
        return jsonRes({ ok: true, candidates: fuseDualOrderFilterVerdicts(candidates, fwd.parsed, null), used: true, dualOrder: false });
      }
      const [fwd, rev] = await Promise.allSettled([
        this.callWorkerGeminiJson({ prompt: dual.forward.prompt, responseSchema: dual.forward.responseSchema, thinkingLevel: dualGate.thinkingLevel }),
        this.callWorkerGeminiJson({ prompt: dual.reverse.prompt, responseSchema: dual.reverse.responseSchema, thinkingLevel: dualGate.thinkingLevel }),
      ]);
      const fwdParsed = fwd.status === "fulfilled" ? fwd.value?.parsed : null;
      const revParsed = rev.status === "fulfilled" ? rev.value?.parsed : null;
      if (!fwdParsed && !revParsed) return jsonRes({ ok: true, candidates, used: false });
      return jsonRes({ ok: true, candidates: fuseDualOrderFilterVerdicts(candidates, fwdParsed, revParsed), used: true, dualOrder: Boolean(fwdParsed && revParsed) });
    }

    return null;
  };
}
