import {
  computeRoutineFailureSchedule,
  shouldSkipOverlappingRoutineRun,
} from "../../../web/lib/routine-resilience.mjs";
import {
  computeNextRoutineRunMs,
  normalizeRoutineEventSource,
  resolveRoutineTargetRole,
  normalizeAllowedConnectors,
  randomTokenBase64Url,
} from "../../../web/lib/duet-core.mjs";
import {
  buildGmailMessageRequest,
  googleFetchJsonOrText,
  normalizeGmailMessageSummary,
} from "../../../web/lib/workspace-core.mjs";
import { DEFAULT_PRIMARY_TEXT_MODEL } from "../../../web/lib/gemini-cascade-core.mjs";
import { isWorkspaceAuthFailure } from "../../../web/lib/workspace-vault-core.mjs";
import {
  DEFAULT_PROACTIVITY_CALIBRATION,
  DEFAULT_PROSPECTIVE_INTENTIONS,
  ZERO_LLM_WAKE_GATE_TIER,
  buildZeroLlmGateVerdict,
  encodeEventSignalAtom,
  evaluateIngestedEventCandidate,
  evaluateProspectiveIntentions,
  evaluateZeroLlmWakeGate,
  mergeServerStudyState,
  normalizeAuditDecisionEntry,
  normalizeProactivityCalibration,
  normalizeProspectiveIntention,
  normalizeStudyTelemetrySnapshot,
  runTier1TriageWithCascade,
  summarizeTelemetryForAeroSketch,
} from "../../../web/lib/proactivity-core.mjs";
import {
  DEFAULT_CALENDAR_WATCH_TTL_SEC,
  DEFAULT_INGEST_POLL_INTERVAL_MS,
  WATCH_RENEWAL_BUFFER_MS,
  buildCalendarSyncRequest,
  buildCalendarWatchRequest,
  buildGmailHistoryListRequest,
  buildGmailProfileRequest,
  buildGmailWatchRequest,
  evaluateGmailAlertEvent,
  extractGmailAddedMessageIds,
  normalizeCalendarSyncDelta,
  normalizeIngestedEvent,
  normalizeWebhookSourceRecord,
} from "../../../web/lib/event-ingestion-core.mjs";
import {
  extractGraphUpdatesFromIngestedEvent,
  extractGraphUpdatesFromTrackerState,
} from "../../../web/lib/knowledge-graph-core.mjs";
import { logSwallowed } from './error-log.mjs';

