import { normalizeAllowedConnectors } from "../../../web/lib/duet-core.mjs";
import {
  DEFAULT_MAX_RUN_STEPS,
  DEFAULT_RUN_SLICE_ROUNDS,
  RUN_EVENT_TYPES,
  clampMaxRunSteps,
  clampSliceRounds,
  isRunStaleHeartbeat,
  isTerminalRunState,
  normalizeSandboxMode,
  selectRunnableQueueCandidates,
} from "../../../web/lib/run-state-core.mjs";
import {
  normalizeDtocState,
  renderDtocCompactionManifest,
} from "../../../web/lib/agent-loop-core.mjs";
import { sanitizeCheckpointTokens } from "../../../web/lib/agent-runtime-core.mjs";
import { DEFAULT_PRIMARY_TEXT_MODEL } from "../../../web/lib/gemini-cascade-core.mjs";
import {
  buildOrUpdateContextGraph,
  normalizeContextGraph,
} from "../../../web/lib/recap-context-graph-core.mjs";
import {
  normalizeFocusState,
  renderFocusKnowledgeBlockMarkdown,
} from "../../../web/lib/focus-compression-core.mjs";
import { normalizeContextPilotIndex } from "../../../web/lib/contextpilot-core.mjs";
import {
  classifySourceIfcLabel,
  normalizeConfidentiality,
  normalizeIntegrity,
} from "../../../web/lib/fides-ifc-core.mjs";
import {
  deriveInitialProgentPolicy,
  narrowProgentPolicy,
  normalizeProgentPolicy,
  widenProgentPolicyWithAuthorization,
} from "../../../web/lib/progent-policy-core.mjs";
import {
  buildRacInspectionReport,
  createInitialRacState,
  normalizeRacState,
} from "../../../web/lib/rac-lineage-core.mjs";
import {
  LIBOS_GENESIS_EVIDENCE_HASH,
  createEvidenceEntrySync,
  normalizeArtifactProvenanceRecord,
  verifyEvidenceChainSync,
} from "../../../web/lib/agent-libos-core.mjs";
import { logSwallowed } from './error-log.mjs';

