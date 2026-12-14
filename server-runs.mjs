/**
 * Durable Agent Run, Event, Artifact & Runtime KV Store (Express SQLite backend).
 * Persists agent_runs, agent_run_steps, agent_run_events (unbounded cursor replay),
 * run_artifacts (>8 KB offloaded tool outputs), and runtime_kv_state (persisted cooldowns).
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_MAX_CONCURRENT_RUNS,
  DEFAULT_MAX_RUN_STEPS,
  DEFAULT_RUN_SLICE_ROUNDS,
  DEFAULT_STALE_HEARTBEAT_MS,
  RUN_EVENT_TYPES,
  canTransitionRunState,
  clampMaxRunSteps,
  clampSliceRounds,
  isPausedRunState,
  isRunStaleHeartbeat,
  isTerminalRunState,
  normalizeRunState,
  normalizeRunStepRecord,
  normalizeSandboxMode,
  selectRunnableQueueCandidates,
} from './web/lib/run-state-core.mjs';
import { sanitizeCheckpointTokens } from './web/lib/agent-runtime-core.mjs';

const VALID_RUN_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const VALID_ARTIFACT_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;

export function isValidAgentRunId(id = '') {
  return VALID_RUN_ID_RE.test(String(id || '').trim());
}

export function isValidRunArtifactId(id = '') {
  return VALID_ARTIFACT_ID_RE.test(String(id || '').trim());
}

function safeParseJson(raw, fallback) {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function createAgentRunStore({
  db = null,
  dbPath = '',
  maxRuns = 64,
  nowFn = () => Date.now(),
  coordinator = null,
} = {}) {
  let sqliteDb = db || null;
  if (!sqliteDb && dbPath) {
    if (dbPath !== ':memory:') {
      const dir = path.dirname(dbPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    }
    sqliteDb = new DatabaseSync(dbPath);
  }
  if (!sqliteDb) {
    sqliteDb = new DatabaseSync(':memory:');
  }

  sqliteDb.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS agent_runs (
      run_id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL DEFAULT '',
      thread_id TEXT NOT NULL DEFAULT '',
      workspace_id TEXT NOT NULL DEFAULT 'default',
      kind TEXT NOT NULL DEFAULT 'chat',
      status TEXT NOT NULL DEFAULT 'queued',
      sandbox_mode TEXT NOT NULL DEFAULT 'cloud_vm',
      model_used TEXT NOT NULL DEFAULT '',
      fallback_from TEXT NOT NULL DEFAULT '',
      current_step INTEGER NOT NULL DEFAULT 0,
      max_steps INTEGER NOT NULL DEFAULT 16,
      slice_rounds INTEGER NOT NULL DEFAULT 3,
      current_round INTEGER NOT NULL DEFAULT 0,
      text TEXT NOT NULL DEFAULT '',
      tool_calls_json TEXT NOT NULL DEFAULT '[]',
      added_sources_json TEXT NOT NULL DEFAULT '[]',
      pending_tool_json TEXT NOT NULL DEFAULT '',
      compaction_summary TEXT NOT NULL DEFAULT '',
      checkpoint_json TEXT NOT NULL DEFAULT '',
      queued_payload_json TEXT NOT NULL DEFAULT '',
      queue_seq INTEGER NOT NULL DEFAULT 0,
      heartbeat_ms INTEGER NOT NULL DEFAULT 0,
      error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agent_run_steps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      round INTEGER NOT NULL DEFAULT 0,
      kind TEXT NOT NULL DEFAULT 'step',
      tool_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'done',
      summary TEXT NOT NULL DEFAULT '',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      checkpoint_json TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_run_steps_run_seq ON agent_run_steps (run_id, seq);

    CREATE TABLE IF NOT EXISTS agent_run_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_run_events_run_seq ON agent_run_events (run_id, seq);

    CREATE TABLE IF NOT EXISTS run_artifacts (
      artifact_id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      tool_name TEXT NOT NULL DEFAULT '',
      round INTEGER NOT NULL DEFAULT 0,
      content TEXT NOT NULL,
      byte_length INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_run_artifacts_run ON run_artifacts (run_id);

    CREATE TABLE IF NOT EXISTS runtime_kv_state (
      kv_key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );
  `);

  // Safe schema migration for existing SQLite files created before harness upgrade
  const existingCols = new Set(
    sqliteDb.prepare('PRAGMA table_info(agent_runs)').all().map(c => c.name)
  );
  const alterCols = [
    ['fallback_from', "TEXT NOT NULL DEFAULT ''"],
    ['compaction_summary', "TEXT NOT NULL DEFAULT ''"],
    ['checkpoint_json', "TEXT NOT NULL DEFAULT ''"],
    ['queued_payload_json', "TEXT NOT NULL DEFAULT ''"],
    ['queue_seq', 'INTEGER NOT NULL DEFAULT 0'],
    ['heartbeat_ms', 'INTEGER NOT NULL DEFAULT 0'],
    ['actor_user_id', "TEXT NOT NULL DEFAULT ''"],
  ];
  for (const [col, def] of alterCols) {
    if (!existingCols.has(col)) {
      sqliteDb.exec(`ALTER TABLE agent_runs ADD COLUMN ${col} ${def}`);
    }
  }

  let queueSeqCounter = Number(
    sqliteDb.prepare('SELECT COALESCE(MAX(queue_seq), 0) AS m FROM agent_runs').get()?.m || 0
  );

  const listeners = new Map();

  const serializeRunRow = row => {
    if (!row) return null;
    const steps = sqliteDb
      .prepare('SELECT seq, round, kind, tool_name, status, summary, duration_ms, created_at FROM agent_run_steps WHERE run_id = ? ORDER BY seq ASC LIMIT 500')
      .all(row.run_id)
      .map(s =>
        normalizeRunStepRecord(
          {
            seq: s.seq,
            round: s.round,
            kind: s.kind,
            toolName: s.tool_name,
            status: s.status,
            summary: s.summary,
            durationMs: s.duration_ms,
            createdAt: s.created_at,
          },
          s.seq
        )
      );
    const artifactCount = Number(
      sqliteDb.prepare('SELECT COUNT(*) AS cnt FROM run_artifacts WHERE run_id = ?').get(row.run_id)?.cnt || 0
    );
    return {
      runId: row.run_id,
      jobId: row.job_id || '',
      threadId: row.thread_id || '',
      workspaceId: row.workspace_id || 'default',
      actorUserId: row.actor_user_id || '',
      kind: row.kind || 'chat',
      status: normalizeRunState(row.status),
      sandboxMode: normalizeSandboxMode(row.sandbox_mode),
      modelUsed: row.model_used || '',
      fallbackFrom: row.fallback_from || '',
      currentStep: Number(row.current_step || 0),
      maxSteps: Number(row.max_steps || DEFAULT_MAX_RUN_STEPS),
      sliceRounds: Number(row.slice_rounds || DEFAULT_RUN_SLICE_ROUNDS),
      currentRound: Number(row.current_round || 0),
      text: row.text || '',
      toolCalls: safeParseJson(row.tool_calls_json, []),
      addedSources: safeParseJson(row.added_sources_json, []),
      pendingToolAction: safeParseJson(row.pending_tool_json, null),
      compactionSummary: row.compaction_summary || '',
      checkpoint: safeParseJson(row.checkpoint_json, null),
      queuedPayload: safeParseJson(row.queued_payload_json, null),
      queueSeq: Number(row.queue_seq || 0),
      heartbeatMs: Number(row.heartbeat_ms || row.updated_at_ms || 0),
      artifactCount,
      error: row.error || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      steps,
    };
  };

  const emitEvent = (runId, evt) => {
    const subs = listeners.get(runId);
    if (subs && subs.size) {
      for (const cb of subs) {
        try {
          cb(evt);
        } catch {}
      }
    }
    if (coordinator && typeof coordinator.publish === 'function') {
      coordinator.publish(`run:${runId}:events`, evt).catch(() => {});
    }
  };

  const appendRunEvent = (runId, eventType, payload = {}) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    const maxRow = sqliteDb
      .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM agent_run_events WHERE run_id = ?')
      .get(id);
    const nextSeq = Number(maxRow?.max_seq || 0) + 1;
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const cleanType = String(eventType || 'run_state');
    const eventObj = {
      ...payload,
      type: cleanType,
      eventType: cleanType,
      eventSeq: nextSeq,
      seq: payload.seq !== undefined ? payload.seq : nextSeq,
      runId: id,
      createdAt: payload.createdAt || iso,
    };
    sqliteDb
      .prepare('INSERT INTO agent_run_events (run_id, seq, event_type, payload_json, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, nextSeq, cleanType, JSON.stringify(eventObj), iso);
    emitEvent(id, eventObj);
    return { ...eventObj, seq: nextSeq };
  };

  const pruneOldRuns = () => {
    const cap = Math.max(8, Math.min(200, Number(maxRuns) || 64));
    try {
      // Never delete active, queued, or paused runs during capacity pruning.
      const totalRow = sqliteDb.prepare('SELECT COUNT(*) AS cnt FROM agent_runs').get();
      const total = Number(totalRow?.cnt || 0);
      if (total <= cap) return;
      const excess = total - cap;
      const victims = sqliteDb
        .prepare(
          `SELECT run_id FROM agent_runs
           WHERE status IN ('completed', 'failed', 'cancelled', 'done', 'error')
           ORDER BY updated_at_ms ASC
           LIMIT ?`
        )
        .all(excess);
      if (!victims.length) return;
      const delRun = sqliteDb.prepare('DELETE FROM agent_runs WHERE run_id = ?');
      const delSteps = sqliteDb.prepare('DELETE FROM agent_run_steps WHERE run_id = ?');
      const delEvents = sqliteDb.prepare('DELETE FROM agent_run_events WHERE run_id = ?');
      const delArts = sqliteDb.prepare('DELETE FROM run_artifacts WHERE run_id = ?');
      for (const v of victims) {
        delSteps.run(v.run_id);
        delEvents.run(v.run_id);
        delArts.run(v.run_id);
        delRun.run(v.run_id);
      }
    } catch {}
  };

  const createRun = ({
    runId = '',
    jobId = '',
    threadId = '',
    workspaceId = 'default',
    actorUserId = '',
    kind = 'chat',
    sandboxMode = 'cloud_vm',
    modelUsed = '',
    fallbackFrom = '',
    status = 'running',
    maxSteps = DEFAULT_MAX_RUN_STEPS,
    sliceRounds = DEFAULT_RUN_SLICE_ROUNDS,
    compactionSummary = '',
    checkpoint = null,
    queuedPayload = null,
  } = {}) => {
    pruneOldRuns();
    const id = isValidAgentRunId(runId)
      ? runId.trim()
      : `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const cleanMax = clampMaxRunSteps(maxSteps);
    const cleanSlice = clampSliceRounds(sliceRounds);
    const cleanMode = normalizeSandboxMode(sandboxMode);
    const cleanStatus = normalizeRunState(status || 'running');
    const assignedQueueSeq = cleanStatus === 'queued' ? ++queueSeqCounter : 0;
    const cpJson = checkpoint && typeof checkpoint === 'object' ? JSON.stringify(sanitizeCheckpointTokens(checkpoint)) : '';
    const queuedJson = queuedPayload && typeof queuedPayload === 'object' ? JSON.stringify(sanitizeCheckpointTokens(queuedPayload)) : '';

    sqliteDb
      .prepare(
        `INSERT INTO agent_runs (
          run_id, job_id, thread_id, workspace_id, actor_user_id, kind, status, sandbox_mode,
          model_used, fallback_from, current_step, max_steps, slice_rounds, current_round,
          text, tool_calls_json, added_sources_json, pending_tool_json,
          compaction_summary, checkpoint_json, queued_payload_json, queue_seq, heartbeat_ms,
          error, created_at, updated_at, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, '', '[]', '[]', '', ?, ?, ?, ?, ?, '', ?, ?, ?)
        ON CONFLICT(run_id) DO UPDATE SET
          status = excluded.status,
          heartbeat_ms = excluded.heartbeat_ms,
          updated_at = excluded.updated_at,
          updated_at_ms = excluded.updated_at_ms`
      )
      .run(
        id,
        String(jobId || '').slice(0, 64),
        String(threadId || '').slice(0, 80),
        String(workspaceId || 'default').slice(0, 48),
        String(actorUserId || '').slice(0, 80),
        kind === 'synthesize' ? 'synthesize' : 'chat',
        cleanStatus,
        cleanMode,
        String(modelUsed || '').slice(0, 80),
        String(fallbackFrom || '').slice(0, 80),
        cleanMax,
        cleanSlice,
        String(compactionSummary || '').slice(0, 32_000),
        cpJson,
        queuedJson,
        assignedQueueSeq,
        nowMs,
        iso,
        iso,
        nowMs
      );
    const run = getRun(id);
    const evtType = cleanStatus === 'queued' ? RUN_EVENT_TYPES.QUEUED : RUN_EVENT_TYPES.CREATED;
    appendRunEvent(id, evtType, { seq: 0, status: cleanStatus, run });
    return run;
  };

  const getRun = runId => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    const row = sqliteDb.prepare('SELECT * FROM agent_runs WHERE run_id = ?').get(id);
    return serializeRunRow(row);
  };

  const listRuns = ({ limit = 24, status = '', workspaceId = '' } = {}) => {
    const cap = Math.max(1, Math.min(100, Number(limit) || 24));
    const cleanStatus = status ? normalizeRunState(status) : '';
    const cleanWs = String(workspaceId || '').trim();
    let rows;
    if (cleanWs && cleanStatus) {
      rows = sqliteDb
        .prepare('SELECT * FROM agent_runs WHERE workspace_id = ? AND status = ? ORDER BY updated_at_ms DESC LIMIT ?')
        .all(cleanWs, cleanStatus, cap);
    } else if (cleanWs) {
      rows = sqliteDb
        .prepare('SELECT * FROM agent_runs WHERE workspace_id = ? ORDER BY updated_at_ms DESC LIMIT ?')
        .all(cleanWs, cap);
    } else if (cleanStatus) {
      rows = sqliteDb
        .prepare('SELECT * FROM agent_runs WHERE status = ? ORDER BY updated_at_ms DESC LIMIT ?')
        .all(cleanStatus, cap);
    } else {
      rows = sqliteDb
        .prepare('SELECT * FROM agent_runs ORDER BY updated_at_ms DESC LIMIT ?')
        .all(cap);
    }
    return rows.map(serializeRunRow);
  };

  const appendStep = (runId, stepData = {}) => {
    const id = String(runId || '').trim();
    const row = sqliteDb.prepare('SELECT * FROM agent_runs WHERE run_id = ?').get(id);
    if (!row) return null;
    const maxRow = sqliteDb
      .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM agent_run_steps WHERE run_id = ?')
      .get(id);
    const nextSeq = Number(maxRow?.max_seq || 0) + 1;
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const norm = normalizeRunStepRecord({ ...stepData, seq: nextSeq, createdAt: iso }, nextSeq);
    sqliteDb
      .prepare(
        `INSERT INTO agent_run_steps (run_id, seq, round, kind, tool_name, status, summary, duration_ms, checkpoint_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        norm.seq,
        norm.round,
        norm.kind,
        norm.toolName,
        norm.status,
        norm.summary,
        norm.durationMs,
        stepData.checkpoint ? JSON.stringify(sanitizeCheckpointTokens(stepData.checkpoint)).slice(0, 120_000) : '',
        norm.createdAt
      );
    sqliteDb
      .prepare('UPDATE agent_runs SET current_step = ?, current_round = ?, heartbeat_ms = ?, updated_at = ?, updated_at_ms = ? WHERE run_id = ?')
      .run(norm.seq, Math.max(Number(row.current_round || 0), norm.round), nowMs, iso, nowMs, id);
    const eventType = String(stepData.eventType || RUN_EVENT_TYPES.STEP);
    appendRunEvent(id, eventType, { seq: norm.seq, step: norm, runId: id });
    return norm;
  };

  const updateRunState = (runId, nextState, patch = {}) => {
    const id = String(runId || '').trim();
    const row = sqliteDb.prepare('SELECT * FROM agent_runs WHERE run_id = ?').get(id);
    if (!row) return null;
    const targetState = normalizeRunState(nextState || row.status);
    if (!canTransitionRunState(row.status, targetState) && row.status !== targetState) {
      return serializeRunRow(row);
    }
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const modelUsed = patch.modelUsed !== undefined ? String(patch.modelUsed || '').slice(0, 80) : row.model_used;
    const fallbackFrom = patch.fallbackFrom !== undefined ? String(patch.fallbackFrom || '').slice(0, 80) : row.fallback_from;
    const currentRound = patch.currentRound !== undefined ? Number(patch.currentRound || 0) : Number(row.current_round || 0);
    const text = patch.text !== undefined ? String(patch.text || '').slice(0, 240_000) : row.text;
    const toolCallsJson = patch.toolCalls !== undefined ? JSON.stringify(patch.toolCalls || []) : row.tool_calls_json;
    const sourcesJson = patch.addedSources !== undefined ? JSON.stringify(patch.addedSources || []) : row.added_sources_json;
    const pendingJson = patch.pendingToolAction !== undefined
      ? (patch.pendingToolAction ? JSON.stringify(sanitizeCheckpointTokens(patch.pendingToolAction)) : '')
      : row.pending_tool_json;
    const compactionSummary = patch.compactionSummary !== undefined
      ? String(patch.compactionSummary || '').slice(0, 32_000)
      : row.compaction_summary;
    const checkpointJson = patch.checkpoint !== undefined
      ? (patch.checkpoint ? JSON.stringify(sanitizeCheckpointTokens(patch.checkpoint)) : '')
      : row.checkpoint_json;
    const queuedPayloadJson = patch.queuedPayload !== undefined
      ? (patch.queuedPayload ? JSON.stringify(sanitizeCheckpointTokens(patch.queuedPayload)) : '')
      : row.queued_payload_json;
    const heartbeatMs = targetState === 'running' ? nowMs : Number(row.heartbeat_ms || nowMs);
    const error = patch.error !== undefined ? String(patch.error || '').slice(0, 1200) : row.error;

    sqliteDb
      .prepare(
        `UPDATE agent_runs
         SET status = ?, model_used = ?, fallback_from = ?, current_round = ?, text = ?, tool_calls_json = ?,
             added_sources_json = ?, pending_tool_json = ?, compaction_summary = ?, checkpoint_json = ?,
             queued_payload_json = ?, heartbeat_ms = ?, error = ?, updated_at = ?, updated_at_ms = ?
         WHERE run_id = ?`
      )
      .run(
        targetState,
        modelUsed,
        fallbackFrom,
        currentRound,
        text,
        toolCallsJson,
        sourcesJson,
        pendingJson,
        compactionSummary,
        checkpointJson,
        queuedPayloadJson,
        heartbeatMs,
        error,
        iso,
        nowMs,
        id
      );

    const updated = getRun(id);
    appendRunEvent(
      id,
      isTerminalRunState(targetState) ? RUN_EVENT_TYPES.SETTLED : RUN_EVENT_TYPES.STATE,
      {
        seq: updated?.currentStep || 0,
        status: targetState,
        run: updated,
      }
    );
    return updated;
  };

  const touchHeartbeat = (runId, ts = nowFn()) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return;
    try {
      sqliteDb
        .prepare("UPDATE agent_runs SET heartbeat_ms = ?, updated_at_ms = ?, updated_at = ? WHERE run_id = ? AND status = 'running'")
        .run(ts, ts, new Date(ts).toISOString(), id);
    } catch {}
  };

  const countActiveRunningRuns = ({ workspaceId = '' } = {}) => {
    try {
      const cleanWs = String(workspaceId || '').trim();
      const row = cleanWs
        ? sqliteDb.prepare("SELECT COUNT(*) AS cnt FROM agent_runs WHERE workspace_id = ? AND status = 'running'").get(cleanWs)
        : sqliteDb.prepare("SELECT COUNT(*) AS cnt FROM agent_runs WHERE status = 'running'").get();
      return Number(row?.cnt || 0);
    } catch {
      return 0;
    }
  };

  const reapStaleRuns = ({
    staleMs = DEFAULT_STALE_HEARTBEAT_MS,
    forceOrphaned = false,
    isInMemoryActiveFn = null,
  } = {}) => {
    const nowMs = nowFn();
    const rows = sqliteDb
      .prepare("SELECT * FROM agent_runs WHERE status = 'running' ORDER BY updated_at_ms ASC LIMIT 100")
      .all();
    const reaped = [];
    for (const row of rows) {
      if (isInMemoryActiveFn && isInMemoryActiveFn(row)) continue;
      const stale = forceOrphaned || isRunStaleHeartbeat({
        status: 'running',
        heartbeatMs: Number(row.heartbeat_ms || row.updated_at_ms || 0),
        nowMs,
        staleMs,
      });
      if (!stale) continue;
      const cp = safeParseJson(row.checkpoint_json, null);
      if (cp && typeof cp === 'object' && Array.isArray(cp.loopContents)) {
        appendStep(row.run_id, {
          round: Number(row.current_round || 0),
          kind: 'reaper',
          toolName: 'crash_recovery',
          status: 'paused_resumable',
          summary: 'Recovered interrupted run from last checkpoint; queued for auto-resume.',
        });
        const updated = updateRunState(row.run_id, 'paused_resumable', {
          error: 'Interrupted prior to completion; resumable from last checkpoint.',
          pendingToolAction: null,
        });
        if (updated) reaped.push(updated);
      } else {
        appendStep(row.run_id, {
          round: Number(row.current_round || 0),
          kind: 'reaper',
          toolName: 'crash_recovery',
          status: 'failed',
          summary: 'Interrupted before any round checkpoint could be persisted.',
        });
        const updated = updateRunState(row.run_id, 'failed', {
          error: 'Interrupted before any round checkpoint was saved.',
          pendingToolAction: null,
        });
        if (updated) reaped.push(updated);
      }
    }
    return {
      reaped,
      resumableRuns: reaped.filter(r => r.status === 'paused_resumable'),
    };
  };

  const selectNextRunnable = ({ maxConcurrent = DEFAULT_MAX_CONCURRENT_RUNS } = {}) => {
    const candidateRows = sqliteDb
      .prepare(
        `SELECT * FROM agent_runs
         WHERE status IN ('running', 'paused_resumable', 'queued')
         ORDER BY queue_seq ASC, updated_at_ms ASC
         LIMIT 100`
      )
      .all();
    const serialized = candidateRows.map(serializeRunRow).filter(Boolean);
    return selectRunnableQueueCandidates(serialized, { maxConcurrent });
  };

  const saveArtifact = ({
    artifactId = '',
    runId = '',
    toolName = '',
    round = 0,
    content = '',
  } = {}) => {
    const id = isValidRunArtifactId(artifactId)
      ? String(artifactId).trim()
      : `art-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const cleanRunId = String(runId || '').trim();
    const body = String(content ?? '');
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    sqliteDb
      .prepare(
        `INSERT INTO run_artifacts (artifact_id, run_id, tool_name, round, content, byte_length, created_at, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(artifact_id) DO UPDATE SET
           content = excluded.content,
           byte_length = excluded.byte_length,
           updated_at_ms = excluded.updated_at_ms`
      )
      .run(
        id,
        cleanRunId,
        String(toolName || '').slice(0, 120),
        Math.max(0, Number(round) || 0),
        body,
        Buffer.byteLength(body, 'utf8'),
        iso,
        nowMs
      );
    return {
      ok: true,
      artifactId: id,
      runId: cleanRunId,
      toolName: String(toolName || '').slice(0, 120),
      round: Math.max(0, Number(round) || 0),
      byteLength: Buffer.byteLength(body, 'utf8'),
      createdAt: iso,
    };
  };

  const getArtifact = (artifactId, { runId = '', offsetChars = 0, maxChars = 12_000 } = {}) => {
    const id = String(artifactId || '').trim();
    if (!isValidRunArtifactId(id)) {
      return { ok: false, error: 'Invalid artifactId format.' };
    }
    const row = runId
      ? sqliteDb.prepare('SELECT * FROM run_artifacts WHERE artifact_id = ? AND run_id = ?').get(id, String(runId).trim())
      : sqliteDb.prepare('SELECT * FROM run_artifacts WHERE artifact_id = ?').get(id);
    if (!row) {
      return { ok: false, error: `Artifact "${id}" not found.` };
    }
    const full = String(row.content || '');
    const start = Math.max(0, Number(offsetChars) || 0);
    const limit = Math.max(256, Math.min(32_000, Number(maxChars) || 12_000));
    const slice = full.slice(start, start + limit);
    const nextOffsetChars = start + slice.length;
    return {
      ok: true,
      artifactId: row.artifact_id,
      runId: row.run_id,
      toolName: row.tool_name || '',
      round: Number(row.round || 0),
      totalBytes: Number(row.byte_length || full.length),
      totalChars: full.length,
      offsetChars: start,
      returnedChars: slice.length,
      hasMore: nextOffsetChars < full.length,
      nextOffsetChars: nextOffsetChars < full.length ? nextOffsetChars : null,
      content: slice,
      createdAt: row.created_at,
    };
  };

  const listArtifacts = runId => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return [];
    const rows = sqliteDb
      .prepare('SELECT artifact_id, run_id, tool_name, round, byte_length, created_at FROM run_artifacts WHERE run_id = ? ORDER BY updated_at_ms ASC')
      .all(id);
    return rows.map(r => ({
      artifactId: r.artifact_id,
      runId: r.run_id,
      toolName: r.tool_name || '',
      round: Number(r.round || 0),
      byteLength: Number(r.byte_length || 0),
      createdAt: r.created_at,
    }));
  };

  const getRuntimeKv = kvKey => {
    const key = String(kvKey || '').trim();
    if (!key) return null;
    try {
      const row = sqliteDb.prepare('SELECT value_json FROM runtime_kv_state WHERE kv_key = ?').get(key);
      return row?.value_json ? safeParseJson(row.value_json, null) : null;
    } catch {
      return null;
    }
  };

  const setRuntimeKv = (kvKey, valueObj) => {
    const key = String(kvKey || '').trim();
    if (!key) return;
    try {
      sqliteDb
        .prepare(
          `INSERT INTO runtime_kv_state (kv_key, value_json, updated_at_ms)
           VALUES (?, ?, ?)
           ON CONFLICT(kv_key) DO UPDATE SET
             value_json = excluded.value_json,
             updated_at_ms = excluded.updated_at_ms`
        )
        .run(key, JSON.stringify(valueObj ?? null), nowFn());
    } catch {}
  };

  const getEventsAfter = (runId, afterSeq = 0, { limit = 500 } = {}) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return [];
    const minSeq = Math.max(0, Number(afterSeq) || 0);
    const cap = Math.max(1, Math.min(1000, Number(limit) || 500));
    const rows = sqliteDb
      .prepare('SELECT seq, round, kind, tool_name, status, summary, duration_ms, created_at FROM agent_run_steps WHERE run_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?')
      .all(id, minSeq, cap);
    return rows.map(s => ({
      type: 'run_step',
      seq: Number(s.seq),
      runId: id,
      step: normalizeRunStepRecord(
        {
          seq: s.seq,
          round: s.round,
          kind: s.kind,
          toolName: s.tool_name,
          status: s.status,
          summary: s.summary,
          durationMs: s.duration_ms,
          createdAt: s.created_at,
        },
        s.seq
      ),
    }));
  };

  const getRunEvents = (runId, { afterSeq = 0, limit = 200 } = {}) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return { events: [], nextAfterSeq: 0, hasMore: false };
    const minSeq = Math.max(0, Number(afterSeq) || 0);
    const cap = Math.max(1, Math.min(1000, Number(limit) || 200));
    const rows = sqliteDb
      .prepare('SELECT seq, event_type, payload_json, created_at FROM agent_run_events WHERE run_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?')
      .all(id, minSeq, cap + 1);
    const hasMore = rows.length > cap;
    const sliced = hasMore ? rows.slice(0, cap) : rows;
    const events = sliced.map(r => {
      const parsed = safeParseJson(r.payload_json, {});
      return {
        ...parsed,
        seq: Number(r.seq),
        eventSeq: Number(r.seq),
        type: r.event_type || parsed.type || 'run_state',
        runId: id,
        createdAt: r.created_at || parsed.createdAt || '',
      };
    });
    const nextAfterSeq = events.length ? events[events.length - 1].seq : minSeq;
    return { events, nextAfterSeq, hasMore };
  };

  const cancelRun = runId => {
    const run = getRun(runId);
    if (!run || isTerminalRunState(run.status)) return run;
    appendStep(run.runId, {
      kind: 'system',
      round: run.currentRound,
      toolName: 'cancel',
      status: 'cancelled',
      summary: 'Run cancelled by user.',
    });
    return updateRunState(run.runId, 'cancelled', { pendingToolAction: null, queuedPayload: null });
  };

  const subscribe = (runId, listener) => {
    const id = String(runId || '').trim();
    if (!listeners.has(id)) listeners.set(id, new Set());
    listeners.get(id).add(listener);
    let remoteUnsub = null;
    let disposed = false;
    if (coordinator && coordinator.isDistributed && typeof coordinator.subscribe === 'function') {
      coordinator
        .subscribe(`run:${id}:events`, evt => {
          if (!disposed && evt && typeof evt === 'object') {
            try { listener(evt); } catch {}
          }
        })
        .then(fn => {
          if (disposed) {
            fn().catch(() => {});
          } else {
            remoteUnsub = fn;
          }
        })
        .catch(() => {});
    }
    return () => {
      disposed = true;
      const set = listeners.get(id);
      if (set) {
        set.delete(listener);
        if (set.size === 0) listeners.delete(id);
      }
      if (remoteUnsub) remoteUnsub().catch(() => {});
    };
  };

  const close = () => {
    if (!db && sqliteDb) {
      try { sqliteDb.close(); } catch {}
    }
  };

  return {
    createRun,
    getRun,
    listRuns,
    appendStep,
    appendRunEvent,
    updateRunState,
    touchHeartbeat,
    countActiveRunningRuns,
    reapStaleRuns,
    selectNextRunnable,
    saveArtifact,
    getArtifact,
    listArtifacts,
    getRuntimeKv,
    setRuntimeKv,
    getEventsAfter,
    getRunEvents,
    cancelRun,
    subscribe,
    isPausedRunState,
    close,
  };
}