export function createWorkerProactiveIngestion({ makeUid, collectGeminiKeys } = {}) {
  function getProactiveCalibration() {
    try {
      const raw = this.getMeta("proactiveCalibrationJson", "");
      return raw ? normalizeProactivityCalibration(JSON.parse(raw)) : { ...DEFAULT_PROACTIVITY_CALIBRATION };
    } catch {
      return { ...DEFAULT_PROACTIVITY_CALIBRATION };
    }
  }

  function saveProactiveCalibration(rawCal, nowIso = new Date().toISOString()) {
    const norm = normalizeProactivityCalibration(rawCal);
    this.setMeta("proactiveCalibrationJson", JSON.stringify(norm), nowIso);
    return norm;
  }

  function getProspectiveIntentions() {
    try {
      const raw = this.getMeta("proactiveIntentionsJson", "");
      if (!raw) return DEFAULT_PROSPECTIVE_INTENTIONS.map((i) => normalizeProspectiveIntention(i));
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.map((i) => normalizeProspectiveIntention(i)).slice(0, 30)
        : DEFAULT_PROSPECTIVE_INTENTIONS.map((i) => normalizeProspectiveIntention(i));
    } catch {
      return DEFAULT_PROSPECTIVE_INTENTIONS.map((i) => normalizeProspectiveIntention(i));
    }
  }

  function saveProspectiveIntentions(list = [], nowIso = new Date().toISOString()) {
    const norm = (Array.isArray(list) ? list : []).map((i) => normalizeProspectiveIntention(i)).slice(0, 30);
    this.setMeta("proactiveIntentionsJson", JSON.stringify(norm), nowIso);
    return norm;
  }

  function getProactiveAuditLog() {
    try {
      const parsed = JSON.parse(this.getMeta("proactiveAuditLogJson", "[]"));
      return Array.isArray(parsed) ? parsed.map((e) => normalizeAuditDecisionEntry(e)).slice(0, 40) : [];
    } catch (_err) { logSwallowed('proactive-ingestion:L95', _err); return []; }
  }

  function appendProactiveAudit(entry, nowIso = new Date().toISOString()) {
    const norm = normalizeAuditDecisionEntry(entry);
    const next = [norm, ...this.getProactiveAuditLog()].slice(0, 40);
    this.setMeta("proactiveAuditLogJson", JSON.stringify(next), nowIso);
    return { entry: norm, auditLog: next };
  }

  function getStudyTelemetrySnapshot() {
    try {
      const raw = this.getMeta("studyTelemetryJson", "");
      return raw ? normalizeStudyTelemetrySnapshot(JSON.parse(raw)) : normalizeStudyTelemetrySnapshot({});
    } catch {
      return normalizeStudyTelemetrySnapshot({});
    }
  }

  function saveStudyTelemetrySnapshot(rawTel = {}, nowMs = Date.now()) {
    const norm = normalizeStudyTelemetrySnapshot(rawTel, nowMs);
    this.setMeta("studyTelemetryJson", JSON.stringify(norm), new Date(nowMs).toISOString());
    try {
      const diff = this.kgStore.computeAndRecordSourceDiff({
        sourceKind: "tracker",
        sourceKey: "tracker:telemetry",
        stateObj: {
          dueCards: norm.dueCards,
          mistakes: (norm.mistakes || []).slice(0, 15),
          mocks: (norm.mocks || []).slice(0, 10),
          prelimsDays: norm.prelimsDays,
        },
        nowMs,
      });
      if (diff.changed) {
        const graphUp = extractGraphUpdatesFromTrackerState({
          mistakes: norm.mistakes,
          mocks: norm.mocks,
          topTopics: norm.topTopics,
          nowMs,
        });
        this.kgStore.upsertGraphUpdates({ ...graphUp, nowMs });
      }
      this.aeroSketch.record(
        summarizeTelemetryForAeroSketch({
          telemetry: norm,
          quotaSummary: this.getQuotaSummary(nowMs),
          tsMs: nowMs,
        }),
        { streamKey: "global", tsMs: nowMs }
      );
    } catch (_err) { logSwallowed('proactive-ingestion:L148', _err); }
    return norm;
  }

  function listRecentIngestedEvents({ limit = 30, maxAgeMs = 48 * 3_600_000 } = {}) {
    const cutoffMs = Date.now() - Math.max(60_000, Number(maxAgeMs) || 48 * 3_600_000);
    const capped = Math.max(1, Math.min(100, Number(limit) || 30));
    const rows = this.sql
      .exec("SELECT * FROM ingested_events WHERE ingested_at_ms >= ? ORDER BY ingested_at_ms DESC LIMIT ?", cutoffMs, capped)
      .toArray();
    return rows.map((r) => {
      let payloadMeta = {};
      try { payloadMeta = JSON.parse(r.payload_json || "{}"); } catch (_err) { logSwallowed('proactive-ingestion:L160', _err); }
      return {
        id: r.id,
        dedupHash: r.dedup_hash,
        sourceKind: r.source_kind,
        sourceId: r.source_id,
        slotId: r.slot_id,
        subject: r.subject,
        title: r.title,
        summary: r.summary,
        urgency: r.urgency,
        expectedUtility: Number(r.expected_utility ?? 0.72),
        payloadMeta,
        decision: r.decision,
        outboxId: r.outbox_id,
        routineJobId: r.routine_job_id,
        triageTier: r.triage_tier || "",
        triageModel: r.triage_model || "",
        triageVerdict: r.triage_verdict || "",
        triageReason: r.triage_reason || "",
        targetRole: r.target_role || "",
        diffStatus: r.diff_status || "",
        occurredAt: r.occurred_at,
        ingestedAtMs: Number(r.ingested_at_ms) || 0,
        processedAtMs: Number(r.processed_at_ms) || 0,
      };
    });
  }

  function getWakeGateStats() {
    const rows = this.sql
      .exec(
        `SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN triage_tier = ? THEN 1 ELSE 0 END) AS skipped_llm,
          SUM(CASE WHEN triage_tier = 'tier1_flash_lite' THEN 1 ELSE 0 END) AS woken_llm
         FROM ingested_events`,
        ZERO_LLM_WAKE_GATE_TIER
      )
      .toArray();
    const row = rows[0] || {};
    const totalProcessed = Number(row.total || 0);
    const llmSkipped = Number(row.skipped_llm || 0);
    const llmWoken = Number(row.woken_llm || 0);
    return {
      totalProcessed,
      llmSkipped,
      llmWoken,
      avoidanceRatePct: totalProcessed > 0 ? Math.round((llmSkipped / totalProcessed) * 100) : 0,
    };
  }

  function listWebhookSources() {
    return this.sql
      .exec("SELECT id, label, subject, topic_tags_json, default_priority, target_routine_id, auto_triage, enabled, last_event_at_ms, event_count, created_at, updated_at FROM webhook_sources ORDER BY created_at DESC")
      .toArray()
      .map((r) => {
        let topicTags = [];
        try { topicTags = JSON.parse(r.topic_tags_json || "[]"); } catch (_err) { logSwallowed('proactive-ingestion:L218', _err); }
        return normalizeWebhookSourceRecord({
          id: r.id,
          label: r.label,
          subject: r.subject,
          topicTags,
          defaultPriority: r.default_priority,
          targetRoutineId: r.target_routine_id,
          autoTriage: Boolean(r.auto_triage),
          enabled: Boolean(r.enabled),
          hasSecret: true,
          lastEventAtMs: Number(r.last_event_at_ms) || 0,
          eventCount: Number(r.event_count) || 0,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
        });
      });
  }

  function listIngestionCursors() {
    return this.sql
      .exec("SELECT source_key, provider, slot_id, cursor_value, watch_channel_id, watch_expires_at_ms, last_polled_at_ms, last_event_at_ms, last_error, status, updated_at FROM ingestion_cursors ORDER BY provider ASC, slot_id ASC")
      .toArray()
      .map((r) => ({
        sourceKey: r.source_key,
        provider: r.provider,
        slotId: r.slot_id,
        hasCursor: Boolean(r.cursor_value),
        watchActive: Boolean(r.watch_channel_id && Number(r.watch_expires_at_ms) > Date.now()),
        watchExpiresAtMs: Number(r.watch_expires_at_ms) || 0,
        lastPolledAtMs: Number(r.last_polled_at_ms) || 0,
        lastEventAtMs: Number(r.last_event_at_ms) || 0,
        lastError: r.last_error || "",
        status: r.status || "idle",
        updatedAt: r.updated_at || "",
      }));
  }

  function upsertIngestionCursor({
    sourceKey,
    provider,
    slotId = "",
    cursorValue = null,
    watchChannelId = null,
    watchResourceId = null,
    watchTokenHash = null,
    watchExpiresAtMs = null,
    lastPolledAtMs = null,
    lastEventAtMs = null,
    lastError = "",
    status = "active",
  }) {
    const prevRows = this.sql.exec("SELECT * FROM ingestion_cursors WHERE source_key = ?", sourceKey).toArray();
    const prev = prevRows[0] || null;
    const nowIso = new Date().toISOString();
    this.sql.exec(
      `INSERT INTO ingestion_cursors (
        source_key, provider, slot_id, cursor_value, watch_channel_id, watch_resource_id,
        watch_token_hash, watch_expires_at_ms, last_polled_at_ms, last_event_at_ms,
        last_error, status, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_key) DO UPDATE SET
        cursor_value=excluded.cursor_value,
        watch_channel_id=excluded.watch_channel_id,
        watch_resource_id=excluded.watch_resource_id,
        watch_token_hash=excluded.watch_token_hash,
        watch_expires_at_ms=excluded.watch_expires_at_ms,
        last_polled_at_ms=excluded.last_polled_at_ms,
        last_event_at_ms=excluded.last_event_at_ms,
        last_error=excluded.last_error,
        status=excluded.status,
        updated_at=excluded.updated_at`,
      sourceKey,
      provider,
      slotId,
      cursorValue !== null ? String(cursorValue) : String(prev?.cursor_value || ""),
      watchChannelId !== null ? String(watchChannelId) : String(prev?.watch_channel_id || ""),
      watchResourceId !== null ? String(watchResourceId) : String(prev?.watch_resource_id || ""),
      watchTokenHash !== null ? String(watchTokenHash) : String(prev?.watch_token_hash || ""),
      watchExpiresAtMs !== null ? Number(watchExpiresAtMs) : Number(prev?.watch_expires_at_ms || 0),
      lastPolledAtMs !== null ? Number(lastPolledAtMs) : Number(prev?.last_polled_at_ms || 0),
      lastEventAtMs !== null ? Number(lastEventAtMs) : Number(prev?.last_event_at_ms || 0),
      String(lastError || "").slice(0, 220),
      String(status || "active").slice(0, 32),
      nowIso
    );
  }

  async function buildWorkerStudyStateAsync({ overrideStudyState = null, nowMs = Date.now() } = {}) {
    const telemetry = this.getStudyTelemetrySnapshot();
    let trackerRadar = { topTopics: [], mistakes: [] };
    try {
      const rOut = await this.executeWorkerKbTool("get_weak_radar_and_clusters", {}, {});
      trackerRadar = {
        topTopics: rOut?.toolResult?.recurringWeakTopics || [],
        mistakes: rOut?.toolResult?.recentMistakes || [],
      };
    } catch (_err) { logSwallowed('proactive-ingestion:L315', _err); }
    let scheduleDigest = null;
    try {
      const raw = this.getMeta("scheduleDigestJson", "");
      if (raw) scheduleDigest = JSON.parse(raw);
    } catch (_err) { logSwallowed('proactive-ingestion:L320', _err); }
    const ingestedEvents = this.listRecentIngestedEvents({ limit: 40, maxAgeMs: 48 * 3_600_000 });
    const baseState = mergeServerStudyState({
      telemetry,
      trackerRadar,
      scheduleDigest,
      ingestedEvents,
      nowMs,
    });
    if (overrideStudyState && typeof overrideStudyState === "object" && Object.keys(overrideStudyState).length > 0) {
      const mergedOverride = mergeServerStudyState({
        telemetry: overrideStudyState,
        trackerRadar,
        scheduleDigest,
        ingestedEvents,
        nowMs,
      });
      return { ...baseState, ...mergedOverride, ingestedEvents };
    }
    return baseState;
  }

  async function deliverProactiveDecisionOutcome({
    decision = "ABSTAIN",
    title = "Proactive Cue",
    summary = "",
    contentPreview = "",
    kind = "followup",
    priority = "normal",
    targetRoutineId = "",
    autoTriage = false,
    threadId = "",
  } = {}) {
    let outboxItem = null;
    let routineRun = null;

    if (decision === "INTERVENE_NOW" || decision === "QUEUE_OUTBOX_SILENT") {
      outboxItem = this.addOutboxItem({
        kind,
        title: String(title || "Proactive Cue").slice(0, 140),
        summary: String(summary || "Background event detected.").slice(0, 260),
        threadId: String(threadId || "").slice(0, 80),
        contentPreview: String(contentPreview || summary || "").slice(0, 420),
        status: "unread",
        priority: decision === "INTERVENE_NOW" && (priority === "urgent" || priority === "high") ? priority : "normal",
      });
    }

    if (decision === "INTERVENE_NOW") {
      this.addNotification({
        kind: "proactive_event",
        threadId: String(threadId || "").slice(0, 80),
        title: String(title || "Proactive Alert").slice(0, 140),
        body: String(summary || "Background study signal requires attention.").slice(0, 200),
        url: "/?mode=tasks",
      });
    }

    if (
      autoTriage &&
      targetRoutineId &&
      (decision === "INTERVENE_NOW" || decision === "QUEUE_OUTBOX_SILENT")
    ) {
      try {
        routineRun = await this.triggerRoutineById(targetRoutineId, "event_ingest");
      } catch (_err) { logSwallowed('proactive-ingestion:L385', _err); }
    }

    return { outboxItem, routineRun };
  }

  async function ingestCanonicalEventAsync(rawEvent = {}, { targetRoutineId = "", autoTriage = false, focusState = "" } = {}) {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const norm = normalizeIngestedEvent(rawEvent, { nowMs });

    const existing = this.sql
      .exec("SELECT id, decision FROM ingested_events WHERE dedup_hash = ?", norm.dedupHash)
      .toArray();
    if (existing.length) {
      return { ok: true, duplicate: true, event: norm, decision: existing[0].decision };
    }

    const calibration = this.getProactiveCalibration();
    const intentions = this.getProspectiveIntentions();
    const recentDecisions = this.getProactiveAuditLog();
    const telemetry = this.getStudyTelemetrySnapshot();
    const effectiveFocus = calibration.dndEnabled ? "dnd" : String(focusState || telemetry.focusStateHint || "idle");

    const sourceDiff = this.kgStore.computeAndRecordSourceDiff({
      sourceKind: norm.sourceKind,
      sourceKey: `ingest:${norm.sourceKind}:${norm.sourceId || norm.slotId || norm.dedupHash}`,
      stateObj: {
        title: norm.title,
        summary: norm.summary,
        urgency: norm.urgency,
        subject: norm.subject,
        dedupHash: norm.dedupHash,
      },
      nowMs,
    });
    const diffStatus = sourceDiff.isNew ? "new" : (sourceDiff.changed ? "changed" : "unchanged");

    this.sql.exec(
      `INSERT INTO ingested_events (
        id, dedup_hash, source_kind, source_id, slot_id, subject, title, summary,
        urgency, expected_utility, payload_json, decision, outbox_id, routine_job_id,
        triage_tier, triage_model, triage_verdict, triage_reason, target_role, diff_status,
        occurred_at, ingested_at_ms, processed_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', '', '', '', '', '', '', ?, ?, ?, 0)`,
      norm.id,
      norm.dedupHash,
      norm.sourceKind,
      norm.sourceId,
      norm.slotId,
      norm.subject,
      norm.title,
      norm.summary,
      norm.urgency,
      norm.expectedUtility,
      JSON.stringify(norm.payloadMeta || {}),
      diffStatus,
      norm.occurredAt,
      norm.ingestedAtMs
    );
    this.sql.exec(
      "DELETE FROM ingested_events WHERE id NOT IN (SELECT id FROM ingested_events ORDER BY ingested_at_ms DESC LIMIT 1500)"
    );

    let evRoutines = [];
    try {
      evRoutines = this.sql.exec("SELECT id, event_source_json FROM routines WHERE enabled = 1 AND schedule_kind = 'event'").toArray();
    } catch (_err) { logSwallowed('proactive-ingestion:L452', _err); }

    let kgAnchors = null;
    try {
      kgAnchors = this.kgStore.queryRelevantGraphContext({
        query: `${norm.subject || ""} ${norm.title || ""} ${(norm.topicTags || []).join(" ")}`.trim(),
        topicScope: norm.subject || "",
        limitEntities: 10,
        limitEpisodes: 4,
      });
    } catch (_err) { logSwallowed('proactive-ingestion:L462', _err); }

    const signalAtom = encodeEventSignalAtom(norm, { nowMs });
    const wakeGate = evaluateZeroLlmWakeGate({
      event: norm,
      signalAtom,
      diffStatus,
      intentions,
      eventRoutines: evRoutines,
      telemetry,
      kgAnchors,
      recentDecisions,
      calibration,
      targetRoutineId,
      autoTriage,
      nowMs,
    });

    let tier1Verdict = null;
    if (wakeGate.wakeLlm) {
      try {
        const fetcher = typeof this.env.__FETCH_GEMINI === "function" ? this.env.__FETCH_GEMINI : fetch;
        const keys = collectGeminiKeys(this.env);
        tier1Verdict = await runTier1TriageWithCascade({
          event: norm,
          intentions,
          keys,
          cooldownTracker: this.triageCooldownTracker,
          fetchImpl: fetcher,
          nowMs,
        });
      } catch {
        tier1Verdict = null;
      }
    } else {
      tier1Verdict = buildZeroLlmGateVerdict(wakeGate, norm);
    }

    const evalRes = evaluateIngestedEventCandidate({
      event: norm,
      intentions,
      focusState: effectiveFocus,
      calibration,
      recentDecisions,
      tier1Verdict,
      nowMs,
    });

    const resolvedRoutineId = String(targetRoutineId || evalRes.matchingIntention?.targetRoutineId || "").trim();
    const shouldAutoTriage = Boolean(autoTriage || evalRes.matchingIntention?.targetRoutineId || tier1Verdict?.verdict === "ESCALATE");
    const resolvedTargetRole = resolveRoutineTargetRole(tier1Verdict?.suggestedRole || "coordinator", { defaultRole: "coordinator" });

    const delivered = await this.deliverProactiveDecisionOutcome({
      decision: evalRes.posdp.decision,
      title: `${norm.sourceKind === "gmail_alert" ? "Gmail" : norm.sourceKind === "calendar_change" ? "Calendar" : "Webhook"}: ${norm.title}`,
      summary: norm.summary || evalRes.posdp.rationale,
      contentPreview: evalRes.matchingIntention?.actionPrompt || norm.summary || norm.title,
      kind: "followup",
      priority: norm.urgency,
      targetRoutineId: resolvedRoutineId,
      autoTriage: Boolean(autoTriage || evalRes.matchingIntention?.targetRoutineId),
    });

    try {
      if (evalRes.posdp.decision !== "ABSTAIN") {
        const srcKind = String(norm.sourceKind || "").toLowerCase();
        for (const er of evRoutines) {
          if (resolvedRoutineId && er.id === resolvedRoutineId && shouldAutoTriage) continue;
          let parsedEvSrc = {};
          try { parsedEvSrc = JSON.parse(er.event_source_json || "{}"); } catch (_err) { logSwallowed('proactive-ingestion:L531', _err); }
          const src = normalizeRoutineEventSource(parsedEvSrc);
          const providerOk =
            src.provider === "all" ||
            (src.provider === "gmail" && srcKind === "gmail_alert") ||
            (src.provider === "calendar" && srcKind === "calendar_change") ||
            (src.provider === "webhook" && (srcKind === "webhook" || srcKind === "webhook_event"));
          if (!providerOk) continue;
          if (src.slot && String(norm.slotId || "").toLowerCase() !== src.slot) continue;
          if (src.sourceId && String(norm.sourceId || "") !== src.sourceId) continue;
          if (src.query) {
            const hay = `${norm.title || ""} ${norm.summary || ""} ${norm.subject || ""}`.toLowerCase();
            if (!hay.includes(src.query.toLowerCase())) continue;
          }
          const runOut = await this.triggerRoutineById(er.id, "event_trigger").catch(() => null);
          if (!delivered.routineRun && runOut) delivered.routineRun = runOut;
        }
      }
    } catch (_err) { logSwallowed('proactive-ingestion:L549', _err); }

    if (!tier1Verdict?.skipKgProjection) {
      try {
        const kgUp = extractGraphUpdatesFromIngestedEvent({
          event: norm,
          tier1Entities: tier1Verdict?.entities || [],
          nowMs,
        });
        const kgRes = this.kgStore.upsertGraphUpdates({ ...kgUp, nowMs });
        if (kgRes.quarantinedAdded > 0) {
          this.addNotification({
            kind: "memory_quarantine",
            title: `Knowledge Graph Quarantine · ${kgRes.quarantinedAdded} episode`,
            body: `External ${norm.sourceKind} episode quarantined pending review before permanent memory projection.`,
          });
        }
      } catch (_err) { logSwallowed('proactive-ingestion:L566', _err); }
    }

    this.sql.exec(
      `UPDATE ingested_events SET
        decision = ?, outbox_id = ?, routine_job_id = ?,
        triage_tier = ?, triage_model = ?, triage_verdict = ?, triage_reason = ?, target_role = ?,
        processed_at_ms = ?
       WHERE id = ?`,
      evalRes.posdp.decision,
      String(delivered.outboxItem?.id || ""),
      String(delivered.routineRun?.jobId || ""),
      String(tier1Verdict?.triageTier || ""),
      String(tier1Verdict?.triageModel || ""),
      String(tier1Verdict?.verdict || ""),
      String(tier1Verdict?.reason || "").slice(0, 220),
      String(delivered.routineRun?.targetRole || resolvedTargetRole),
      nowMs,
      norm.id
    );

    this.appendProactiveAudit(
      {
        candidateId: evalRes.candidate.id,
        title: norm.title,
        source: norm.sourceKind,
        focusState: effectiveFocus,
        decision: evalRes.posdp.decision,
        netValue: evalRes.posdp.netValue,
        expectedUtility: evalRes.posdp.expectedUtility,
        interruptionCost: evalRes.posdp.interruptionCost,
        optionValueOfWaiting: evalRes.posdp.optionValueOfWaiting,
        staleReason: evalRes.posdp.staleReason,
        rationale: evalRes.posdp.rationale,
        contentHash: evalRes.candidate.contentHash,
        triageTier: tier1Verdict?.triageTier || "",
        triageModel: tier1Verdict?.triageModel || "",
        triageVerdict: tier1Verdict?.verdict || "",
        targetRole: delivered.routineRun?.targetRole || resolvedTargetRole,
        diffStatus,
        gateReason: wakeGate.gateReason,
        wakeDecision: wakeGate.gateDecision,
        createdAt: nowIso,
        createdAtMs: nowMs,
      },
      nowIso
    );

    this.bumpRevision(nowIso);
    this.broadcast({ type: "proactive_updated" });
    this.broadcast({
      type: "ingestion_updated",
      eventId: norm.id,
      sourceKind: norm.sourceKind,
      decision: evalRes.posdp.decision,
    });
    if (
      norm.sourceKind === "webhook" ||
      norm.sourceKind === "webhook_event" ||
      norm.sourceKind === "gmail_alert" ||
      norm.sourceKind === "calendar_change" ||
      diffStatus !== "unchanged"
    ) {
      this.sleepCompute.recordWebhookBurstEvent();
      await this.runWorkerSleepComputePassAsync({
        triggerKind: "webhook_burst",
        topicScope: norm.subject || "",
        nowMs,
      }).catch(() => {});
    }

    return {
      ok: true,
      duplicate: false,
      event: norm,
      decision: evalRes.posdp.decision,
      tier1Verdict,
      wakeGate: {
        wakeLlm: wakeGate.wakeLlm,
        gateDecision: wakeGate.gateDecision,
        gateReason: wakeGate.gateReason,
        signalAtom: wakeGate.signalAtom,
        matchedAnchors: wakeGate.matchedAnchors,
      },
      diffStatus,
      posdp: evalRes.posdp,
      outboxItem: delivered.outboxItem,
      routineRun: delivered.routineRun,
    };
  }

  async function evaluateWorkerProactiveCuesAsync({ overrideStudyState = null, focusState = "", recordDecision = true } = {}) {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const calibration = this.getProactiveCalibration();
    const intentions = this.getProspectiveIntentions();
    const recentDecisions = this.getProactiveAuditLog();
    const studyState = await this.buildWorkerStudyStateAsync({ overrideStudyState, nowMs });
    const effectiveFocus = calibration.dndEnabled ? "dnd" : String(focusState || studyState.focusStateHint || "idle");

    const evaluation = evaluateProspectiveIntentions({
      intentions,
      studyState,
      focusState: effectiveFocus,
      calibration,
      recentDecisions,
      nowMs,
    });

    let auditLog = recentDecisions;
    const lead = evaluation.results[0] || null;
    if (lead && recordDecision) {
      const recorded = this.appendProactiveAudit(
        {
          candidateId: lead.intention.id,
          title: lead.intention.title,
          source: lead.intention.triggerType,
          focusState: effectiveFocus,
          decision: lead.posdp.decision,
          netValue: lead.posdp.netValue,
          expectedUtility: lead.posdp.expectedUtility,
          interruptionCost: lead.posdp.interruptionCost,
          optionValueOfWaiting: lead.posdp.optionValueOfWaiting,
          staleReason: lead.posdp.staleReason,
          rationale: lead.posdp.rationale,
          contentHash: lead.candidate.contentHash,
          createdAt: nowIso,
          createdAtMs: nowMs,
        },
        nowIso
      );
      auditLog = recorded.auditLog;
      await this.deliverProactiveDecisionOutcome({
        decision: lead.posdp.decision,
        title: `Proactive Cue: ${lead.intention.title}`,
        summary: lead.cueMatch.evidenceSummary,
        contentPreview: lead.intention.actionPrompt,
        kind: "followup",
        priority: lead.posdp.decision === "INTERVENE_NOW" ? "high" : "normal",
        targetRoutineId: lead.intention.targetRoutineId || "",
        autoTriage: Boolean(lead.intention.targetRoutineId),
      });
      this.broadcast({ type: "proactive_updated" });
    }

    return { evaluation, calibration, auditLog, studyState };
  }

  async function pollGmailSlotAsync(slotId, token, pack, { force = false } = {}) {
    const nowMs = Date.now();
    const sourceKey = `gmail:${slotId}`;
    const existingRows = this.sql.exec("SELECT * FROM ingestion_cursors WHERE source_key = ?", sourceKey).toArray();
    const existing = existingRows[0] || null;
    const intervalMs = Math.max(5_000, Number(this.env?.INGEST_POLL_INTERVAL_MS) || DEFAULT_INGEST_POLL_INTERVAL_MS);
    if (!force && existing?.last_polled_at_ms && nowMs - Number(existing.last_polled_at_ms) < intervalMs) {
      return { ok: true, slotId, provider: "gmail", skipped: "throttle", ingestedCount: 0 };
    }

    const fetchFn = typeof this.env.__FETCH_GOOGLE === "function" ? this.env.__FETCH_GOOGLE : fetch;
    let cursor = String(existing?.cursor_value || "").trim();
    let ingestedCount = 0;

    try {
      if (!cursor) {
        const prof = await googleFetchJsonOrText({
          ...buildGmailProfileRequest(),
          token,
          fetchFn,
        });
        cursor = String(prof?.historyId || "").trim();
        this.upsertIngestionCursor({
          sourceKey,
          provider: "gmail",
          slotId,
          cursorValue: cursor,
          lastPolledAtMs: nowMs,
          status: "active",
        });
      } else {
        let historyJson;
        try {
          historyJson = await googleFetchJsonOrText({
            ...buildGmailHistoryListRequest({ startHistoryId: cursor }),
            token,
            fetchFn,
          });
        } catch (err) {
          if (err?.httpStatus === 404 || err?.httpStatus === 410) {
            const prof = await googleFetchJsonOrText({
              ...buildGmailProfileRequest(),
              token,
              fetchFn,
            });
            cursor = String(prof?.historyId || "").trim();
            this.upsertIngestionCursor({
              sourceKey,
              provider: "gmail",
              slotId,
              cursorValue: cursor,
              lastPolledAtMs: nowMs,
              status: "reseeded",
            });
            return { ok: true, slotId, provider: "gmail", reseeded: true, ingestedCount: 0 };
          }
          throw err;
        }

        const extracted = extractGmailAddedMessageIds(historyJson);
        const nextHistoryId = extracted.historyId || cursor;
        for (const msgId of extracted.messageIds.slice(0, 10)) {
          try {
            const rawMsg = await googleFetchJsonOrText({
              ...buildGmailMessageRequest(msgId),
              token,
              fetchFn,
            });
            const labels = Array.isArray(rawMsg?.labelIds) ? rawMsg.labelIds : [];
            if (labels.includes("SENT") && !labels.includes("INBOX")) continue;
            const normMsg = normalizeGmailMessageSummary(rawMsg, slotId, {
              slotDefs: pack.workspaceSlots,
              alertKeywords: Array.isArray(pack.gmailAlertKeywords) ? pack.gmailAlertKeywords : null,
            });
            const evt = evaluateGmailAlertEvent(normMsg, { slot: slotId, pack });
            const ing = await this.ingestCanonicalEventAsync(evt);
            if (!ing.duplicate) ingestedCount += 1;
          } catch (_err) { logSwallowed('proactive-ingestion:L791', _err); }
        }
        this.upsertIngestionCursor({
          sourceKey,
          provider: "gmail",
          slotId,
          cursorValue: nextHistoryId,
          lastPolledAtMs: nowMs,
          lastEventAtMs: ingestedCount > 0 ? nowMs : null,
          status: "active",
        });
      }

      const gmailPubSubTopic = String(this.env?.GMAIL_PUBSUB_TOPIC || "").trim();
      if (
        gmailPubSubTopic &&
        (!existing?.watch_expires_at_ms || nowMs > Number(existing.watch_expires_at_ms) - WATCH_RENEWAL_BUFFER_MS)
      ) {
        try {
          const watchRes = await googleFetchJsonOrText({
            ...buildGmailWatchRequest({ topicName: gmailPubSubTopic }),
            token,
            fetchFn,
          });
          this.upsertIngestionCursor({
            sourceKey,
            provider: "gmail",
            slotId,
            watchChannelId: "pubsub",
            watchExpiresAtMs: Number(watchRes?.expiration) || nowMs + 6 * 86_400_000,
          });
        } catch (_err) { logSwallowed('proactive-ingestion:L822', _err); }
      }

      return { ok: true, slotId, provider: "gmail", ingestedCount };
    } catch (err) {
      if (isWorkspaceAuthFailure(err?.httpStatus || err?.status, err?.message)) {
        await this.markVaultedSlotExpiredAsync({ packId: pack.id, slot: slotId, reason: err?.message, nowMs });
      }
      this.upsertIngestionCursor({
        sourceKey,
        provider: "gmail",
        slotId,
        lastPolledAtMs: nowMs,
        lastError: err?.message || "Gmail ingestion poll failed",
        status: isWorkspaceAuthFailure(err?.httpStatus || err?.status, err?.message) ? "auth_expired" : "error",
      });
      return { ok: false, slotId, provider: "gmail", error: err?.message || "Gmail poll failed", ingestedCount: 0 };
    }
  }

  async function pollCalendarSlotAsync(slotId, token, pack, { force = false } = {}) {
    const nowMs = Date.now();
    const sourceKey = `calendar:${slotId}`;
    const existingRows = this.sql.exec("SELECT * FROM ingestion_cursors WHERE source_key = ?", sourceKey).toArray();
    const existing = existingRows[0] || null;
    const intervalMs = Math.max(5_000, Number(this.env?.INGEST_POLL_INTERVAL_MS) || DEFAULT_INGEST_POLL_INTERVAL_MS);
    if (!force && existing?.last_polled_at_ms && nowMs - Number(existing.last_polled_at_ms) < intervalMs) {
      return { ok: true, slotId, provider: "calendar", skipped: "throttle", ingestedCount: 0 };
    }

    const fetchFn = typeof this.env.__FETCH_GOOGLE === "function" ? this.env.__FETCH_GOOGLE : fetch;
    let syncToken = String(existing?.cursor_value || "").trim();
    let ingestedCount = 0;

    try {
      const isBootstrap = !syncToken;
      let pageToken = "";
      let nextSyncToken = syncToken;
      const collectedEvents = [];

      for (let page = 0; page < 3; page += 1) {
        let calJson;
        try {
          calJson = await googleFetchJsonOrText({
            ...buildCalendarSyncRequest({ syncToken: isBootstrap ? "" : syncToken, pageToken }),
            token,
            fetchFn,
          });
        } catch (err) {
          if (!isBootstrap && (err?.httpStatus === 410 || err?.httpStatus === 404)) {
            syncToken = "";
            const freshJson = await googleFetchJsonOrText({
              ...buildCalendarSyncRequest({ syncToken: "" }),
              token,
              fetchFn,
            });
            const reseed = normalizeCalendarSyncDelta(freshJson, {
              slot: slotId,
              slotDefs: pack.workspaceSlots,
              nowMs,
              emitEvents: false,
            });
            this.upsertIngestionCursor({
              sourceKey,
              provider: "calendar",
              slotId,
              cursorValue: reseed.nextSyncToken,
              lastPolledAtMs: nowMs,
              status: "reseeded",
            });
            return { ok: true, slotId, provider: "calendar", reseeded: true, ingestedCount: 0 };
          }
          throw err;
        }

        const delta = normalizeCalendarSyncDelta(calJson, {
          slot: slotId,
          slotDefs: pack.workspaceSlots,
          nowMs,
          emitEvents: !isBootstrap,
        });
        collectedEvents.push(...delta.events);
        if (delta.nextSyncToken) nextSyncToken = delta.nextSyncToken;
        pageToken = delta.nextPageToken;
        if (!pageToken) break;
      }

      for (const evt of collectedEvents.slice(0, 12)) {
        const ing = await this.ingestCanonicalEventAsync(evt);
        if (!ing.duplicate) ingestedCount += 1;
      }

      this.upsertIngestionCursor({
        sourceKey,
        provider: "calendar",
        slotId,
        cursorValue: nextSyncToken,
        lastPolledAtMs: nowMs,
        lastEventAtMs: ingestedCount > 0 ? nowMs : null,
        status: "active",
      });

      const cleanBase = String(this.lastPublicOrigin || this.getMeta("lastPublicOrigin", "") || "").trim().replace(/\/+$/, "");
      if (
        /^https:\/\//i.test(cleanBase) &&
        (!existing?.watch_expires_at_ms || nowMs > Number(existing.watch_expires_at_ms) - WATCH_RENEWAL_BUFFER_MS)
      ) {
        try {
          const channelId = `cal-${slotId}-${randomTokenBase64Url(8)}`;
          const channelToken = randomTokenBase64Url(20);
          const watchRes = await googleFetchJsonOrText({
            ...buildCalendarWatchRequest({
              channelId,
              address: `${cleanBase}/api/edge/ingest/push/calendar`,
              token: channelToken,
              ttlSec: DEFAULT_CALENDAR_WATCH_TTL_SEC,
            }),
            token,
            fetchFn,
          });
          this.upsertIngestionCursor({
            sourceKey,
            provider: "calendar",
            slotId,
            watchChannelId: String(watchRes?.id || channelId),
            watchResourceId: String(watchRes?.resourceId || ""),
            watchTokenHash: await this.sha256Hex(channelToken),
            watchExpiresAtMs: Number(watchRes?.expiration) || nowMs + DEFAULT_CALENDAR_WATCH_TTL_SEC * 1000,
          });
        } catch (_err) { logSwallowed('proactive-ingestion:L951', _err); }
      }

      return { ok: true, slotId, provider: "calendar", ingestedCount };
    } catch (err) {
      if (isWorkspaceAuthFailure(err?.httpStatus || err?.status, err?.message)) {
        await this.markVaultedSlotExpiredAsync({ packId: pack.id, slot: slotId, reason: err?.message, nowMs });
      }
      this.upsertIngestionCursor({
        sourceKey,
        provider: "calendar",
        slotId,
        lastPolledAtMs: nowMs,
        lastError: err?.message || "Calendar ingestion poll failed",
        status: isWorkspaceAuthFailure(err?.httpStatus || err?.status, err?.message) ? "auth_expired" : "error",
      });
      return { ok: false, slotId, provider: "calendar", error: err?.message || "Calendar poll failed", ingestedCount: 0 };
    }
  }

  async function runWorkerEventIngestionPassAsync({ force = false, targetSlot = "", providers = null, evaluateCues = false } = {}) {
    if (this.eventIngestionInFlight && !force) return this.eventIngestionInFlight;
    const job = (async () => {
      const nowMs = Date.now();
      const pack = this.getActiveDomainPack("");
      const tokensMap = await this.resolveVaultedTokensAsync({
        packId: pack.id,
        slotDefs: pack.workspaceSlots,
        nowMs,
      });
      const providerSet = Array.isArray(providers) && providers.length ? new Set(providers) : null;
      const syncResults = [];
      let ingestedCount = 0;

      for (const [slotId, token] of Object.entries(tokensMap)) {
        if (targetSlot && slotId !== targetSlot) continue;
        if (!providerSet || providerSet.has("gmail")) {
          const gRes = await this.pollGmailSlotAsync(slotId, token, pack, { force });
          syncResults.push(gRes);
          ingestedCount += Number(gRes.ingestedCount || 0);
        }
        if (!providerSet || providerSet.has("calendar")) {
          const cRes = await this.pollCalendarSlotAsync(slotId, token, pack, { force });
          syncResults.push(cRes);
          ingestedCount += Number(cRes.ingestedCount || 0);
        }
      }

      let evaluation = null;
      if (evaluateCues || nowMs - this.lastPeriodicCueEvalMs >= 5 * 60_000) {
        this.lastPeriodicCueEvalMs = nowMs;
        const evOut = await this.evaluateWorkerProactiveCuesAsync({ recordDecision: true }).catch(() => null);
        evaluation = evOut?.evaluation || null;
      }

      if (ingestedCount > 0) {
        this.broadcast({ type: "ingestion_updated", ingestedCount });
      }
      return { ok: true, syncResults, ingestedCount, evaluation };
    })().finally(() => {
      this.eventIngestionInFlight = null;
    });
    if (!force) this.eventIngestionInFlight = job;
    return job;
  }

  async function triggerRoutineById(routineId, triggerSource = "manual", { overrideQuota = false } = {}) {
    const rows = this.sql.exec("SELECT * FROM routines WHERE id = ?", routineId).toArray();
    if (!rows.length) return null;
    const r = rows[0];
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const nextRunMs = computeNextRoutineRunMs(r, nowMs);
    const overlap = shouldSkipOverlappingRoutineRun({
      routine: r,
      recentRuns: this.listRoutineRuns(r.id, 6),
      triggerSource,
      nowMs,
    });
    if (overlap.skip) {
      const deferredMs = Math.max(overlap.nextRetryMs, nowMs + 60_000);
      this.sql.exec("UPDATE routines SET next_run_ms = ?, updated_at = ? WHERE id = ?", deferredMs, nowIso, r.id);
      return { skipped: true, reason: overlap.reason, activeRunId: overlap.activeRunId, routineId: r.id, nextRunMs: deferredMs, triggerSource };
    }
    let parsedAllowed = [];
    try { parsedAllowed = JSON.parse(r.allowed_connectors_json || "[]"); } catch (_err) { logSwallowed('proactive-ingestion:L1036', _err); }
    const allowedConnectors = normalizeAllowedConnectors(parsedAllowed);
    const role = resolveRoutineTargetRole(r.target_role, { defaultRole: "worker" });

    const quota = this.getQuotaSummary(nowMs);
    if (!quota.allowAutonomous && !overrideQuota) {
      this.sql.exec(
        "UPDATE routines SET next_run_ms = ?, last_status = 'quota_paused', updated_at = ? WHERE id = ?",
        nextRunMs,
        nowIso,
        r.id
      );
      this.addNotification({
        kind: "quota_warning",
        threadId: `routine-${r.id}`,
        title: `Quota Paused · ${r.title}`,
        body: `Paused autonomous routine (${quota.used5hTotal}/${quota.max5hTotal} in 5h, ${quota.used5hAutonomous}/${quota.max5hAutonomous} autonomous).`,
      });
      return { quotaExceeded: true, routineId: r.id, nextRunMs, triggerSource, quota };
    }

    const jobId = makeUid("job");
    const routineRunId = makeUid("rrun");
    const threadId = `routine-${r.id}`;

    const activePack = this.getActiveDomainPack("");
    await this.refreshScheduleDigestFromVaultAsync({ packId: activePack.id }).catch(() => null);
    const workspaceTokens = await this.resolveMergedWorkspaceTokens(null, activePack);

    let enrichedPrompt = String(r.goal_prompt || "");
    try {
      const digestRaw = this.getMeta("scheduleDigestJson", "");
      if (digestRaw) {
        const sd = JSON.parse(digestRaw);
        const evLines = (sd?.upcomingEvents || []).slice(0, 6).map((e) => `- [${e.slot}] ${e.summary} (${e.start || ""})`);
        const tkLines = (sd?.dueTasks || []).slice(0, 6).map((t) => `- [${t.slot}] ${t.title}`);
        const alLines = (sd?.examAlerts || []).slice(0, 5).map((a) => `- [${a.slot}] ${a.subject}`);
        if (evLines.length || tkLines.length || alLines.length) {
          enrichedPrompt += `\n\n### Synced Google Workspace Schedule Digest (${sd.updatedAt || "recent"})\n` +
            (evLines.length ? `Calendar:\n${evLines.join("\n")}\n` : "") +
            (tkLines.length ? `Due Tasks:\n${tkLines.join("\n")}\n` : "") +
            (alLines.length ? `Exam Alerts:\n${alLines.length ? alLines.join("\n") : ""}\n` : "");
        }
      }
    } catch (_err) { logSwallowed('proactive-ingestion:L1080', _err); }
    try {
      const kgCtx = this.kgStore.queryRelevantGraphContext({
        query: r.goal_prompt || r.title,
        topicScope: r.topic_scope || "",
        limitEntities: 8,
        limitEpisodes: 6,
      });
      if (kgCtx?.contextText) {
        enrichedPrompt += `\n\n### Unified Cross-Session Knowledge Graph\n${kgCtx.contextText}`;
      }
    } catch (_err) { logSwallowed('proactive-ingestion:L1091', _err); }
    try {
      const prewarmSel = this.selectPrewarmedEvidence({
        queryText: `${r.title || ""} ${r.goal_prompt || ""}`,
        topicScope: r.topic_scope || "",
        maxItems: 4,
        nowMs,
      });
      if (prewarmSel?.summaryText) {
        enrichedPrompt += `\n\n### Pre-Warmed & Verified Evidence (ProAct)\n${prewarmSel.summaryText}`;
        this.recordPrewarmCacheHit(prewarmSel.matchedKeys || [], `routine:${r.id}`, nowMs);
      } else {
        this.recordPrewarmCacheHit([], `routine:${r.id}`, nowMs);
      }
    } catch (_err) { logSwallowed('proactive-ingestion:L1105', _err); }

    this.createRoutineRunEntry({
      runId: routineRunId,
      routineId: r.id,
      threadId,
      targetRole: role,
      jobId,
      triggerSource,
      status: "running",
      startedAtMs: nowMs,
      summary: `Running ${r.title} (${role})...`,
    }, nowMs);

    const priorRunsCount = this.listRoutineRuns(r.id, 100).length;
    const threadObj = {
      id: threadId,
      title: `Routine · ${r.title}`,
      role,
      routineId: r.id,
      latestRunId: routineRunId,
      runCount: priorRunsCount,
      status: "running",
      pinned: true,
      parentId: "thread-coordinator",
      topicScope: r.topic_scope || "",
      bgJobId: jobId,
      bgJobStatus: "running",
      unread: true,
      updatedAt: nowIso.slice(0, 10),
      activeRootId: "",
      nodes: [
        { id: makeUid("u"), parentId: null, role: "user", text: r.goal_prompt, activeChildId: "" },
      ],
      sideMessages: [],
    };
    this.sql.exec(
      "INSERT INTO threads (id, role, status, pinned, sort_order, updated_at, data_json) VALUES (?, ?, 'running', 1, 0, ?, ?) ON CONFLICT(id) DO UPDATE SET role=excluded.role, status='running', updated_at=excluded.updated_at, data_json=excluded.data_json",
      threadId,
      role,
      nowIso,
      JSON.stringify(threadObj)
    );

    let enqueued;
    try {
      enqueued = await this.enqueueOrStartWorkerJob({
        jobId,
        threadId,
        kind: "chat",
        routineId: r.id,
        triggerSource,
        domainPackId: activePack.id,
        workspaceTokens,
        body: {
          kind: "chat",
          threadId,
          threadRole: role,
          topicScope: r.topic_scope || "",
          primaryModel: DEFAULT_PRIMARY_TEXT_MODEL,
          thinkingLevel: "HIGH",
          enableTools: true,
          routineId: r.id,
          routineRunId,
          isAutonomous: true,
          allowedConnectors,
          notifyMode: r.notify_mode || "always",
          domainPackId: activePack.id,
          messages: [{ role: "user", text: enrichedPrompt }],
        },
      });
    } catch (err) {
      const failMs = Date.now();
      const failIso = new Date(failMs).toISOString();
      const errMsg = String(err?.message || "Routine enqueue failed").slice(0, 400);
      this.settleRoutineRunEntry(routineRunId, {
        status: "failed",
        finishedAtMs: failMs,
        summary: errMsg.slice(0, 200),
        deliveryStatus: "failed",
        error: errMsg,
      }, failMs);
      const failurePlan = computeRoutineFailureSchedule({
        runs: this.listRoutineRuns(r.id, 12),
        normalNextRunMs: nextRunMs,
        nowMs: failMs,
      });
      this.sql.exec(
        "UPDATE routines SET last_run_at = ?, next_run_ms = ?, last_status = ?, updated_at = ? WHERE id = ?",
        nowIso,
        failurePlan.nextRunMs,
        failurePlan.lastStatus,
        failIso,
        r.id
      );
      this.addNotification({
        kind: "worker_error",
        threadId,
        title: failurePlan.paused ? `Routine Paused After Failures · ${r.title}` : `Routine Failed · ${r.title}`,
        body: `${errMsg.slice(0, 120)} (retry in ${Math.round(failurePlan.backoffMs / 60_000)}m)`,
      });
      return {
        ok: false,
        error: errMsg,
        runId: routineRunId,
        routineId: r.id,
        nextRunMs: failurePlan.nextRunMs,
        lastStatus: failurePlan.lastStatus,
        consecutiveFailures: failurePlan.consecutiveFailures,
        triggerSource,
      };
    }
    this.sql.exec(
      "UPDATE routines SET last_run_at = ?, next_run_ms = ?, last_job_id = ?, last_status = ?, updated_at = ? WHERE id = ?",
      nowIso,
      nextRunMs,
      enqueued.jobId,
      enqueued.queued ? "queued" : "running",
      nowIso,
      r.id
    );
    return { jobId: enqueued.jobId, runId: routineRunId, durableRunId: enqueued.runId, routineRunId, targetRole: role, queued: Boolean(enqueued.queued), threadId, routineId: r.id, nextRunMs, allowedConnectors };
  }

  function getFullState() {
    const threadRows = this.sql
      .exec("SELECT id, pinned, data_json FROM threads ORDER BY pinned DESC, sort_order ASC, updated_at DESC")
      .toArray();
    const threads = [];
    for (const row of threadRows) {
      try {
        const parsed = JSON.parse(row.data_json);
        parsed.pinned = Boolean(row.pinned);
        threads.push(parsed);
      } catch (_err) { logSwallowed('proactive-ingestion:L1239', _err); }
    }

    const notifications = this.sql
      .exec("SELECT id, kind, thread_id, title, body, created_at, read FROM notifications ORDER BY created_at DESC LIMIT 30")
      .toArray()
      .map((r) => ({
        id: r.id,
        kind: r.kind,
        threadId: r.thread_id,
        title: r.title,
        body: r.body,
        createdAt: r.created_at,
        read: Boolean(r.read),
      }));

    const reminders = this.sql
      .exec("SELECT id, thread_id, message, fire_at_ms, status, created_at FROM reminders WHERE status = 'pending' ORDER BY fire_at_ms ASC LIMIT 30")
      .toArray()
      .map((r) => ({
        id: r.id,
        threadId: r.thread_id,
        message: r.message,
        fireAtMs: Number(r.fire_at_ms),
        status: r.status,
        createdAt: r.created_at,
      }));

    let pinnedIds = [];
    let roleRouting = null;
    let customNotes = [];
    try { pinnedIds = JSON.parse(this.getMeta("pinnedIds", "[]")); } catch (_err) { logSwallowed('proactive-ingestion:L1270', _err); }
    try { const rr = this.getMeta("roleRouting", ""); roleRouting = rr ? JSON.parse(rr) : null; } catch (_err) { logSwallowed('proactive-ingestion:L1271', _err); }
    try { customNotes = JSON.parse(this.getMeta("customNotes", "[]")); } catch (_err) { logSwallowed('proactive-ingestion:L1272', _err); }

    return {
      ok: true,
      workspaceId: this.workspaceId || "default-workspace",
      revision: this.getRevision(),
      updatedAt: this.getMeta("updatedAt", ""),
      instructions: this.getMeta("instructions", ""),
      projectMemory: this.getMeta("projectMemory", ""),
      memoryEntries: this.getMemoryEntries(),
      standingRules: this.getStandingRulesSnapshot(),
      domainPacks: this.getDomainPacksState(),
      pinnedIds: Array.isArray(pinnedIds) ? pinnedIds : [],
      roleRouting,
      btwEphemeral: this.getMeta("btwEphemeral", "0") === "1",
      activeThreadId: this.getMeta("activeThreadId", "thread-coordinator"),
      customNotes: Array.isArray(customNotes) ? customNotes : [],
      threads,
      notifications,
      reminders,
      routines: this.listRoutines(),
      outbox: this.listOutboxItems({ status: "active", limit: 30 }),
      followups: this.listFollowups({ status: "pending", limit: 30 }),
      companionNode: this.getLocalNodeStatus(),
      quota: this.getQuotaSummary(),
      proactivity: {
        calibration: this.getProactiveCalibration(),
        intentions: this.getProspectiveIntentions(),
        auditLog: this.getProactiveAuditLog(),
        telemetrySyncedAtMs: this.getStudyTelemetrySnapshot().syncedAtMs,
        recentIngestedCount: this.listRecentIngestedEvents({ limit: 25 }).length,
        knowledgeGraphStats: this.kgStore.listGraphSnapshot({ limit: 1 }).stats,
        prewarm: this.getPrewarmStatus(),
      },
      ingestion: {
        cursors: this.listIngestionCursors(),
        webhookSources: this.listWebhookSources(),
        recentEvents: this.listRecentIngestedEvents({ limit: 15 }),
      },
      cavMerkle: (() => {
        try {
          return this.cavIndex.getMerkleState();
        } catch (_err) { logSwallowed('proactive-ingestion:L1314', _err); return null; }
      })(),
      workspaceVault: this.getWorkspaceVaultStatusesSync(),
      vaultConnected: Boolean(this.env.B2_VAULT || this.env.B2_VAULT_URL || this.env.__FETCH_VAULT),
      studyChatStats: this.studyChats.getStats(),
    };
  }

  return {
    getProactiveCalibration,
    saveProactiveCalibration,
    getProspectiveIntentions,
    saveProspectiveIntentions,
    getProactiveAuditLog,
    appendProactiveAudit,
    getStudyTelemetrySnapshot,
    saveStudyTelemetrySnapshot,
    listRecentIngestedEvents,
    getWakeGateStats,
    listWebhookSources,
    listIngestionCursors,
    upsertIngestionCursor,
    buildWorkerStudyStateAsync,
    deliverProactiveDecisionOutcome,
    ingestCanonicalEventAsync,
    evaluateWorkerProactiveCuesAsync,
    pollGmailSlotAsync,
    pollCalendarSlotAsync,
    runWorkerEventIngestionPassAsync,
    triggerRoutineById,
    getFullState,
  };
}
