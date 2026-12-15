/**
 * server-runs.mjs
 *
 * Persistent durability layer for Agent Runs, Steps, Events, Artifacts, and Runtime KV.
 * Supports SQLite (local/single-node cache & fallback), PostgreSQL (multi-replica shared state),
 * Redis coordinator event pub/sub, and S3/B2 tenant object storage for large run artifacts.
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
import { convertQuestionPlaceholdersToDollar } from './server-postgres.mjs';

const VALID_RUN_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const VALID_ARTIFACT_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;

export function isValidAgentRunId(id = '') {
  return VALID_RUN_ID_RE.test(String(id || '').trim());
}

export function isValidRunArtifactId(id = '') {
  return VALID_ARTIFACT_ID_RE.test(String(id || '').trim());
}

function safeParseJson(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function createAgentRunStore({
  db = null,
  dbPath = '',
  maxRuns = null,
  nowFn = () => Date.now(),
  coordinator = null,
  pgPool = null,
  tenantDb = null,
  objectStore = null,
} = {}) {
  const hasPg = Boolean(
    (pgPool && typeof pgPool.query === 'function') ||
    (tenantDb && tenantDb.mode === 'postgres')
  );
  const effectiveMaxRuns = maxRuns !== null && maxRuns !== undefined
    ? Math.max(8, Math.min(50_000, Number(maxRuns) || 64))
    : (hasPg ? Math.max(200, Math.min(50_000, Number(process.env.AIKB_MAX_RUNS || 2000) || 2000)) : 64);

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
      actor_user_id TEXT NOT NULL DEFAULT '',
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
      kind TEXT NOT NULL,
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
      workspace_id TEXT NOT NULL DEFAULT 'default',
      tool_name TEXT NOT NULL DEFAULT '',
      round INTEGER NOT NULL DEFAULT 0,
      content TEXT NOT NULL,
      object_key TEXT NOT NULL DEFAULT '',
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

  const existingCols = new Set(
    sqliteDb.prepare('PRAGMA table_info(agent_runs)').all().map(c => c.name)
  );
  for (const [col, def] of [
    ['fallback_from', "TEXT NOT NULL DEFAULT ''"],
    ['compaction_summary', "TEXT NOT NULL DEFAULT ''"],
    ['checkpoint_json', "TEXT NOT NULL DEFAULT ''"],
    ['queued_payload_json', "TEXT NOT NULL DEFAULT ''"],
    ['queue_seq', 'INTEGER NOT NULL DEFAULT 0'],
    ['heartbeat_ms', 'INTEGER NOT NULL DEFAULT 0'],
    ['actor_user_id', "TEXT NOT NULL DEFAULT ''"],
  ]) {
    if (!existingCols.has(col)) {
      sqliteDb.exec(`ALTER TABLE agent_runs ADD COLUMN ${col} ${def}`);
    }
  }

  const artCols = new Set(
    sqliteDb.prepare('PRAGMA table_info(run_artifacts)').all().map(c => c.name)
  );
  for (const [col, def] of [
    ['workspace_id', "TEXT NOT NULL DEFAULT 'default'"],
    ['object_key', "TEXT NOT NULL DEFAULT ''"],
  ]) {
    if (!artCols.has(col)) {
      sqliteDb.exec(`ALTER TABLE run_artifacts ADD COLUMN ${col} ${def}`);
    }
  }

  const pgQuery = async (sqlText, params = []) => {
    if (!hasPg) return [];
    if (tenantDb && tenantDb.mode === 'postgres') {
      return tenantDb.query(sqlText, params);
    }
    const res = await pgPool.query(convertQuestionPlaceholdersToDollar(sqlText), params);
    return res.rows || [];
  };

  const pgExec = async (sqlText, params = []) => {
    if (!hasPg) return { changes: 0 };
    if (tenantDb && tenantDb.mode === 'postgres') {
      return tenantDb.exec(sqlText, params);
    }
    const res = await pgPool.query(convertQuestionPlaceholdersToDollar(sqlText), params);
    return { changes: Number(res.rowCount || 0) };
  };

  const writeQueues = new Map();
  const enqueuePgWrite = (queueKey, fn) => {
    if (!hasPg) return Promise.resolve();
    const k = String(queueKey || '__global__');
    const prev = writeQueues.get(k) || Promise.resolve();
    const next = prev.then(fn, fn);
    const tracked = next.catch(() => {});
    writeQueues.set(k, tracked);
    tracked.finally(() => {
      if (writeQueues.get(k) === tracked) writeQueues.delete(k);
    });
    return next;
  };

  const flushPendingWrites = async () => {
    if (!hasPg) return;
    while (writeQueues.size > 0) {
      await Promise.allSettled(Array.from(writeQueues.values()));
    }
  };

  let queueSeqCounter = Number(
    sqliteDb.prepare('SELECT COALESCE(MAX(queue_seq), 0) AS m FROM agent_runs').get()?.m || 0
  );

  const listeners = new Map();

  const serializeRunRowFromRows = (row, stepRows = [], artifactCount = 0) => {
    if (!row) return null;
    const steps = (stepRows || []).map(s =>
      normalizeRunStepRecord(
        {
          seq: Number(s.seq),
          round: Number(s.round || 0),
          kind: s.kind,
          toolName: s.tool_name,
          status: s.status,
          summary: s.summary,
          durationMs: Number(s.duration_ms || 0),
          createdAt: s.created_at,
        },
        Number(s.seq)
      )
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
      artifactCount: Number(artifactCount || 0),
      error: row.error || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      steps,
    };
  };

  const serializeRunRow = row => {
    if (!row) return null;
    const steps = sqliteDb
      .prepare('SELECT seq, round, kind, tool_name, status, summary, duration_ms, created_at FROM agent_run_steps WHERE run_id = ? ORDER BY seq ASC LIMIT 500')
      .all(row.run_id);
    const artifactCount = Number(
      sqliteDb.prepare('SELECT COUNT(*) AS cnt FROM run_artifacts WHERE run_id = ?').get(row.run_id)?.cnt || 0
    );
    return serializeRunRowFromRows(row, steps, artifactCount);
  };

  const mirrorRunRowToSqlite = row => {
    if (!row) return;
    try {
      sqliteDb
        .prepare(
          `INSERT INTO agent_runs (
            run_id, job_id, thread_id, workspace_id, actor_user_id, kind, status, sandbox_mode,
            model_used, fallback_from, current_step, max_steps, slice_rounds, current_round,
            text, tool_calls_json, added_sources_json, pending_tool_json,
            compaction_summary, checkpoint_json, queued_payload_json, queue_seq, heartbeat_ms,
            error, created_at, updated_at, updated_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(run_id) DO UPDATE SET
            job_id = excluded.job_id,
            status = excluded.status,
            model_used = excluded.model_used,
            fallback_from = excluded.fallback_from,
            current_step = excluded.current_step,
            current_round = excluded.current_round,
            text = excluded.text,
            tool_calls_json = excluded.tool_calls_json,
            added_sources_json = excluded.added_sources_json,
            pending_tool_json = excluded.pending_tool_json,
            compaction_summary = excluded.compaction_summary,
            checkpoint_json = excluded.checkpoint_json,
            queued_payload_json = excluded.queued_payload_json,
            queue_seq = excluded.queue_seq,
            heartbeat_ms = excluded.heartbeat_ms,
            error = excluded.error,
            updated_at = excluded.updated_at,
            updated_at_ms = excluded.updated_at_ms`
        )
        .run(
          row.run_id,
          row.job_id || '',
          row.thread_id || '',
          row.workspace_id || 'default',
          row.actor_user_id || '',
          row.kind || 'chat',
          row.status || 'queued',
          row.sandbox_mode || 'cloud_vm',
          row.model_used || '',
          row.fallback_from || '',
          Number(row.current_step || 0),
          Number(row.max_steps || DEFAULT_MAX_RUN_STEPS),
          Number(row.slice_rounds || DEFAULT_RUN_SLICE_ROUNDS),
          Number(row.current_round || 0),
          row.text || '',
          typeof row.tool_calls_json === 'string' ? row.tool_calls_json : JSON.stringify(row.tool_calls_json || []),
          typeof row.added_sources_json === 'string' ? row.added_sources_json : JSON.stringify(row.added_sources_json || []),
          typeof row.pending_tool_json === 'string' ? row.pending_tool_json : JSON.stringify(row.pending_tool_json || ''),
          row.compaction_summary || '',
          typeof row.checkpoint_json === 'string' ? row.checkpoint_json : JSON.stringify(row.checkpoint_json || ''),
          typeof row.queued_payload_json === 'string' ? row.queued_payload_json : JSON.stringify(row.queued_payload_json || ''),
          Number(row.queue_seq || 0),
          Number(row.heartbeat_ms || 0),
          row.error || '',
          row.created_at || '',
          row.updated_at || '',
          Number(row.updated_at_ms || 0)
        );
    } catch {}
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
      coordinator.publish(`run:${runId}:events`, {
        ...evt,
        originReplicaId: coordinator.replicaId || '',
      }).catch(() => {});
    }
  };

  const writeEventToPg = async (id, nextSeq, cleanType, eventObj, iso) => {
    await pgExec(
      `INSERT INTO agent_run_events (run_id, seq, event_type, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      [id, nextSeq, cleanType, JSON.stringify(eventObj), iso]
    );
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
    if (hasPg) {
      void enqueuePgWrite(id, () => writeEventToPg(id, nextSeq, cleanType, eventObj, iso)).catch(() => {});
    }
    emitEvent(id, eventObj);
    return { ...eventObj, seq: nextSeq };
  };

  const appendRunEventAsync = async (runId, eventType, payload = {}) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    if (!hasPg) return appendRunEvent(id, eventType, payload);
    const rows = await pgQuery(
      'SELECT COALESCE(MAX(seq), 0) AS max_seq FROM agent_run_events WHERE run_id = ?',
      [id]
    );
    const nextSeq = Number(rows?.[0]?.max_seq || 0) + 1;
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
    await writeEventToPg(id, nextSeq, cleanType, eventObj, iso);
    try {
      sqliteDb
        .prepare('INSERT INTO agent_run_events (run_id, seq, event_type, payload_json, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, nextSeq, cleanType, JSON.stringify(eventObj), iso);
    } catch {}
    emitEvent(id, eventObj);
    return { ...eventObj, seq: nextSeq };
  };

  const pruneOldRuns = () => {
    const cap = hasPg ? effectiveMaxRuns : Math.max(8, Math.min(200, Number(effectiveMaxRuns) || 64));
    try {
      const totalRow = sqliteDb.prepare('SELECT COUNT(*) AS cnt FROM agent_runs').get();
      const total = Number(totalRow?.cnt || 0);
      if (total > cap) {
        const excess = total - cap;
        const victims = sqliteDb
          .prepare(
            `SELECT run_id FROM agent_runs
             WHERE status IN ('completed', 'failed', 'cancelled', 'done', 'error')
             ORDER BY updated_at_ms ASC
             LIMIT ?`
          )
          .all(excess);
        if (victims.length) {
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
          if (hasPg) {
            const ids = victims.map(v => v.run_id);
            void enqueuePgWrite('__prune__', async () => {
              for (const vid of ids) {
                await pgExec('DELETE FROM agent_runs WHERE run_id = ?', [vid]);
              }
            }).catch(() => {});
          }
        }
      }
    } catch {}
  };

  const buildRunInsertTuple = ({
    id,
    jobId = '',
    threadId = '',
    workspaceId = 'default',
    actorUserId = '',
    kind = 'chat',
    cleanStatus,
    cleanMode,
    modelUsed = '',
    fallbackFrom = '',
    cleanMax,
    cleanSlice,
    compactionSummary = '',
    cpJson = '',
    queuedJson = '',
    assignedQueueSeq,
    nowMs,
    iso,
  }) => [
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
    nowMs,
  ];

  const writeRunInsertToPg = async tuple => {
    await pgExec(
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
        updated_at_ms = excluded.updated_at_ms`,
      tuple
    );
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

    const tuple = buildRunInsertTuple({
      id,
      jobId,
      threadId,
      workspaceId,
      actorUserId,
      kind,
      cleanStatus,
      cleanMode,
      modelUsed,
      fallbackFrom,
      cleanMax,
      cleanSlice,
      compactionSummary,
      cpJson,
      queuedJson,
      assignedQueueSeq,
      nowMs,
      iso,
    });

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
      .run(...tuple);

    if (hasPg) {
      void enqueuePgWrite(id, () => writeRunInsertToPg(tuple)).catch(() => {});
    }

    const run = getRun(id);
    const evtType = cleanStatus === 'queued' ? RUN_EVENT_TYPES.QUEUED : RUN_EVENT_TYPES.CREATED;
    appendRunEvent(id, evtType, { seq: 0, status: cleanStatus, run });
    return run;
  };

  const createRunAsync = async (opts = {}) => {
    if (!hasPg) return createRun(opts);
    const id = isValidAgentRunId(opts.runId)
      ? String(opts.runId).trim()
      : `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const cleanMax = clampMaxRunSteps(opts.maxSteps ?? DEFAULT_MAX_RUN_STEPS);
    const cleanSlice = clampSliceRounds(opts.sliceRounds ?? DEFAULT_RUN_SLICE_ROUNDS);
    const cleanMode = normalizeSandboxMode(opts.sandboxMode || 'cloud_vm');
    const cleanStatus = normalizeRunState(opts.status || 'running');
    let assignedQueueSeq = 0;
    if (cleanStatus === 'queued') {
      const seqRow = await pgQuery('SELECT COALESCE(MAX(queue_seq), 0) AS m FROM agent_runs');
      queueSeqCounter = Math.max(queueSeqCounter, Number(seqRow?.[0]?.m || 0)) + 1;
      assignedQueueSeq = queueSeqCounter;
    }
    const cpJson = opts.checkpoint && typeof opts.checkpoint === 'object' ? JSON.stringify(sanitizeCheckpointTokens(opts.checkpoint)) : '';
    const queuedJson = opts.queuedPayload && typeof opts.queuedPayload === 'object' ? JSON.stringify(sanitizeCheckpointTokens(opts.queuedPayload)) : '';

    const tuple = buildRunInsertTuple({
      id,
      jobId: opts.jobId,
      threadId: opts.threadId,
      workspaceId: opts.workspaceId,
      actorUserId: opts.actorUserId,
      kind: opts.kind,
      cleanStatus,
      cleanMode,
      modelUsed: opts.modelUsed,
      fallbackFrom: opts.fallbackFrom,
      cleanMax,
      cleanSlice,
      compactionSummary: opts.compactionSummary,
      cpJson,
      queuedJson,
      assignedQueueSeq,
      nowMs,
      iso,
    });

    await writeRunInsertToPg(tuple);
    const run = await getRunAsync(id);
    const evtType = cleanStatus === 'queued' ? RUN_EVENT_TYPES.QUEUED : RUN_EVENT_TYPES.CREATED;
    await appendRunEventAsync(id, evtType, { seq: 0, status: cleanStatus, run });
    return run;
  };

  const getRun = runId => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    const row = sqliteDb.prepare('SELECT * FROM agent_runs WHERE run_id = ?').get(id);
    return serializeRunRow(row);
  };

  const getRunAsync = async runId => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    if (!hasPg) return getRun(id);
    const rows = await pgQuery('SELECT * FROM agent_runs WHERE run_id = ?', [id]);
    const row = rows?.[0];
    if (!row) return null;
    const stepRows = await pgQuery(
      'SELECT seq, round, kind, tool_name, status, summary, duration_ms, created_at FROM agent_run_steps WHERE run_id = ? ORDER BY seq ASC LIMIT 500',
      [id]
    );
    const artCntRows = await pgQuery(
      'SELECT COUNT(*) AS cnt FROM run_artifacts WHERE run_id = ?',
      [id]
    );
    mirrorRunRowToSqlite(row);
    return serializeRunRowFromRows(row, stepRows, Number(artCntRows?.[0]?.cnt || 0));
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

  const listRunsAsync = async ({ limit = 24, status = '', workspaceId = '' } = {}) => {
    if (!hasPg) return listRuns({ limit, status, workspaceId });
    const cap = Math.max(1, Math.min(100, Number(limit) || 24));
    const cleanStatus = status ? normalizeRunState(status) : '';
    const cleanWs = String(workspaceId || '').trim();
    let rows;
    if (cleanWs && cleanStatus) {
      rows = await pgQuery(
        'SELECT * FROM agent_runs WHERE workspace_id = ? AND status = ? ORDER BY updated_at_ms DESC LIMIT ?',
        [cleanWs, cleanStatus, cap]
      );
    } else if (cleanWs) {
      rows = await pgQuery(
        'SELECT * FROM agent_runs WHERE workspace_id = ? ORDER BY updated_at_ms DESC LIMIT ?',
        [cleanWs, cap]
      );
    } else if (cleanStatus) {
      rows = await pgQuery(
        'SELECT * FROM agent_runs WHERE status = ? ORDER BY updated_at_ms DESC LIMIT ?',
        [cleanStatus, cap]
      );
    } else {
      rows = await pgQuery(
        'SELECT * FROM agent_runs ORDER BY updated_at_ms DESC LIMIT ?',
        [cap]
      );
    }
    const out = [];
    for (const r of rows) {
      const stepRows = await pgQuery(
        'SELECT seq, round, kind, tool_name, status, summary, duration_ms, created_at FROM agent_run_steps WHERE run_id = ? ORDER BY seq ASC LIMIT 500',
        [r.run_id]
      );
      const artCntRows = await pgQuery(
        'SELECT COUNT(*) AS cnt FROM run_artifacts WHERE run_id = ?',
        [r.run_id]
      );
      out.push(serializeRunRowFromRows(r, stepRows, Number(artCntRows?.[0]?.cnt || 0)));
    }
    return out;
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
    const cpStr = stepData.checkpoint ? JSON.stringify(sanitizeCheckpointTokens(stepData.checkpoint)).slice(0, 120_000) : '';
    const nextRound = Math.max(Number(row.current_round || 0), norm.round);

    sqliteDb
      .prepare(
        `INSERT INTO agent_run_steps (run_id, seq, round, kind, tool_name, status, summary, duration_ms, checkpoint_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, norm.seq, norm.round, norm.kind, norm.toolName, norm.status, norm.summary, norm.durationMs, cpStr, norm.createdAt);
    sqliteDb
      .prepare('UPDATE agent_runs SET current_step = ?, current_round = ?, heartbeat_ms = ?, updated_at = ?, updated_at_ms = ? WHERE run_id = ?')
      .run(norm.seq, nextRound, nowMs, iso, nowMs, id);

    if (hasPg) {
      void enqueuePgWrite(id, async () => {
        await pgExec(
          `INSERT INTO agent_run_steps (run_id, workspace_id, seq, round, kind, tool_name, status, summary, duration_ms, checkpoint_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, String(row.workspace_id || 'default'), norm.seq, norm.round, norm.kind, norm.toolName, norm.status, norm.summary, norm.durationMs, cpStr, norm.createdAt]
        );
        await pgExec(
          'UPDATE agent_runs SET current_step = ?, current_round = ?, heartbeat_ms = ?, updated_at = ?, updated_at_ms = ? WHERE run_id = ?',
          [norm.seq, nextRound, nowMs, iso, nowMs, id]
        );
      }).catch(() => {});
    }

    const eventType = String(stepData.eventType || RUN_EVENT_TYPES.STEP);
    appendRunEvent(id, eventType, { seq: norm.seq, step: norm, runId: id });
    return norm;
  };

  const appendStepAsync = async (runId, stepData = {}) => {
    const id = String(runId || '').trim();
    if (!hasPg) return appendStep(id, stepData);
    const rows = await pgQuery('SELECT * FROM agent_runs WHERE run_id = ?', [id]);
    const row = rows?.[0];
    if (!row) return null;
    const maxRows = await pgQuery(
      'SELECT COALESCE(MAX(seq), 0) AS max_seq FROM agent_run_steps WHERE run_id = ?',
      [id]
    );
    const nextSeq = Number(maxRows?.[0]?.max_seq || 0) + 1;
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const norm = normalizeRunStepRecord({ ...stepData, seq: nextSeq, createdAt: iso }, nextSeq);
    const cpStr = stepData.checkpoint ? JSON.stringify(sanitizeCheckpointTokens(stepData.checkpoint)).slice(0, 120_000) : '';
    const nextRound = Math.max(Number(row.current_round || 0), norm.round);

    await pgExec(
      `INSERT INTO agent_run_steps (run_id, workspace_id, seq, round, kind, tool_name, status, summary, duration_ms, checkpoint_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, String(row.workspace_id || 'default'), norm.seq, norm.round, norm.kind, norm.toolName, norm.status, norm.summary, norm.durationMs, cpStr, norm.createdAt]
    );
    await pgExec(
      'UPDATE agent_runs SET current_step = ?, current_round = ?, heartbeat_ms = ?, updated_at = ?, updated_at_ms = ? WHERE run_id = ?',
      [norm.seq, nextRound, nowMs, iso, nowMs, id]
    );
    try {
      mirrorRunRowToSqlite({ ...row, current_step: norm.seq, current_round: nextRound, heartbeat_ms: nowMs, updated_at: iso, updated_at_ms: nowMs });
      sqliteDb
        .prepare(
          `INSERT INTO agent_run_steps (run_id, seq, round, kind, tool_name, status, summary, duration_ms, checkpoint_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, norm.seq, norm.round, norm.kind, norm.toolName, norm.status, norm.summary, norm.durationMs, cpStr, norm.createdAt);
    } catch {}
    const eventType = String(stepData.eventType || RUN_EVENT_TYPES.STEP);
    await appendRunEventAsync(id, eventType, { seq: norm.seq, step: norm, runId: id });
    return norm;
  };

  const applyRunStateUpdateFields = (row, nextState, patch = {}) => {
    const targetState = normalizeRunState(nextState || row.status);
    if (!canTransitionRunState(row.status, targetState) && row.status !== targetState) {
      return { skip: true };
    }
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const modelUsed = patch.modelUsed !== undefined ? String(patch.modelUsed || '').slice(0, 80) : (row.model_used || '');
    const fallbackFrom = patch.fallbackFrom !== undefined ? String(patch.fallbackFrom || '').slice(0, 80) : (row.fallback_from || '');
    const currentRound = patch.currentRound !== undefined ? Number(patch.currentRound || 0) : Number(row.current_round || 0);
    const text = patch.text !== undefined ? String(patch.text || '').slice(0, 240_000) : (row.text || '');
    const toolCallsJson = patch.toolCalls !== undefined
      ? JSON.stringify(patch.toolCalls || [])
      : (typeof row.tool_calls_json === 'string' ? row.tool_calls_json : JSON.stringify(row.tool_calls_json || []));
    const sourcesJson = patch.addedSources !== undefined
      ? JSON.stringify(patch.addedSources || [])
      : (typeof row.added_sources_json === 'string' ? row.added_sources_json : JSON.stringify(row.added_sources_json || []));
    const pendingJson = patch.pendingToolAction !== undefined
      ? (patch.pendingToolAction ? JSON.stringify(sanitizeCheckpointTokens(patch.pendingToolAction)) : '')
      : (typeof row.pending_tool_json === 'string' ? row.pending_tool_json : JSON.stringify(row.pending_tool_json || ''));
    const compactionSummary = patch.compactionSummary !== undefined
      ? String(patch.compactionSummary || '').slice(0, 32_000)
      : (row.compaction_summary || '');
    const checkpointJson = patch.checkpoint !== undefined
      ? (patch.checkpoint ? JSON.stringify(sanitizeCheckpointTokens(patch.checkpoint)) : '')
      : (typeof row.checkpoint_json === 'string' ? row.checkpoint_json : JSON.stringify(row.checkpoint_json || ''));
    const queuedPayloadJson = patch.queuedPayload !== undefined
      ? (patch.queuedPayload ? JSON.stringify(sanitizeCheckpointTokens(patch.queuedPayload)) : '')
      : (typeof row.queued_payload_json === 'string' ? row.queued_payload_json : JSON.stringify(row.queued_payload_json || ''));
    const heartbeatMs = targetState === 'running' ? nowMs : Number(row.heartbeat_ms || nowMs);
    const error = patch.error !== undefined ? String(patch.error || '').slice(0, 1200) : (row.error || '');
    return {
      skip: false,
      targetState,
      params: [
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
      ],
    };
  };

  const UPDATE_RUN_SQL = `UPDATE agent_runs
    SET status = ?, model_used = ?, fallback_from = ?, current_round = ?, text = ?, tool_calls_json = ?,
        added_sources_json = ?, pending_tool_json = ?, compaction_summary = ?, checkpoint_json = ?,
        queued_payload_json = ?, heartbeat_ms = ?, error = ?, updated_at = ?, updated_at_ms = ?
    WHERE run_id = ?`;

  const updateRunState = (runId, nextState, patch = {}) => {
    const id = String(runId || '').trim();
    const row = sqliteDb.prepare('SELECT * FROM agent_runs WHERE run_id = ?').get(id);
    if (!row) return null;
    const comp = applyRunStateUpdateFields(row, nextState, patch);
    if (comp.skip) return serializeRunRow(row);

    sqliteDb.prepare(UPDATE_RUN_SQL).run(...comp.params, id);
    if (hasPg) {
      void enqueuePgWrite(id, () => pgExec(UPDATE_RUN_SQL, [...comp.params, id])).catch(() => {});
    }

    const updated = getRun(id);
    appendRunEvent(
      id,
      isTerminalRunState(comp.targetState) ? RUN_EVENT_TYPES.SETTLED : RUN_EVENT_TYPES.STATE,
      {
        seq: updated?.currentStep || 0,
        status: comp.targetState,
        run: updated,
      }
    );
    return updated;
  };

  const updateRunStateAsync = async (runId, nextState, patch = {}) => {
    const id = String(runId || '').trim();
    if (!hasPg) return updateRunState(id, nextState, patch);
    const rows = await pgQuery('SELECT * FROM agent_runs WHERE run_id = ?', [id]);
    const row = rows?.[0];
    if (!row) return null;
    const comp = applyRunStateUpdateFields(row, nextState, patch);
    if (comp.skip) return getRunAsync(id);
    await pgExec(UPDATE_RUN_SQL, [...comp.params, id]);
    try {
      sqliteDb.prepare(UPDATE_RUN_SQL).run(...comp.params, id);
    } catch {}
    const updated = await getRunAsync(id);
    await appendRunEventAsync(
      id,
      isTerminalRunState(comp.targetState) ? RUN_EVENT_TYPES.SETTLED : RUN_EVENT_TYPES.STATE,
      {
        seq: updated?.currentStep || 0,
        status: comp.targetState,
        run: updated,
      }
    );
    return updated;
  };

  const touchHeartbeat = (runId, ts = nowFn()) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return;
    const iso = new Date(ts).toISOString();
    try {
      sqliteDb
        .prepare("UPDATE agent_runs SET heartbeat_ms = ?, updated_at_ms = ?, updated_at = ? WHERE run_id = ? AND status = 'running'")
        .run(ts, ts, iso, id);
      if (hasPg) {
        void enqueuePgWrite(id, () =>
          pgExec("UPDATE agent_runs SET heartbeat_ms = ?, updated_at_ms = ?, updated_at = ? WHERE run_id = ? AND status = 'running'", [ts, ts, iso, id])
        ).catch(() => {});
      }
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

  const countActiveRunningRunsAsync = async ({ workspaceId = '' } = {}) => {
    if (!hasPg) return countActiveRunningRuns({ workspaceId });
    try {
      const cleanWs = String(workspaceId || '').trim();
      const rows = cleanWs
        ? await pgQuery("SELECT COUNT(*) AS cnt FROM agent_runs WHERE workspace_id = ? AND status = 'running'", [cleanWs])
        : await pgQuery("SELECT COUNT(*) AS cnt FROM agent_runs WHERE status = 'running'");
      return Number(rows?.[0]?.cnt || 0);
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
      if (cp && typeof cp === 'object' && (Array.isArray(cp.loopContents) || Boolean(cp.ropeRootHash))) {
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

  const reapStaleRunsAsync = async ({
    staleMs = DEFAULT_STALE_HEARTBEAT_MS,
    forceOrphaned = false,
    isInMemoryActiveFn = null,
  } = {}) => {
    if (!hasPg) return reapStaleRuns({ staleMs, forceOrphaned, isInMemoryActiveFn });
    const nowMs = nowFn();
    const rows = await pgQuery("SELECT * FROM agent_runs WHERE status = 'running' ORDER BY updated_at_ms ASC LIMIT 100");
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
      if (cp && typeof cp === 'object' && (Array.isArray(cp.loopContents) || Boolean(cp.ropeRootHash))) {
        await appendStepAsync(row.run_id, {
          round: Number(row.current_round || 0),
          kind: 'reaper',
          toolName: 'crash_recovery',
          status: 'paused_resumable',
          summary: 'Recovered interrupted run from last checkpoint; queued for auto-resume.',
        });
        const updated = await updateRunStateAsync(row.run_id, 'paused_resumable', {
          error: 'Interrupted prior to completion; resumable from last checkpoint.',
          pendingToolAction: null,
        });
        if (updated) reaped.push(updated);
      } else {
        await appendStepAsync(row.run_id, {
          round: Number(row.current_round || 0),
          kind: 'reaper',
          toolName: 'crash_recovery',
          status: 'failed',
          summary: 'Interrupted before any round checkpoint could be persisted.',
        });
        const updated = await updateRunStateAsync(row.run_id, 'failed', {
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

  const selectNextRunnableAsync = async ({ maxConcurrent = DEFAULT_MAX_CONCURRENT_RUNS } = {}) => {
    if (!hasPg) return selectNextRunnable({ maxConcurrent });
    const candidateRows = await pgQuery(
      `SELECT * FROM agent_runs
       WHERE status IN ('running', 'paused_resumable', 'queued')
       ORDER BY queue_seq ASC, updated_at_ms ASC
       LIMIT 100`
    );
    const serialized = candidateRows.map(r => serializeRunRowFromRows(r, [], 0)).filter(Boolean);
    return selectRunnableQueueCandidates(serialized, { maxConcurrent });
  };

  const claimRunAsync = async (runId, expectedStatuses = ['queued', 'paused_resumable', 'waiting_approval']) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    if (!hasPg) {
      const cur = getRun(id);
      if (!cur || !expectedStatuses.includes(cur.status)) return null;
      return updateRunState(id, 'running');
    }
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const ph = expectedStatuses.map(() => '?').join(', ');
    const rows = await pgQuery(
      `UPDATE agent_runs
       SET status = 'running', heartbeat_ms = ?, updated_at = ?, updated_at_ms = ?
       WHERE run_id = ? AND status IN (${ph})
       RETURNING *`,
      [nowMs, iso, nowMs, id, ...expectedStatuses]
    );
    const row = rows?.[0];
    if (!row) return null;
    mirrorRunRowToSqlite(row);
    return getRunAsync(id);
  };

  const shouldUseRemoteObjectStore = () =>
    Boolean(objectStore && typeof objectStore.putObject === 'function' && objectStore.mode && objectStore.mode !== 'local_disk');

  const saveArtifact = ({
    artifactId = '',
    runId = '',
    workspaceId = 'default',
    toolName = '',
    round = 0,
    content = '',
  } = {}) => {
    const id = isValidRunArtifactId(artifactId)
      ? String(artifactId).trim()
      : `art-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const cleanRunId = String(runId || '').trim();
    const runRow = cleanRunId ? sqliteDb.prepare('SELECT workspace_id FROM agent_runs WHERE run_id = ?').get(cleanRunId) : null;
    const cleanWs = String(workspaceId || runRow?.workspace_id || 'default').slice(0, 48) || 'default';
    const body = String(content ?? '');
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const cleanTool = String(toolName || '').slice(0, 120);
    const cleanRound = Math.max(0, Number(round) || 0);
    const byteLen = Buffer.byteLength(body, 'utf8');
    const objectKey = shouldUseRemoteObjectStore()
      ? `tenants/${cleanWs}/run-artifacts/${cleanRunId || 'orphan'}/${id}.txt`
      : '';

    sqliteDb
      .prepare(
        `INSERT INTO run_artifacts (artifact_id, run_id, workspace_id, tool_name, round, content, object_key, byte_length, created_at, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(artifact_id) DO UPDATE SET
           content = excluded.content,
           object_key = excluded.object_key,
           byte_length = excluded.byte_length,
           updated_at_ms = excluded.updated_at_ms`
      )
      .run(id, cleanRunId, cleanWs, cleanTool, cleanRound, body, objectKey, byteLen, iso, nowMs);

    if (hasPg || shouldUseRemoteObjectStore()) {
      void enqueuePgWrite(`art:${id}`, async () => {
        if (shouldUseRemoteObjectStore()) {
          await objectStore.putObject(cleanWs, 'run-artifacts', `${cleanRunId || 'orphan'}/${id}.txt`, Buffer.from(body, 'utf8'), 'text/plain; charset=utf-8');
        }
        if (hasPg) {
          const pgBody = objectKey ? '' : body;
          await pgExec(
            `INSERT INTO run_artifacts (artifact_id, run_id, workspace_id, tool_name, round, content, object_key, byte_length, created_at, updated_at_ms)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(artifact_id) DO UPDATE SET
               content = excluded.content,
               object_key = excluded.object_key,
               byte_length = excluded.byte_length,
               updated_at_ms = excluded.updated_at_ms`,
            [id, cleanRunId, cleanWs, cleanTool, cleanRound, pgBody, objectKey, byteLen, iso, nowMs]
          );
        }
      }).catch(() => {});
    }

    return {
      ok: true,
      artifactId: id,
      runId: cleanRunId,
      toolName: cleanTool,
      round: cleanRound,
      byteLength: byteLen,
      objectKey,
      createdAt: iso,
    };
  };

  const saveArtifactAsync = async ({
    artifactId = '',
    runId = '',
    workspaceId = 'default',
    toolName = '',
    round = 0,
    content = '',
  } = {}) => {
    const id = isValidRunArtifactId(artifactId)
      ? String(artifactId).trim()
      : `art-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const cleanRunId = String(runId || '').trim();
    let cleanWs = String(workspaceId || '').trim();
    if (!cleanWs && cleanRunId && hasPg) {
      const rRows = await pgQuery('SELECT workspace_id FROM agent_runs WHERE run_id = ?', [cleanRunId]);
      cleanWs = String(rRows?.[0]?.workspace_id || '').trim();
    }
    cleanWs = cleanWs || 'default';
    const body = String(content ?? '');
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const cleanTool = String(toolName || '').slice(0, 120);
    const cleanRound = Math.max(0, Number(round) || 0);
    const byteLen = Buffer.byteLength(body, 'utf8');
    let objectKey = '';
    if (shouldUseRemoteObjectStore()) {
      const putRes = await objectStore.putObject(cleanWs, 'run-artifacts', `${cleanRunId || 'orphan'}/${id}.txt`, Buffer.from(body, 'utf8'), 'text/plain; charset=utf-8');
      objectKey = String(putRes?.key || `tenants/${cleanWs}/run-artifacts/${cleanRunId || 'orphan'}/${id}.txt`);
    }
    if (hasPg) {
      const pgBody = objectKey ? '' : body;
      await pgExec(
        `INSERT INTO run_artifacts (artifact_id, run_id, workspace_id, tool_name, round, content, object_key, byte_length, created_at, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(artifact_id) DO UPDATE SET
           content = excluded.content,
           object_key = excluded.object_key,
           byte_length = excluded.byte_length,
           updated_at_ms = excluded.updated_at_ms`,
        [id, cleanRunId, cleanWs, cleanTool, cleanRound, pgBody, objectKey, byteLen, iso, nowMs]
      );
    }
    try {
      sqliteDb
        .prepare(
          `INSERT INTO run_artifacts (artifact_id, run_id, workspace_id, tool_name, round, content, object_key, byte_length, created_at, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(artifact_id) DO UPDATE SET
             content = excluded.content,
             object_key = excluded.object_key,
             byte_length = excluded.byte_length,
             updated_at_ms = excluded.updated_at_ms`
        )
        .run(id, cleanRunId, cleanWs, cleanTool, cleanRound, body, objectKey, byteLen, iso, nowMs);
    } catch {}
    return {
      ok: true,
      artifactId: id,
      runId: cleanRunId,
      toolName: cleanTool,
      round: cleanRound,
      byteLength: byteLen,
      objectKey,
      createdAt: iso,
    };
  };

  const sliceArtifactRow = (row, full, { offsetChars = 0, maxChars = 12_000 } = {}) => {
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

  const getArtifact = (artifactId, { runId = '', offsetChars = 0, maxChars = 12_000 } = {}) => {
    const id = String(artifactId || '').trim();
    if (!isValidRunArtifactId(id)) {
      return { ok: false, error: 'Invalid artifactId format.' };
    }
    let row = runId
      ? sqliteDb.prepare('SELECT * FROM run_artifacts WHERE artifact_id = ? AND run_id = ?').get(id, String(runId).trim())
      : sqliteDb.prepare('SELECT * FROM run_artifacts WHERE artifact_id = ?').get(id);
    if (!row && runId && id.startsWith('artca_')) {
      const reqRun = sqliteDb.prepare('SELECT workspace_id FROM agent_runs WHERE run_id = ?').get(String(runId).trim());
      const reqWs = String(reqRun?.workspace_id || '').trim();
      if (reqWs) {
        row = sqliteDb.prepare('SELECT * FROM run_artifacts WHERE artifact_id = ? AND workspace_id = ?').get(id, reqWs);
      }
    }
    if (!row) {
      return { ok: false, error: `Artifact "${id}" not found.` };
    }
    return sliceArtifactRow(row, String(row.content || ''), { offsetChars, maxChars });
  };

  const getArtifactAsync = async (artifactId, { runId = '', offsetChars = 0, maxChars = 12_000 } = {}) => {
    const id = String(artifactId || '').trim();
    if (!isValidRunArtifactId(id)) {
      return { ok: false, error: 'Invalid artifactId format.' };
    }
    if (!hasPg && !shouldUseRemoteObjectStore()) {
      return getArtifact(id, { runId, offsetChars, maxChars });
    }
    let row = null;
    if (hasPg) {
      const rows = runId
        ? await pgQuery('SELECT * FROM run_artifacts WHERE artifact_id = ? AND run_id = ?', [id, String(runId).trim()])
        : await pgQuery('SELECT * FROM run_artifacts WHERE artifact_id = ?', [id]);
      row = rows?.[0] || null;
      if (!row && runId && id.startsWith('artca_')) {
        const reqRows = await pgQuery('SELECT workspace_id FROM agent_runs WHERE run_id = ?', [String(runId).trim()]);
        const reqWs = String(reqRows?.[0]?.workspace_id || '').trim();
        if (reqWs) {
          const wsRows = await pgQuery('SELECT * FROM run_artifacts WHERE artifact_id = ? AND workspace_id = ?', [id, reqWs]);
          row = wsRows?.[0] || null;
        }
      }
    } else {
      row = runId
        ? sqliteDb.prepare('SELECT * FROM run_artifacts WHERE artifact_id = ? AND run_id = ?').get(id, String(runId).trim())
        : sqliteDb.prepare('SELECT * FROM run_artifacts WHERE artifact_id = ?').get(id);
      if (!row && runId && id.startsWith('artca_')) {
        const reqRun = sqliteDb.prepare('SELECT workspace_id FROM agent_runs WHERE run_id = ?').get(String(runId).trim());
        const reqWs = String(reqRun?.workspace_id || '').trim();
        if (reqWs) {
          row = sqliteDb.prepare('SELECT * FROM run_artifacts WHERE artifact_id = ? AND workspace_id = ?').get(id, reqWs);
        }
      }
    }
    if (!row) {
      return { ok: false, error: `Artifact "${id}" not found.` };
    }
    let full = String(row.content || '');
    if (!full && row.object_key && objectStore && typeof objectStore.getObject === 'function') {
      const cleanWs = String(row.workspace_id || 'default');
      const obj = await objectStore.getObject(cleanWs, 'run-artifacts', `${row.run_id || 'orphan'}/${row.artifact_id}.txt`).catch(() => null);
      if (obj?.buffer) {
        full = obj.buffer.toString('utf8');
      }
    }
    return sliceArtifactRow(row, full, { offsetChars, maxChars });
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

  const listArtifactsAsync = async runId => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return [];
    if (!hasPg) return listArtifacts(id);
    const rows = await pgQuery(
      'SELECT artifact_id, run_id, tool_name, round, byte_length, created_at FROM run_artifacts WHERE run_id = ? ORDER BY updated_at_ms ASC',
      [id]
    );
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

  const getRuntimeKvAsync = async kvKey => {
    const key = String(kvKey || '').trim();
    if (!key) return null;
    if (!hasPg) return getRuntimeKv(key);
    try {
      const rows = await pgQuery('SELECT value_json FROM runtime_kv_state WHERE kv_key = ?', [key]);
      return rows?.[0]?.value_json ? safeParseJson(rows[0].value_json, null) : null;
    } catch {
      return getRuntimeKv(key);
    }
  };

  const setRuntimeKv = (kvKey, valueObj) => {
    const key = String(kvKey || '').trim();
    if (!key) return;
    const json = JSON.stringify(valueObj ?? null);
    const ts = nowFn();
    try {
      sqliteDb
        .prepare(
          `INSERT INTO runtime_kv_state (kv_key, value_json, updated_at_ms)
           VALUES (?, ?, ?)
           ON CONFLICT(kv_key) DO UPDATE SET
             value_json = excluded.value_json,
             updated_at_ms = excluded.updated_at_ms`
        )
        .run(key, json, ts);
      if (hasPg) {
        void enqueuePgWrite(`kv:${key}`, () =>
          pgExec(
            `INSERT INTO runtime_kv_state (kv_key, value_json, updated_at_ms)
             VALUES (?, ?, ?)
             ON CONFLICT(kv_key) DO UPDATE SET
               value_json = excluded.value_json,
               updated_at_ms = excluded.updated_at_ms`,
            [key, json, ts]
          )
        ).catch(() => {});
      }
    } catch {}
  };

  const setRuntimeKvAsync = async (kvKey, valueObj) => {
    const key = String(kvKey || '').trim();
    if (!key) return;
    const json = JSON.stringify(valueObj ?? null);
    const ts = nowFn();
    try {
      sqliteDb
        .prepare(
          `INSERT INTO runtime_kv_state (kv_key, value_json, updated_at_ms)
           VALUES (?, ?, ?)
           ON CONFLICT(kv_key) DO UPDATE SET
             value_json = excluded.value_json,
             updated_at_ms = excluded.updated_at_ms`
        )
        .run(key, json, ts);
    } catch {}
    if (hasPg) {
      await pgExec(
        `INSERT INTO runtime_kv_state (kv_key, value_json, updated_at_ms)
         VALUES (?, ?, ?)
         ON CONFLICT(kv_key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at_ms = excluded.updated_at_ms`,
        [key, json, ts]
      );
    }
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

  const getEventsAfterAsync = async (runId, afterSeq = 0, { limit = 500 } = {}) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return [];
    if (!hasPg) return getEventsAfter(id, afterSeq, { limit });
    const minSeq = Math.max(0, Number(afterSeq) || 0);
    const cap = Math.max(1, Math.min(1000, Number(limit) || 500));
    const rows = await pgQuery(
      'SELECT seq, round, kind, tool_name, status, summary, duration_ms, created_at FROM agent_run_steps WHERE run_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?',
      [id, minSeq, cap]
    );
    return rows.map(s => ({
      type: 'run_step',
      seq: Number(s.seq),
      runId: id,
      step: normalizeRunStepRecord(
        {
          seq: Number(s.seq),
          round: Number(s.round || 0),
          kind: s.kind,
          toolName: s.tool_name,
          status: s.status,
          summary: s.summary,
          durationMs: Number(s.duration_ms || 0),
          createdAt: s.created_at,
        },
        Number(s.seq)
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

  const getRunEventsAsync = async (runId, { afterSeq = 0, limit = 200 } = {}) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return { events: [], nextAfterSeq: 0, hasMore: false };
    if (!hasPg) return getRunEvents(id, { afterSeq, limit });
    const minSeq = Math.max(0, Number(afterSeq) || 0);
    const cap = Math.max(1, Math.min(1000, Number(limit) || 200));
    const rows = await pgQuery(
      'SELECT seq, event_type, payload_json, created_at FROM agent_run_events WHERE run_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?',
      [id, minSeq, cap + 1]
    );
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

  const cancelRunAsync = async runId => {
    if (!hasPg) return cancelRun(runId);
    const run = await getRunAsync(runId);
    if (!run || isTerminalRunState(run.status)) return run;
    await appendStepAsync(run.runId, {
      kind: 'system',
      round: run.currentRound,
      toolName: 'cancel',
      status: 'cancelled',
      summary: 'Run cancelled by user.',
    });
    return updateRunStateAsync(run.runId, 'cancelled', { pendingToolAction: null, queuedPayload: null });
  };

  const subscribe = (runId, listener) => {
    const id = String(runId || '').trim();
    if (!listeners.has(id)) listeners.set(id, new Set());
    listeners.get(id).add(listener);
    let remoteUnsub = null;
    let disposed = false;
    if (coordinator && (coordinator.isDistributed || coordinator.isRemoteEnabled?.()) && typeof coordinator.subscribe === 'function') {
      coordinator
        .subscribe(`run:${id}:events`, evt => {
          if (disposed || !evt || typeof evt !== 'object') return;
          if (evt.originReplicaId && coordinator.replicaId && evt.originReplicaId === coordinator.replicaId) return;
          try { listener(evt); } catch {}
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

  const init = async () => {
    if (!hasPg) return;
    try {
      const maxRow = await pgQuery('SELECT COALESCE(MAX(queue_seq), 0) AS m FROM agent_runs');
      queueSeqCounter = Math.max(queueSeqCounter, Number(maxRow?.[0]?.m || 0));
      const kvRows = await pgQuery('SELECT kv_key, value_json, updated_at_ms FROM runtime_kv_state');
      for (const r of kvRows) {
        try {
          sqliteDb
            .prepare(
              `INSERT INTO runtime_kv_state (kv_key, value_json, updated_at_ms)
               VALUES (?, ?, ?)
               ON CONFLICT(kv_key) DO UPDATE SET
                 value_json = excluded.value_json,
                 updated_at_ms = excluded.updated_at_ms`
            )
            .run(r.kv_key, r.value_json, Number(r.updated_at_ms || 0));
        } catch {}
      }
      const recentRuns = await pgQuery('SELECT * FROM agent_runs ORDER BY updated_at_ms DESC LIMIT ?', [Math.min(200, effectiveMaxRuns)]);
      for (const r of recentRuns) {
        mirrorRunRowToSqlite(r);
      }
    } catch {}
  };

  const close = () => {
    if (!db && sqliteDb) {
      try { sqliteDb.close(); } catch {}
    }
  };

  return {
    isPg: hasPg,
    init,
    flushPendingWrites,
    createRun,
    createRunAsync,
    getRun,
    getRunAsync,
    listRuns,
    listRunsAsync,
    appendStep,
    appendStepAsync,
    appendRunEvent,
    appendRunEventAsync,
    updateRunState,
    updateRunStateAsync,
    touchHeartbeat,
    countActiveRunningRuns,
    countActiveRunningRunsAsync,
    reapStaleRuns,
    reapStaleRunsAsync,
    selectNextRunnable,
    selectNextRunnableAsync,
    claimRunAsync,
    saveArtifact,
    saveArtifactAsync,
    getArtifact,
    getArtifactAsync,
    listArtifacts,
    listArtifactsAsync,
    getRuntimeKv,
    getRuntimeKvAsync,
    setRuntimeKv,
    setRuntimeKvAsync,
    getEventsAfter,
    getEventsAfterAsync,
    getRunEvents,
    getRunEventsAsync,
    cancelRun,
    cancelRunAsync,
    subscribe,
    isPausedRunState,
    close,
  };
}