export function createWorkerDurableRuns({ VALID_JOB_ID_RE, MAX_JOB_TEXT_CHARS, makeUid, callB2Vault } = {}) {
  function getRuntimeKv(key, fallback = null) {
    try {
      const rows = this.sql.exec("SELECT value_json FROM runtime_kv_state WHERE key = ?", String(key || "")).toArray();
      if (!rows.length || !rows[0].value_json) return fallback;
      return JSON.parse(rows[0].value_json);
    } catch {
      return fallback;
    }
  }

  function setRuntimeKv(key, value) {
    try {
      const k = String(key || "").trim();
      if (!k) return;
      this.sql.exec(
        `INSERT INTO runtime_kv_state (key, value_json, updated_at_ms) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at_ms = excluded.updated_at_ms`,
        k,
        JSON.stringify(value ?? null),
        Date.now()
      );
    } catch (_err) { logSwallowed('durable-runs:L73', _err); }
  }

  async function saveRunArtifact(art = {}) {
    if (!art || !art.artifactId || !art.runId) return null;
    const nowIso = new Date().toISOString();
    const content = String(art.content || "");
    const bytes = Number(art.bytes || content.length);
    const summaryPreview = String(art.summaryPreview || content.slice(0, 280).replace(/\s+/g, " "));
    const cleanTool = String(art.toolName || "").slice(0, 80);
    const cleanMeta = art.ifcMeta && typeof art.ifcMeta === "object" && !Array.isArray(art.ifcMeta) ? art.ifcMeta : {};
    const inferred = cleanTool ? classifySourceIfcLabel(cleanTool, cleanMeta) : { confidentiality: "internal", integrity: "trusted_internal" };
    const confidentiality = normalizeConfidentiality(
      art.ifcLabel?.confidentiality ?? art.confidentiality ?? inferred.confidentiality,
      inferred.confidentiality
    );
    const integrity = normalizeIntegrity(
      art.ifcLabel?.integrity ?? art.integrity ?? inferred.integrity,
      inferred.integrity
    );
    const ifcMetaJson = JSON.stringify(cleanMeta);
    this.sql.exec(
      `INSERT INTO run_artifacts (artifact_id, run_id, tool_name, content, bytes, summary_preview, confidentiality, integrity, ifc_meta_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(artifact_id) DO UPDATE SET
         content = excluded.content,
         bytes = excluded.bytes,
         summary_preview = excluded.summary_preview,
         confidentiality = excluded.confidentiality,
         integrity = excluded.integrity,
         ifc_meta_json = excluded.ifc_meta_json`,
      String(art.artifactId),
      String(art.runId),
      cleanTool,
      content,
      bytes,
      summaryPreview.slice(0, 320),
      confidentiality,
      integrity,
      ifcMetaJson,
      nowIso
    );
    if (bytes > 65536 && (this.env.B2_VAULT || this.env.B2_VAULT_URL || this.env.__FETCH_VAULT)) {
      const b2Put = callB2Vault(this.env, this.getTenantB2Key(`runs/artifacts/${art.runId}/${art.artifactId}.txt`), {
        method: "PUT",
        body: content,
        contentType: "text/plain; charset=utf-8",
      }).catch(() => {});
      if (typeof this.ctx?.waitUntil === "function") {
        this.ctx.waitUntil(b2Put);
      }
    }
    return {
      artifactId: String(art.artifactId),
      runId: String(art.runId),
      toolName: cleanTool,
      bytes,
      summaryPreview,
      confidentiality,
      integrity,
      ifcLabel: { confidentiality, integrity },
      ifcMeta: cleanMeta,
      createdAt: nowIso,
    };
  }

  function updateRunArtifactIfcLabel(artifactId, { confidentiality = "", integrity = "", ifcMetaPatch = null } = {}) {
    const cleanId = String(artifactId || "").trim();
    if (!cleanId) return { ok: false, error: "artifactId is required" };
    const rows = this.sql.exec("SELECT * FROM run_artifacts WHERE artifact_id = ?", cleanId).toArray();
    if (!rows.length) return { ok: false, error: `Artifact "${cleanId}" not found` };
    const existing = rows[0];
    const nextConf = confidentiality
      ? normalizeConfidentiality(confidentiality, existing.confidentiality || "internal")
      : normalizeConfidentiality(existing.confidentiality, "internal");
    const nextInteg = integrity
      ? normalizeIntegrity(integrity, existing.integrity || "trusted_internal")
      : normalizeIntegrity(existing.integrity, "trusted_internal");
    let prevMeta = {};
    try {
      prevMeta = existing.ifc_meta_json ? JSON.parse(existing.ifc_meta_json) : {};
    } catch (_err) { logSwallowed('durable-runs:L154', _err); }
    const mergedMeta = ifcMetaPatch && typeof ifcMetaPatch === "object" ? { ...prevMeta, ...ifcMetaPatch } : prevMeta;
    this.sql.exec(
      "UPDATE run_artifacts SET confidentiality = ?, integrity = ?, ifc_meta_json = ? WHERE artifact_id = ?",
      nextConf,
      nextInteg,
      JSON.stringify(mergedMeta),
      cleanId
    );
    return {
      ok: true,
      artifactId: cleanId,
      confidentiality: nextConf,
      integrity: nextInteg,
      ifcLabel: { confidentiality: nextConf, integrity: nextInteg },
      ifcMeta: mergedMeta,
    };
  }

  function getRunArtifact(artifactId, { runId = "", offsetChars = 0, maxChars = 8000, allowLargeSlice = false } = {}) {
    const cleanId = String(artifactId || "").trim();
    if (!cleanId) return { ok: false, error: "artifactId is required" };
    let rows = runId
      ? this.sql.exec("SELECT * FROM run_artifacts WHERE artifact_id = ? AND run_id = ?", cleanId, String(runId)).toArray()
      : this.sql.exec("SELECT * FROM run_artifacts WHERE artifact_id = ?", cleanId).toArray();
    if (!rows.length && runId && cleanId.startsWith("artca_")) {
      rows = this.sql.exec("SELECT * FROM run_artifacts WHERE artifact_id = ?", cleanId).toArray();
    }
    if (!rows.length) {
      return { ok: false, error: `Artifact "${cleanId}" not found` };
    }
    const r = rows[0];
    const full = String(r.content || "");
    const offset = Math.max(0, Math.round(Number(offsetChars) || 0));
    const capLimit = allowLargeSlice ? 256_000 : 20_000;
    const cap = Math.max(500, Math.min(capLimit, Math.round(Number(maxChars) || 8000)));
    const slice = full.slice(offset, offset + cap);
    const confidentiality = normalizeConfidentiality(r.confidentiality, "internal");
    const integrity = normalizeIntegrity(r.integrity, "trusted_internal");
    let ifcMeta = {};
    try {
      ifcMeta = r.ifc_meta_json ? JSON.parse(r.ifc_meta_json) : {};
    } catch (_err) { logSwallowed('durable-runs:L196', _err); }
    return {
      ok: true,
      artifactId: r.artifact_id,
      runId: r.run_id,
      toolName: r.tool_name,
      totalBytes: Number(r.bytes || full.length),
      offsetChars: offset,
      returnedChars: slice.length,
      hasMore: offset + slice.length < full.length,
      nextOffsetChars: offset + slice.length,
      content: slice,
      confidentiality,
      integrity,
      ifcLabel: { confidentiality, integrity },
      ifcMeta,
    };
  }

  function listRunArtifacts(runId) {
    return this.sql
      .exec("SELECT artifact_id, run_id, tool_name, bytes, summary_preview, confidentiality, integrity, ifc_meta_json, created_at FROM run_artifacts WHERE run_id = ? ORDER BY created_at ASC", String(runId || ""))
      .toArray()
      .map((r) => {
        const confidentiality = normalizeConfidentiality(r.confidentiality, "internal");
        const integrity = normalizeIntegrity(r.integrity, "trusted_internal");
        let ifcMeta = {};
        try {
          ifcMeta = r.ifc_meta_json ? JSON.parse(r.ifc_meta_json) : {};
        } catch (_err) { logSwallowed('durable-runs:L225', _err); }
        return {
          artifactId: r.artifact_id,
          runId: r.run_id,
          toolName: r.tool_name,
          bytes: Number(r.bytes || 0),
          summaryPreview: r.summary_preview || "",
          confidentiality,
          integrity,
          ifcLabel: { confidentiality, integrity },
          ifcMeta,
          createdAt: r.created_at,
        };
      });
  }

  function appendDurableRunEvent(runId, eventType, payload = {}) {
    if (!runId) return null;
    const seqRow = this.sql.exec("SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM agent_run_events WHERE run_id = ?", runId).toArray();
    const seq = Number(seqRow?.[0]?.next_seq || 1);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const fullPayload = { ...payload, type: eventType, seq, runId, createdAt: nowIso };
    this.sql.exec(
      "INSERT INTO agent_run_events (run_id, seq, event_type, payload_json, created_at, created_at_ms) VALUES (?, ?, ?, ?, ?, ?)",
      runId,
      seq,
      String(eventType || "run_step").slice(0, 48),
      JSON.stringify(fullPayload),
      nowIso,
      nowMs
    );
    const listeners = this.runEventListeners.get(runId);
    if (listeners && listeners.size > 0) {
      for (const cb of listeners) {
        try { cb(fullPayload); } catch (_err) { logSwallowed('durable-runs:L260', _err); }
      }
    }
    return fullPayload;
  }

  function listDurableRunEvents(runId, { afterSeq = 0, limit = 100 } = {}) {
    const minSeq = Math.max(0, Number(afterSeq) || 0);
    const cap = Math.max(1, Math.min(500, Number(limit) || 100));
    const rows = this.sql
      .exec("SELECT seq, event_type, payload_json, created_at FROM agent_run_events WHERE run_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?", runId, minSeq, cap)
      .toArray();
    return rows.map((r) => {
      try {
        const p = JSON.parse(r.payload_json || "{}");
        return { ...p, seq: Number(r.seq), type: r.event_type, createdAt: r.created_at };
      } catch {
        return { type: r.event_type, seq: Number(r.seq), runId, createdAt: r.created_at };
      }
    });
  }

  function subscribeDurableRunEvents(runId, cb) {
    if (!this.runEventListeners.has(runId)) {
      this.runEventListeners.set(runId, new Set());
    }
    this.runEventListeners.get(runId).add(cb);
    return () => {
      const set = this.runEventListeners.get(runId);
      if (!set) return;
      set.delete(cb);
      if (set.size === 0) this.runEventListeners.delete(runId);
    };
  }

  function touchRunHeartbeat(runId) {
    if (!runId) return;
    const now = Date.now();
    this.sql.exec("UPDATE agent_runs SET heartbeat_ms = ?, updated_at_ms = ? WHERE run_id = ? AND status = 'running'", now, now, runId);
  }

  function ensureDurableRunForJob({
    jobId,
    threadId = "",
    kind = "chat",
    sandboxMode = "cloud_vm",
    primaryModel = DEFAULT_PRIMARY_TEXT_MODEL,
    requestedLevel = "HIGH",
    maxSteps = DEFAULT_MAX_RUN_STEPS,
    sliceRounds = DEFAULT_RUN_SLICE_ROUNDS,
    status = "running",
    queueSeq = 0,
    queuedPayload = null,
    progentPolicy = null,
    contextIndex = null,
    racState = null,
  }) {
    const runId = `run-${jobId}`;
    const existing = this.sql.exec("SELECT run_id, progent_policy_json, context_pilot_json, rac_state_json FROM agent_runs WHERE run_id = ?", runId).toArray();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const normStatus = ["queued", "running", "paused_resumable"].includes(status) ? status : "running";
    const resolvedQueueSeq = queueSeq || (this.queueSeqCounter += 1);
    const hb = normStatus === "running" ? nowMs : 0;
    const qpJson = queuedPayload ? JSON.stringify(sanitizeCheckpointTokens(queuedPayload)) : "";
    const ppJson = progentPolicy && typeof progentPolicy === "object"
      ? JSON.stringify(normalizeProgentPolicy(progentPolicy, runId))
      : "";
    const cpJson = contextIndex && typeof contextIndex === "object"
      ? JSON.stringify(normalizeContextPilotIndex(contextIndex))
      : "";
    const racJson = racState && typeof racState === "object"
      ? JSON.stringify(normalizeRacState(racState, { runId, sessionId: String(threadId || "") }))
      : "";
    if (!existing.length) {
      this.sql.exec(
        `INSERT INTO agent_runs (
          run_id, job_id, thread_id, workspace_id, kind, status, sandbox_mode, model_used,
          current_step, max_steps, slice_rounds, current_round, paused_slice_json, progent_policy_json, context_pilot_json, rac_state_json, error,
          queue_seq, heartbeat_ms, partial_text, fallback_from, requested_thinking_level,
          effective_thinking_level, tool_calls_json, added_sources_json, pending_tool_json,
          compaction_summary, checkpoint_json, queued_payload_json, tainted_reasons_json,
          created_at, updated_at, updated_at_ms
        ) VALUES (?, ?, ?, 'default', ?, ?, ?, ?, 0, ?, ?, 0, '', ?, ?, ?, '', ?, ?, '', '', ?, ?, '[]', '[]', '', '', '', ?, '[]', ?, ?, ?)`,
        runId,
        jobId,
        String(threadId || ""),
        kind === "synthesize" ? "synthesize" : "chat",
        normStatus,
        normalizeSandboxMode(sandboxMode),
        String(primaryModel || ""),
        clampMaxRunSteps(maxSteps),
        clampSliceRounds(sliceRounds),
        ppJson,
        cpJson,
        racJson,
        resolvedQueueSeq,
        hb,
        String(requestedLevel || "HIGH"),
        String(requestedLevel || "HIGH"),
        qpJson,
        nowIso,
        nowIso,
        nowMs
      );
      this.appendDurableRunEvent(runId, normStatus === "queued" ? RUN_EVENT_TYPES.QUEUED : RUN_EVENT_TYPES.CREATED, {
        status: normStatus,
        queueSeq: resolvedQueueSeq,
        jobId,
        threadId,
      });
    } else {
      if (qpJson) {
        this.sql.exec("UPDATE agent_runs SET queued_payload_json = ? WHERE run_id = ?", qpJson, runId);
      }
      if (ppJson && !existing[0].progent_policy_json) {
        this.sql.exec("UPDATE agent_runs SET progent_policy_json = ? WHERE run_id = ?", ppJson, runId);
      }
      if (cpJson && !existing[0].context_pilot_json) {
        this.sql.exec("UPDATE agent_runs SET context_pilot_json = ? WHERE run_id = ?", cpJson, runId);
      }
      if (racJson && !existing[0].rac_state_json) {
        this.sql.exec("UPDATE agent_runs SET rac_state_json = ? WHERE run_id = ?", racJson, runId);
      }
    }
    return runId;
  }

  function appendDurableRunStep(runId, {
    round = 0,
    kind = "tool",
    toolName = "",
    status = "done",
    summary = "",
    durationMs = 0,
    eventType = "",
    authorRole = "worker",
    artifactKey = "",
    artifactKind = "",
    contentDigestSha256 = "",
    libosMeta = null,
  } = {}) {
    if (!runId) return null;
    const prevRows = this.sql.exec("SELECT seq, evidence_hash FROM agent_run_steps WHERE run_id = ? ORDER BY seq DESC LIMIT 1", runId).toArray();
    const prevRow = prevRows[0] || null;
    const seq = prevRow ? Number(prevRow.seq || 0) + 1 : 1;
    const prevEvidenceHash = String(prevRow?.evidence_hash || "").trim() || LIBOS_GENESIS_EVIDENCE_HASH;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const cleanDuration = Math.max(0, Math.round(Number(durationMs) || 0));
    const ev = createEvidenceEntrySync({
      runId,
      seq,
      round: Number(round || 0),
      kind,
      toolName,
      status,
      summary,
      durationMs: cleanDuration,
      authorRole,
      trustRole: 'self_authored',
      artifactKey,
      artifactKind,
      contentDigestSha256,
      prevEvidenceHash,
      createdAt: nowIso,
    }, prevEvidenceHash);
    const libosObj = {
      ...(libosMeta && typeof libosMeta === "object" ? libosMeta : {}),
      authorRole: ev.authorRole,
      trustRole: ev.trustRole,
      ...(artifactKey ? { artifactKey } : {}),
      ...(artifactKind ? { artifactKind } : {}),
      ...(contentDigestSha256 ? { contentDigestSha256 } : {}),
    };
    this.sql.exec(
      "INSERT INTO agent_run_steps (run_id, seq, round, kind, tool_name, status, summary, duration_ms, evidence_hash, prev_evidence_hash, libos_meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      runId,
      seq,
      Number(round || 0),
      String(kind || "tool").slice(0, 32),
      String(toolName || "").slice(0, 80),
      String(status || "done").slice(0, 32),
      String(summary || "").slice(0, 240),
      cleanDuration,
      ev.evidenceHash,
      ev.prevEvidenceHash,
      JSON.stringify(libosObj),
      nowIso
    );
    this.sql.exec(
      "UPDATE agent_runs SET current_step = ?, heartbeat_ms = ?, updated_at = ?, updated_at_ms = ? WHERE run_id = ?",
      seq,
      nowMs,
      nowIso,
      nowMs,
      runId
    );
    const step = {
      runId,
      seq,
      round: Number(round || 0),
      kind,
      toolName,
      status,
      summary,
      durationMs: cleanDuration,
      evidenceHash: ev.evidenceHash,
      prevEvidenceHash: ev.prevEvidenceHash,
      libos: libosObj,
      createdAt: nowIso,
    };
    this.broadcast({ type: "run_step", runId, step });
    this.appendDurableRunEvent(runId, eventType || RUN_EVENT_TYPES.STEP, { step });
    return step;
  }

  function updateDurableRun(runId, status, {
    modelUsed = undefined,
    fallbackFrom = undefined,
    effectiveThinkingLevel = undefined,
    currentRound = undefined,
    pausedSlice = undefined,
    partialText = undefined,
    toolCalls = undefined,
    addedSources = undefined,
    pendingToolAction = undefined,
    compactionSummary = undefined,
    checkpoint = undefined,
    taintedReasons = undefined,
    progentPolicy = undefined,
    recapGraph = undefined,
    focusState = undefined,
    dtocState = undefined,
    contextIndex = undefined,
    racState = undefined,
    error = undefined,
  } = {}) {
    if (!runId) return null;
    const rows = this.sql.exec("SELECT * FROM agent_runs WHERE run_id = ?", runId).toArray();
    if (!rows.length) return null;
    const cur = rows[0];
    if (isTerminalRunState(cur.status) && status !== cur.status) return this.serializeDurableRunRow(cur);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const nextPausedSlice = pausedSlice !== undefined ? (pausedSlice ? JSON.stringify(sanitizeCheckpointTokens(pausedSlice)) : "") : cur.paused_slice_json;
    const nextHeartbeat = status === "running" ? nowMs : 0;
    const safeCheckpointStr = checkpoint !== undefined ? (checkpoint ? JSON.stringify(sanitizeCheckpointTokens(checkpoint)) : "") : (cur.checkpoint_json || "");
    const safePendingStr = pendingToolAction !== undefined ? (pendingToolAction ? JSON.stringify(sanitizeCheckpointTokens(pendingToolAction)) : "") : (cur.pending_tool_json || "");
    const safeProgentStr = progentPolicy !== undefined
      ? (progentPolicy ? JSON.stringify(normalizeProgentPolicy(progentPolicy, runId)) : "")
      : (cur.progent_policy_json || "");
    const resolvedRecap = recapGraph !== undefined
      ? recapGraph
      : (checkpoint?.recapGraph || undefined);
    const safeRecapStr = resolvedRecap !== undefined
      ? (resolvedRecap ? JSON.stringify(normalizeContextGraph(resolvedRecap, runId)) : "")
      : (cur.recap_graph_json || "");
    const resolvedFocus = focusState !== undefined
      ? focusState
      : (checkpoint?.focusState || undefined);
    const safeFocusStr = resolvedFocus !== undefined
      ? (resolvedFocus ? JSON.stringify(normalizeFocusState(resolvedFocus)) : "")
      : (cur.focus_state_json || "");
    const resolvedDtoc = dtocState !== undefined
      ? dtocState
      : (checkpoint?.dtocState || undefined);
    const safeDtocStr = resolvedDtoc !== undefined
      ? (resolvedDtoc ? JSON.stringify(normalizeDtocState(resolvedDtoc)) : "")
      : (cur.dtoc_state_json || "");
    const resolvedContextPilot = contextIndex !== undefined
      ? contextIndex
      : (checkpoint?.contextIndex || undefined);
    const safeContextPilotStr = resolvedContextPilot !== undefined
      ? (resolvedContextPilot ? JSON.stringify(normalizeContextPilotIndex(resolvedContextPilot)) : "")
      : (cur.context_pilot_json || "");
    const resolvedRac = racState !== undefined
      ? racState
      : (checkpoint?.racState || undefined);
    const safeRacStr = resolvedRac !== undefined
      ? (resolvedRac ? JSON.stringify(normalizeRacState(resolvedRac, { runId })) : "")
      : (cur.rac_state_json || "");
    this.sql.exec(
      `UPDATE agent_runs SET
        status = ?, model_used = ?, fallback_from = ?, effective_thinking_level = ?,
        current_round = ?, paused_slice_json = ?, partial_text = ?, tool_calls_json = ?,
        added_sources_json = ?, pending_tool_json = ?, compaction_summary = ?, checkpoint_json = ?,
        progent_policy_json = ?, recap_graph_json = ?, focus_state_json = ?, dtoc_state_json = ?, context_pilot_json = ?, rac_state_json = ?, tainted_reasons_json = ?, heartbeat_ms = ?, error = ?, updated_at = ?, updated_at_ms = ?
       WHERE run_id = ?`,
      status,
      modelUsed !== undefined ? String(modelUsed || "") : cur.model_used,
      fallbackFrom !== undefined ? String(fallbackFrom || "") : (cur.fallback_from || ""),
      effectiveThinkingLevel !== undefined ? String(effectiveThinkingLevel || "HIGH") : (cur.effective_thinking_level || "HIGH"),
      currentRound !== undefined ? Number(currentRound || 0) : cur.current_round,
      nextPausedSlice,
      partialText !== undefined ? String(partialText || "").slice(0, MAX_JOB_TEXT_CHARS) : (cur.partial_text || ""),
      toolCalls !== undefined ? JSON.stringify(toolCalls || []) : (cur.tool_calls_json || "[]"),
      addedSources !== undefined ? JSON.stringify(addedSources || []) : (cur.added_sources_json || "[]"),
      safePendingStr,
      compactionSummary !== undefined ? String(compactionSummary || "").slice(0, 8000) : (cur.compaction_summary || ""),
      safeCheckpointStr,
      safeProgentStr,
      safeRecapStr,
      safeFocusStr,
      safeDtocStr,
      safeContextPilotStr,
      safeRacStr,
      taintedReasons !== undefined ? JSON.stringify(taintedReasons || []) : (cur.tainted_reasons_json || "[]"),
      nextHeartbeat,
      error !== undefined ? String(error || "").slice(0, 1200) : cur.error,
      nowIso,
      nowMs,
      runId
    );
    const updated = this.getDurableRun(runId, { includeSteps: false });
    this.broadcast({ type: "run_state", runId, status, run: updated });
    if (isTerminalRunState(status)) {
      this.appendDurableRunEvent(runId, RUN_EVENT_TYPES.SETTLED, { status, run: updated });
    } else if (status === "paused_approval" || status === "paused_browser_takeover" || status === "paused_resumable" || status === "paused_takeover") {
      this.appendDurableRunEvent(runId, RUN_EVENT_TYPES.PAUSED, { status, run: updated });
    } else if (cur.status !== status) {
      this.appendDurableRunEvent(runId, status === "running" && cur.status !== "running" ? RUN_EVENT_TYPES.RESUMED : RUN_EVENT_TYPES.STATE, { status, run: updated });
    }
    return updated;
  }

  function narrowDurableRunProgentPolicy(runId, delta = {}, { actor = "system", reason = "Monotonic confinement update", round = 0 } = {}) {
    if (!runId) return { ok: false, error: "runId required." };
    const rows = this.sql.exec("SELECT * FROM agent_runs WHERE run_id = ?", runId).toArray();
    if (!rows.length) return { ok: false, error: "Run not found." };
    const row = rows[0];
    let existing = null;
    try { existing = row.progent_policy_json ? JSON.parse(row.progent_policy_json) : null; } catch (_err) { logSwallowed('durable-runs:L592', _err); }
    const curPolicy = existing ? normalizeProgentPolicy(existing, runId) : normalizeProgentPolicy({ runId }, runId);
    const narrowRes = narrowProgentPolicy(curPolicy, delta, {
      actor,
      reason,
      strictRejectWidening: true,
    });
    if (!narrowRes.ok) {
      return {
        ok: false,
        widenedAttempted: true,
        rejectedWidenings: narrowRes.rejectedWidenings || [],
        policy: curPolicy,
        error: narrowRes.error,
      };
    }
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    this.sql.exec(
      "UPDATE agent_runs SET progent_policy_json = ?, updated_at = ?, updated_at_ms = ? WHERE run_id = ?",
      JSON.stringify(narrowRes.policy),
      nowIso,
      nowMs,
      runId
    );
    this.appendDurableRunStep(runId, {
      round: Number(round || row.current_round || 0),
      kind: "progent_narrow",
      toolName: "narrow_run_policy",
      status: "done",
      summary: `Progent policy narrowed to rev ${narrowRes.policy.revision}: ${String(reason || "").slice(0, 120)}`,
    });
    this.appendDurableRunEvent(runId, "progent_policy", {
      op: "narrow",
      revision: narrowRes.policy.revision,
      policyDigestSha256: narrowRes.policy.policyDigestSha256,
      actor,
      reason,
      runId,
    });
    return { ok: true, policy: narrowRes.policy, run: this.getDurableRun(runId, { includeSteps: false }) };
  }

  function widenDurableRunProgentPolicyWithAuth(runId, opts = {}) {
    if (!runId) return { ok: false, error: "runId required." };
    const rows = this.sql.exec("SELECT * FROM agent_runs WHERE run_id = ?", runId).toArray();
    if (!rows.length) return { ok: false, error: "Run not found." };
    const row = rows[0];
    let existing = null;
    try { existing = row.progent_policy_json ? JSON.parse(row.progent_policy_json) : null; } catch (_err) { logSwallowed('durable-runs:L641', _err); }
    const curPolicy = existing ? normalizeProgentPolicy(existing, runId) : normalizeProgentPolicy({ runId }, runId);
    const widenRes = widenProgentPolicyWithAuthorization(curPolicy, opts);
    if (!widenRes.ok) return widenRes;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    this.sql.exec(
      "UPDATE agent_runs SET progent_policy_json = ?, updated_at = ?, updated_at_ms = ? WHERE run_id = ?",
      JSON.stringify(widenRes.policy),
      nowIso,
      nowMs,
      runId
    );
    this.appendDurableRunStep(runId, {
      round: Number(opts.round || row.current_round || 0),
      kind: "progent_widen",
      toolName: String(opts.toolName || "reauth"),
      status: "done",
      summary: `Progent Passkey re-auth widened policy to rev ${widenRes.policy.revision} (${widenRes.wideningApplied.join(", ") || opts.toolName || "grant"})`,
    });
    this.appendDurableRunEvent(runId, "progent_policy", {
      op: "widen_authorized",
      revision: widenRes.policy.revision,
      policyDigestSha256: widenRes.policy.policyDigestSha256,
      grant: widenRes.grant,
      runId,
    });
    return {
      ok: true,
      grant: widenRes.grant,
      wideningApplied: widenRes.wideningApplied,
      policy: widenRes.policy,
      run: this.getDurableRun(runId, { includeSteps: false }),
    };
  }

  function serializeDurableRunRow(r, { includeSteps = false, afterSeq = 0, limit = 500 } = {}) {
    let toolCalls = [];
    let addedSources = [];
    let pendingToolAction = null;
    let progentPolicy = null;
    let recapGraph = null;
    let focusState = null;
    let dtocState = null;
    let contextIndex = null;
    let racState = null;
    try { toolCalls = JSON.parse(r.tool_calls_json || "[]"); } catch (_err) { logSwallowed('durable-runs:L687', _err); }
    try { addedSources = JSON.parse(r.added_sources_json || "[]"); } catch (_err) { logSwallowed('durable-runs:L688', _err); }
    try { pendingToolAction = r.pending_tool_json ? JSON.parse(r.pending_tool_json) : null; } catch (_err) { logSwallowed('durable-runs:L689', _err); }
    try { progentPolicy = r.progent_policy_json ? JSON.parse(r.progent_policy_json) : null; } catch (_err) { logSwallowed('durable-runs:L690', _err); }
    try { recapGraph = r.recap_graph_json ? JSON.parse(r.recap_graph_json) : null; } catch (_err) { logSwallowed('durable-runs:L691', _err); }
    try { focusState = r.focus_state_json ? JSON.parse(r.focus_state_json) : null; } catch (_err) { logSwallowed('durable-runs:L692', _err); }
    try { dtocState = r.dtoc_state_json ? JSON.parse(r.dtoc_state_json) : null; } catch (_err) { logSwallowed('durable-runs:L693', _err); }
    try { contextIndex = r.context_pilot_json ? JSON.parse(r.context_pilot_json) : null; } catch (_err) { logSwallowed('durable-runs:L694', _err); }
    try { racState = r.rac_state_json ? JSON.parse(r.rac_state_json) : null; } catch (_err) { logSwallowed('durable-runs:L695', _err); }
    const out = {
      runId: r.run_id,
      jobId: r.job_id || "",
      threadId: r.thread_id || "",
      workspaceId: r.workspace_id || "default",
      kind: r.kind || "chat",
      status: r.status || "running",
      queueSeq: Number(r.queue_seq || 0),
      heartbeatMs: Number(r.heartbeat_ms || 0),
      sandboxMode: r.sandbox_mode || "cloud_vm",
      modelUsed: r.model_used || "",
      fallbackFrom: r.fallback_from || "",
      effectiveThinkingLevel: r.effective_thinking_level || "HIGH",
      currentStep: Number(r.current_step || 0),
      maxSteps: Number(r.max_steps || DEFAULT_MAX_RUN_STEPS),
      sliceRounds: Number(r.slice_rounds || DEFAULT_RUN_SLICE_ROUNDS),
      currentRound: Number(r.current_round || 0),
      text: r.partial_text || "",
      compactionSummary: r.compaction_summary || "",
      progentPolicy,
      recapGraph,
      focusState,
      dtocState,
      contextIndex,
      racState,
      hasCheckpoint: Boolean(r.checkpoint_json || r.paused_slice_json),
      toolCalls,
      addedSources,
      pendingToolAction,
      error: r.error || "",
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      updatedAtMs: Number(r.updated_at_ms || 0),
    };
    if (includeSteps) {
      const cap = Math.max(1, Math.min(500, Number(limit) || 500));
      const steps = this.sql
        .exec("SELECT seq, round, kind, tool_name, status, summary, duration_ms, evidence_hash, prev_evidence_hash, libos_meta_json, created_at FROM agent_run_steps WHERE run_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?", r.run_id, Math.max(0, Number(afterSeq) || 0), cap)
        .toArray();
      out.steps = steps.map((s) => {
        let libos = null;
        try { libos = s.libos_meta_json ? JSON.parse(s.libos_meta_json) : null; } catch (_err) { logSwallowed('durable-runs:L737', _err); }
        return {
          seq: Number(s.seq),
          round: Number(s.round),
          kind: s.kind,
          toolName: s.tool_name,
          status: s.status,
          summary: s.summary,
          durationMs: Number(s.duration_ms || 0),
          evidenceHash: s.evidence_hash || "",
          prevEvidenceHash: s.prev_evidence_hash || "",
          ...(libos ? { libos } : {}),
          createdAt: s.created_at,
        };
      });
      const lastStep = out.steps[out.steps.length - 1];
      out.lastEvidenceHash = lastStep?.evidenceHash || LIBOS_GENESIS_EVIDENCE_HASH;
    }
    return out;
  }

  function getDurableRunContextGraph(runId) {
    const id = String(runId || "").trim();
    if (!id) return null;
    const rows = this.sql.exec("SELECT * FROM agent_runs WHERE run_id = ?", id).toArray();
    if (!rows.length) return null;
    const row = rows[0];
    const run = this.serializeDurableRunRow(row, { includeSteps: true });
    let cp = null;
    try { cp = row.checkpoint_json ? JSON.parse(row.checkpoint_json) : null; } catch (_err) { logSwallowed('durable-runs:L766', _err); }
    if (!cp && row.paused_slice_json) {
      try { cp = JSON.parse(row.paused_slice_json); } catch (_err) { logSwallowed('durable-runs:L768', _err); }
    }
    const stored = run.recapGraph || cp?.recapGraph || null;
    if (stored && Array.isArray(stored.nodes) && stored.nodes.length > 0) {
      return {
        ok: true,
        runId: id,
        workspaceId: run.workspaceId || "default",
        source: run.recapGraph ? "persisted" : "checkpoint",
        graph: normalizeContextGraph(stored, id),
      };
    }
    const loopMsgs = Array.isArray(cp?.loopContents?.messages)
      ? cp.loopContents.messages
      : Array.isArray(cp?.loopContents)
      ? cp.loopContents
      : [];
    const built = buildOrUpdateContextGraph(loopMsgs, {
      runId: id,
      ropeRootHash: String(cp?.ropeRootHash || ""),
      runSteps: run.steps || [],
    });
    return {
      ok: true,
      runId: id,
      workspaceId: run.workspaceId || "default",
      source: "reconstructed",
      graph: built,
    };
  }

  function getDurableRunFocusMemory(runId) {
    const id = String(runId || "").trim();
    if (!id) return null;
    const rows = this.sql.exec("SELECT * FROM agent_runs WHERE run_id = ?", id).toArray();
    if (!rows.length) return null;
    const row = rows[0];
    const run = this.serializeDurableRunRow(row, { includeSteps: false });
    let cp = null;
    try { cp = row.checkpoint_json ? JSON.parse(row.checkpoint_json) : null; } catch (_err) { logSwallowed('durable-runs:L807', _err); }
    if (!cp && row.paused_slice_json) {
      try { cp = JSON.parse(row.paused_slice_json); } catch (_err) { logSwallowed('durable-runs:L809', _err); }
    }
    const stored = run.focusState || cp?.focusState || null;
    const focusState = normalizeFocusState(stored);
    return {
      ok: true,
      runId: id,
      workspaceId: run.workspaceId || "default",
      source: run.focusState ? "persisted" : (cp?.focusState ? "checkpoint" : "empty"),
      focusState,
      knowledgeMarkdown: renderFocusKnowledgeBlockMarkdown(focusState.knowledgeBlocks, focusState.activePhase),
    };
  }

  function getDurableRunDtocPlaceholders(runId) {
    const id = String(runId || "").trim();
    if (!id) return null;
    const rows = this.sql.exec("SELECT * FROM agent_runs WHERE run_id = ?", id).toArray();
    if (!rows.length) return null;
    const row = rows[0];
    const run = this.serializeDurableRunRow(row, { includeSteps: false });
    let cp = null;
    try { cp = row.checkpoint_json ? JSON.parse(row.checkpoint_json) : null; } catch (_err) { logSwallowed('durable-runs:L831', _err); }
    if (!cp && row.paused_slice_json) {
      try { cp = JSON.parse(row.paused_slice_json); } catch (_err) { logSwallowed('durable-runs:L833', _err); }
    }
    const stored = run.dtocState || cp?.dtocState || null;
    const dtocState = normalizeDtocState(stored);
    return {
      ok: true,
      runId: id,
      workspaceId: run.workspaceId || "default",
      source: run.dtocState ? "persisted" : (cp?.dtocState ? "checkpoint" : "empty"),
      dtocState,
      stats: dtocState.stats,
      manifestMarkdown: renderDtocCompactionManifest(dtocState),
    };
  }

  function getDurableRunContextPilot(runId) {
    const id = String(runId || "").trim();
    if (!id) return null;
    const rows = this.sql.exec("SELECT * FROM agent_runs WHERE run_id = ?", id).toArray();
    if (!rows.length) return null;
    const row = rows[0];
    const run = this.serializeDurableRunRow(row, { includeSteps: false });
    let cp = null;
    try { cp = row.checkpoint_json ? JSON.parse(row.checkpoint_json) : null; } catch (_err) { logSwallowed('durable-runs:L856', _err); }
    if (!cp && row.paused_slice_json) {
      try { cp = JSON.parse(row.paused_slice_json); } catch (_err) { logSwallowed('durable-runs:L858', _err); }
    }
    const stored = run.contextIndex || cp?.contextIndex || null;
    const contextIndex = normalizeContextPilotIndex(stored);
    return {
      ok: true,
      runId: id,
      workspaceId: run.workspaceId || "default",
      source: run.contextIndex ? "persisted" : (cp?.contextIndex ? "checkpoint" : "empty"),
      contextIndex,
      stats: contextIndex.stats,
    };
  }

  function getDurableRunRacLineage(runId) {
    const id = String(runId || "").trim();
    if (!id) return null;
    const rows = this.sql.exec("SELECT * FROM agent_runs WHERE run_id = ?", id).toArray();
    if (!rows.length) return null;
    const row = rows[0];
    const run = this.serializeDurableRunRow(row, { includeSteps: false });
    let cp = null;
    try { cp = row.checkpoint_json ? JSON.parse(row.checkpoint_json) : null; } catch (_err) { logSwallowed('durable-runs:L880', _err); }
    if (!cp && row.paused_slice_json) {
      try { cp = JSON.parse(row.paused_slice_json); } catch (_err) { logSwallowed('durable-runs:L882', _err); }
    }
    const stored = run.racState || cp?.racState || null;
    const report = buildRacInspectionReport(
      stored || createInitialRacState({ runId: id, sessionId: run.threadId || "", workspaceId: run.workspaceId || "default" })
    );
    return {
      ...report,
      runId: id,
      workspaceId: run.workspaceId || "default",
      source: run.racState ? "persisted" : (cp?.racState ? "checkpoint" : "empty"),
    };
  }

  function getDurableRunEvidenceChain(runId) {
    const rows = this.sql.exec(
      "SELECT seq, round, kind, tool_name, status, summary, duration_ms, evidence_hash, prev_evidence_hash, libos_meta_json, created_at FROM agent_run_steps WHERE run_id = ? ORDER BY seq ASC",
      String(runId || "")
    ).toArray();
    const steps = rows.map((s) => {
      let libos = {};
      try { libos = s.libos_meta_json ? JSON.parse(s.libos_meta_json) : {}; } catch (_err) { logSwallowed('durable-runs:L903', _err); }
      return {
        runId: String(runId || ""),
        seq: Number(s.seq),
        round: Number(s.round || 0),
        kind: s.kind,
        toolName: s.tool_name,
        status: s.status,
        summary: s.summary,
        durationMs: Number(s.duration_ms || 0),
        evidenceHash: s.evidence_hash || "",
        prevEvidenceHash: s.prev_evidence_hash || "",
        authorRole: libos?.authorRole || "worker",
        trustRole: libos?.trustRole || "self_authored",
        artifactKey: libos?.artifactKey || "",
        artifactKind: libos?.artifactKind || "",
        contentDigestSha256: libos?.contentDigestSha256 || "",
        createdAt: s.created_at,
      };
    });
    const verification = verifyEvidenceChainSync(steps);
    const provRows = this.sql.exec("SELECT * FROM workspace_provenance WHERE run_id = ? ORDER BY updated_at DESC", String(runId || "")).toArray();
    const artifacts = provRows.map((p) => {
      if (p.record_json) {
        try { return normalizeArtifactProvenanceRecord(JSON.parse(p.record_json)); } catch (_err) { logSwallowed('durable-runs:L927', _err); }
      }
      return null;
    }).filter(Boolean);
    return {
      ok: true,
      runId: String(runId || ""),
      ...verification,
      steps,
      artifacts,
    };
  }

  function listDurableRuns({ limit = 24, status = "" } = {}) {
    const lim = Math.min(100, Math.max(1, Number(limit) || 24));
    const rows = status
      ? this.sql.exec("SELECT * FROM agent_runs WHERE status = ? ORDER BY updated_at_ms DESC LIMIT ?", status, lim).toArray()
      : this.sql.exec("SELECT * FROM agent_runs ORDER BY updated_at_ms DESC LIMIT ?", lim).toArray();
    return rows.map((r) => this.serializeDurableRunRow(r, { includeSteps: true }));
  }

  function getDurableRun(runId, { includeSteps = true, afterSeq = 0, limit = 500 } = {}) {
    const rows = this.sql.exec("SELECT * FROM agent_runs WHERE run_id = ?", runId).toArray();
    return rows.length ? this.serializeDurableRunRow(rows[0], { includeSteps, afterSeq, limit }) : null;
  }

  function cancelDurableRun(runId) {
    const row = this.getDurableRun(runId, { includeSteps: false });
    if (!row) return null;
    if (!isTerminalRunState(row.status)) {
      this.appendDurableRunStep(runId, { round: row.currentRound, kind: "cancel", toolName: "user", status: "cancelled", summary: "Run cancelled by user" });
      return this.updateDurableRun(runId, "cancelled", { pausedSlice: "", pendingToolAction: null });
    }
    return row;
  }

  function countActiveRunningRuns() {
    const rows = this.sql.exec("SELECT COUNT(*) AS cnt FROM agent_runs WHERE status = 'running'").toArray();
    return Number(rows?.[0]?.cnt || 0);
  }

  async function reapOrphanedRunsAndDrainQueue({ onBoot = false, launchDrained = true } = {}) {
    if (this.reapDrainInFlight) {
      this.reapDrainRequested = {
        onBoot: Boolean(this.reapDrainRequested?.onBoot || onBoot),
        launchDrained: Boolean((this.reapDrainRequested?.launchDrained ?? false) || launchDrained),
      };
      return this.reapDrainInFlight;
    }
    let nextOpts = { onBoot, launchDrained };
    const runPromise = (async () => {
      const allPromoted = [];
      do {
        const curOpts = nextOpts;
        this.reapDrainRequested = null;
        const promotedBatch = await this._reapOrphanedRunsAndDrainQueueOnce(curOpts);
        allPromoted.push(...promotedBatch);
        nextOpts = this.reapDrainRequested;
      } while (nextOpts);
      return allPromoted;
    })().finally(() => {
      if (this.reapDrainInFlight === runPromise) {
        this.reapDrainInFlight = null;
      }
    });
    this.reapDrainInFlight = runPromise;
    return runPromise;
  }

  async function _reapOrphanedRunsAndDrainQueueOnce({ onBoot = false, launchDrained = true } = {}) {
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const scheduledAlarm =
      onBoot && typeof this.ctx?.storage?.getAlarm === "function"
        ? await this.ctx.storage.getAlarm().catch(() => null)
        : null;
    const hasAlarmCheck = onBoot && typeof this.ctx?.storage?.getAlarm === "function";
    // Step 1: Detect orphaned `running` runs (isolate crash / stale heartbeat without active controller)
    const runningRows = this.sql
      .exec("SELECT * FROM agent_runs WHERE status = 'running' ORDER BY updated_at_ms ASC")
      .toArray();
    for (const r of runningRows) {
      const hasCtrl = this.activeJobControllers.has(r.job_id);
      let hasSlice = Boolean(String(r.paused_slice_json || "").trim());
      if (hasSlice && hasAlarmCheck && !scheduledAlarm) {
        hasSlice = false;
      }
      const stale =
        (onBoot && !hasCtrl && !hasSlice) ||
        isRunStaleHeartbeat(
          {
            status: r.status,
            heartbeatMs: Number(r.heartbeat_ms || r.updated_at_ms || 0),
            updatedAtMs: Number(r.updated_at_ms || 0),
          },
          {
            nowMs: now,
            staleAfterMs: onBoot ? 0 : this.staleHeartbeatMs,
            hasActiveController: hasCtrl,
            hasScheduledSlice: hasSlice,
          }
        );
      if (!stale) continue;
      const jobRows = r.job_id ? this.sql.exec("SELECT checkpoint_json, paused_state_json FROM jobs WHERE job_id = ?", r.job_id).toArray() : [];
      const rawCp = String(r.checkpoint_json || jobRows[0]?.checkpoint_json || jobRows[0]?.paused_state_json || "").trim();
      const rawQueuedPayload = String(r.queued_payload_json || "").trim();
      if (rawCp || rawQueuedPayload) {
        if (r.job_id) {
          this.sql.exec(
            "UPDATE jobs SET status = 'paused_resumable', checkpoint_json = CASE WHEN ? != '' THEN ? ELSE checkpoint_json END, error = '', updated_at = ?, updated_at_ms = ? WHERE job_id = ?",
            rawCp,
            rawCp,
            nowIso,
            now,
            r.job_id
          );
        }
        this.appendDurableRunStep(r.run_id, {
          round: Number(r.current_round || 0),
          kind: "recovery",
          toolName: "crash_reaper",
          status: "paused_resumable",
          summary: rawCp
            ? `Recovered orphaned run at checkpoint round ${Number(r.current_round || 0)}`
            : "Recovered orphaned run before first checkpoint",
        });
        this.updateDurableRun(r.run_id, "paused_resumable", { pausedSlice: "" });
      } else {
        if (r.job_id) {
          this.sql.exec(
            "UPDATE jobs SET status = 'error', error = 'Interrupted before checkpoint.', updated_at = ?, updated_at_ms = ? WHERE job_id = ?",
            nowIso,
            now,
            r.job_id
          );
        }
        this.appendDurableRunStep(r.run_id, {
          round: Number(r.current_round || 0),
          kind: "error",
          toolName: "crash_reaper",
          status: "failed",
          summary: "Orphaned run interrupted before first checkpoint",
        });
        this.updateDurableRun(r.run_id, "failed", { error: "Interrupted before checkpoint.", pausedSlice: "" });
      }
    }

    // Step 2: Drain FIFO queue (paused_resumable first, then queued) up to maxConcurrentRuns
    const allWaitingOrRunning = this.sql
      .exec("SELECT * FROM agent_runs WHERE status IN ('running', 'paused_resumable', 'queued') ORDER BY queue_seq ASC, created_at ASC")
      .toArray();
    const decision = selectRunnableQueueCandidates(allWaitingOrRunning, { maxConcurrent: this.maxConcurrentRuns });
    const promoted = [];

    for (const candidate of decision.selected) {
      const candJobId = candidate.job_id;
      const candRunId = candidate.run_id;
      const jobRows = candJobId ? this.sql.exec("SELECT * FROM jobs WHERE job_id = ?", candJobId).toArray() : [];
      const rawCp = String(candidate.checkpoint_json || jobRows[0]?.checkpoint_json || jobRows[0]?.paused_state_json || "").trim();
      let payload = null;
      try { payload = candidate.queued_payload_json ? JSON.parse(candidate.queued_payload_json) : null; } catch (_err) { logSwallowed('durable-runs:L1087', _err); }

      if (rawCp) {
        if (!launchDrained) continue;
        await this.resumeWorkerJobById(candJobId, {
          workspaceTokens: payload?.workspaceTokens || {},
        }).catch(() => {});
        promoted.push(candRunId);
      } else if (payload && payload.body) {
        this.sql.exec(
          "UPDATE agent_runs SET status = 'running', heartbeat_ms = ?, updated_at = ?, updated_at_ms = ? WHERE run_id = ?",
          Date.now(),
          nowIso,
          now,
          candRunId
        );
        if (candJobId) {
          this.sql.exec(
            "UPDATE jobs SET status = 'running', updated_at = ?, updated_at_ms = ? WHERE job_id = ?",
            nowIso,
            now,
            candJobId
          );
        }
        this.appendDurableRunStep(candRunId, {
          round: 0,
          kind: "queue",
          toolName: "admission",
          status: "running",
          summary: "Promoted from FIFO queue into active execution slot",
          eventType: RUN_EVENT_TYPES.RESUMED,
        });
        promoted.push(candRunId);
        if (launchDrained) {
          const ctrl = new AbortController();
          this.activeJobControllers.set(candJobId, ctrl);
          const pack = this.getActiveDomainPack(payload.domainPackId || payload.body?.domainPackId || "");
          const wsTokens = await this.resolveMergedWorkspaceTokens(null, pack, payload.workspaceTokens || {});
          const runPromise = this.runBackgroundGeminiJob(candJobId, payload.body, ctrl.signal, wsTokens);
          if (typeof this.ctx.waitUntil === "function") {
            this.ctx.waitUntil(runPromise);
          }
        }
      }
    }
    return promoted;
  }

  async function enqueueOrStartWorkerJob({
    jobId = "",
    body = {},
    threadId = "",
    kind = "chat",
    routineId = "",
    triggerSource = "manual",
    domainPackId = "",
    workspaceTokens = {},
    request = null,
    onSettled = null,
  } = {}) {
    const cleanJobId = VALID_JOB_ID_RE.test(String(jobId || "").trim()) && !this.getJob(jobId)
      ? String(jobId).trim()
      : makeUid("job");
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const primaryModel = String(body.primaryModel || body.model || DEFAULT_PRIMARY_TEXT_MODEL).slice(0, 80);
    const reqLevel = String(body.thinkingLevel || "HIGH").slice(0, 24);
    const cleanThreadId = String(threadId || body.threadId || "").slice(0, 80);
    if (!body.isAutonomous && !routineId && triggerSource === "manual") {
      try {
        this.recordUserActivity(nowMs, "worker_job");
      } catch (_err) { logSwallowed('durable-runs:L1158', _err); }
    }
    const maxRounds = clampMaxRunSteps(body.maxRounds ?? (body.isAutonomous || routineId ? 16 : 12));
    const sliceRounds = clampSliceRounds(body.sliceRounds ?? DEFAULT_RUN_SLICE_ROUNDS);
    const sandboxMode = body.isAutonomous || routineId ? "cloud_vm" : normalizeSandboxMode(body.sandboxMode);

    const activeCount = this.countActiveRunningRuns();
    const shouldQueue = activeCount >= this.maxConcurrentRuns;
    const initialStatus = shouldQueue ? "queued" : "running";
    const qSeq = (this.queueSeqCounter += 1);

    this.sql.exec(
      `INSERT INTO jobs (job_id, thread_id, kind, status, text, model_used, effective_thinking_level, fallback_from, requested_thinking_level, tool_calls_json, added_sources_json, error, routine_id, trigger_source, created_at, updated_at, updated_at_ms)
       VALUES (?, ?, ?, ?, '', ?, ?, '', ?, '[]', '[]', '', ?, ?, ?, ?, ?)`,
      cleanJobId,
      cleanThreadId,
      kind,
      initialStatus,
      primaryModel,
      reqLevel,
      reqLevel,
      String(routineId || ""),
      String(triggerSource || "manual"),
      nowIso,
      nowIso,
      nowMs
    );

    // Prune only old settled jobs, never active/queued/paused ones
    this.sql.exec(
      "DELETE FROM jobs WHERE status NOT IN ('running','queued','waiting_approval','paused_resumable','paused_browser_takeover') AND job_id NOT IN (SELECT job_id FROM jobs ORDER BY updated_at_ms DESC LIMIT 48)"
    );

    const resolvedPackId = domainPackId || body.domainPackId || "";
    const preRunId = `run-${cleanJobId}`;
    const rawUserMsgsPre = Array.isArray(body.messages)
      ? body.messages
      : Array.isArray(body.contents)
      ? body.contents
      : [];
    const lastPromptUserPre = [...rawUserMsgsPre].reverse().find((m) => m?.role === "user");
    const userIntentPre = body.promptText
      ? String(body.promptText).slice(0, 1200)
      : (Array.isArray(lastPromptUserPre?.parts)
          ? lastPromptUserPre.parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join(" ")
          : String(lastPromptUserPre?.content || "")).slice(0, 1200);
    const initialProgentPolicy = deriveInitialProgentPolicy({
      runId: preRunId,
      userIntentText: userIntentPre,
      initialPolicy: body.progentPolicy || null,
      allowedConnectors: normalizeAllowedConnectors(body.allowedConnectors),
      onViolation: body.progentOnViolation || "",
    });
    const bodyWithProgent = { ...body, progentPolicy: initialProgentPolicy };
    const runId = this.ensureDurableRunForJob({
      jobId: cleanJobId,
      threadId: cleanThreadId,
      kind,
      sandboxMode,
      primaryModel,
      requestedLevel: reqLevel,
      maxSteps: maxRounds,
      sliceRounds,
      status: initialStatus,
      queueSeq: qSeq,
      progentPolicy: initialProgentPolicy,
      queuedPayload: {
        body: bodyWithProgent,
        domainPackId: resolvedPackId,
        routineId,
        triggerSource,
      },
    });

    if (shouldQueue) {
      this.broadcast({ type: "job_queued", jobId: cleanJobId, runId, threadId: cleanThreadId, queueSeq: qSeq, status: "queued" });
      await this.scheduleNextAlarm().catch(() => {});
      return {
        jobId: cleanJobId,
        runId,
        queued: true,
        job: this.getJob(cleanJobId),
        runPromise: null,
      };
    }

    const ctrl = new AbortController();
    this.activeJobControllers.set(cleanJobId, ctrl);
    const jobPack = this.getActiveDomainPack(resolvedPackId);
    const resolvedTokens = Object.keys(workspaceTokens || {}).length
      ? workspaceTokens
      : await this.resolveMergedWorkspaceTokens(request, jobPack);
    const runPromise = this.runBackgroundGeminiJob(cleanJobId, body, ctrl.signal, resolvedTokens)
      .then((out) => {
        if (typeof onSettled === "function") return onSettled(out);
      });
    if (typeof this.ctx.waitUntil === "function") {
      this.ctx.waitUntil(runPromise);
    }
    return {
      jobId: cleanJobId,
      runId,
      queued: false,
      job: this.getJob(cleanJobId),
      runPromise,
    };
  }

  return {
    getRuntimeKv,
    setRuntimeKv,
    saveRunArtifact,
    updateRunArtifactIfcLabel,
    getRunArtifact,
    listRunArtifacts,
    appendDurableRunEvent,
    listDurableRunEvents,
    subscribeDurableRunEvents,
    touchRunHeartbeat,
    ensureDurableRunForJob,
    appendDurableRunStep,
    updateDurableRun,
    narrowDurableRunProgentPolicy,
    widenDurableRunProgentPolicyWithAuth,
    serializeDurableRunRow,
    getDurableRunContextGraph,
    getDurableRunFocusMemory,
    getDurableRunDtocPlaceholders,
    getDurableRunContextPilot,
    getDurableRunRacLineage,
    getDurableRunEvidenceChain,
    listDurableRuns,
    getDurableRun,
    cancelDurableRun,
    countActiveRunningRuns,
    reapOrphanedRunsAndDrainQueue,
    _reapOrphanedRunsAndDrainQueueOnce,
    enqueueOrStartWorkerJob,
  };
}
