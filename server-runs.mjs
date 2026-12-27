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
import {
  classifySourceIfcLabel,
  normalizeConfidentiality,
  normalizeIntegrity,
} from './web/lib/fides-ifc-core.mjs';
import {
  narrowProgentPolicy,
  normalizeProgentPolicy,
  widenProgentPolicyWithAuthorization,
} from './web/lib/progent-policy-core.mjs';
import {
  LIBOS_GENESIS_EVIDENCE_HASH,
  createArtifactProvenanceRecord,
  createEvidenceEntrySync,
  endorseLibOsArtifact,
  normalizeArtifactProvenanceRecord,
  sha256HexSync,
  verifyEvidenceChainSync,
} from './web/lib/agent-libos-core.mjs';
import {
  buildOrUpdateContextGraph,
  normalizeContextGraph,
} from './web/lib/recap-context-graph-core.mjs';
import {
  normalizeFocusState,
  renderFocusKnowledgeBlockMarkdown,
} from './web/lib/focus-compression-core.mjs';
import {
  normalizeDtocState,
  renderDtocCompactionManifest,
} from './web/lib/dtoc-placeholders-core.mjs';
import {
  normalizeContextPilotIndex,
} from './web/lib/contextpilot-core.mjs';
import {
  buildRacInspectionReport,
  createInitialRacState,
} from './web/lib/rac-lineage-core.mjs';
import { convertQuestionPlaceholdersToDollar } from './server-postgres.mjs';
import { logSwallowed } from './lib/error-log.mjs';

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
      progent_policy_json TEXT NOT NULL DEFAULT '',
      recap_graph_json TEXT NOT NULL DEFAULT '',
      focus_state_json TEXT NOT NULL DEFAULT '',
      dtoc_state_json TEXT NOT NULL DEFAULT '',
      context_pilot_json TEXT NOT NULL DEFAULT '',
      external_read_epoch TEXT NOT NULL DEFAULT '',
      queue_seq INTEGER NOT NULL DEFAULT 0,
      heartbeat_ms INTEGER NOT NULL DEFAULT 0,
      error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agent_side_effect_ledger (
      run_id TEXT NOT NULL,
      step_seq INTEGER NOT NULL,
      arg_digest_sha256 TEXT NOT NULL,
      workspace_id TEXT NOT NULL DEFAULT 'default',
      tool_name TEXT NOT NULL DEFAULT '',
      call_id TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'committed',
      external_epoch TEXT NOT NULL DEFAULT '',
      result_json TEXT NOT NULL DEFAULT '{}',
      result_digest_sha256 TEXT NOT NULL DEFAULT '',
      committed_at_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      PRIMARY KEY (run_id, step_seq, arg_digest_sha256)
    );
    CREATE INDEX IF NOT EXISTS idx_side_effect_ws ON agent_side_effect_ledger (workspace_id, committed_at_ms DESC);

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
      evidence_hash TEXT NOT NULL DEFAULT '',
      prev_evidence_hash TEXT NOT NULL DEFAULT '',
      libos_meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_run_steps_run_seq ON agent_run_steps (run_id, seq);

    CREATE TABLE IF NOT EXISTS agent_artifact_provenance (
      workspace_id TEXT NOT NULL DEFAULT 'default',
      artifact_key TEXT NOT NULL,
      run_id TEXT NOT NULL DEFAULT '',
      step_seq INTEGER NOT NULL DEFAULT 0,
      artifact_kind TEXT NOT NULL DEFAULT 'workspace_file',
      author_role TEXT NOT NULL DEFAULT 'worker',
      trust_role TEXT NOT NULL DEFAULT 'self_authored_untrusted',
      max_trust_role TEXT NOT NULL DEFAULT 'self_authored_untrusted',
      self_authored INTEGER NOT NULL DEFAULT 1,
      tainted INTEGER NOT NULL DEFAULT 0,
      content_digest_sha256 TEXT NOT NULL DEFAULT '',
      evidence_hash TEXT NOT NULL DEFAULT '',
      provenance_hash TEXT NOT NULL DEFAULT '',
      endorsed INTEGER NOT NULL DEFAULT 0,
      endorsed_by TEXT NOT NULL DEFAULT '',
      endorsed_at TEXT NOT NULL DEFAULT '',
      record_json TEXT NOT NULL DEFAULT '{}',
      updated_at_ms INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (workspace_id, artifact_key)
    );
    CREATE INDEX IF NOT EXISTS idx_agent_art_prov_run ON agent_artifact_provenance (run_id, updated_at_ms DESC);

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
      confidentiality TEXT NOT NULL DEFAULT 'internal',
      integrity TEXT NOT NULL DEFAULT 'trusted_internal',
      ifc_meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_run_artifacts_run ON run_artifacts (run_id);

    CREATE TABLE IF NOT EXISTS runtime_kv_state (
      kv_key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pg_sync_outbox (
      outbox_id INTEGER PRIMARY KEY AUTOINCREMENT,
      op_type TEXT NOT NULL,
      entity_key TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT '',
      created_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pg_sync_outbox_entity ON pg_sync_outbox (entity_key, outbox_id);
  `);

  const existingCols = new Set(
    sqliteDb.prepare('PRAGMA table_info(agent_runs)').all().map(c => c.name)
  );
  for (const [col, def] of [
    ['fallback_from', "TEXT NOT NULL DEFAULT ''"],
    ['compaction_summary', "TEXT NOT NULL DEFAULT ''"],
    ['checkpoint_json', "TEXT NOT NULL DEFAULT ''"],
    ['queued_payload_json', "TEXT NOT NULL DEFAULT ''"],
    ['progent_policy_json', "TEXT NOT NULL DEFAULT ''"],
    ['recap_graph_json', "TEXT NOT NULL DEFAULT ''"],
    ['focus_state_json', "TEXT NOT NULL DEFAULT ''"],
    ['dtoc_state_json', "TEXT NOT NULL DEFAULT ''"],
    ['context_pilot_json', "TEXT NOT NULL DEFAULT ''"],
    ['external_read_epoch', "TEXT NOT NULL DEFAULT ''"],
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
    ['confidentiality', "TEXT NOT NULL DEFAULT 'internal'"],
    ['integrity', "TEXT NOT NULL DEFAULT 'trusted_internal'"],
    ['ifc_meta_json', "TEXT NOT NULL DEFAULT '{}'"],
  ]) {
    if (!artCols.has(col)) {
      sqliteDb.exec(`ALTER TABLE run_artifacts ADD COLUMN ${col} ${def}`);
    }
  }

  const stepCols = new Set(
    sqliteDb.prepare('PRAGMA table_info(agent_run_steps)').all().map(c => c.name)
  );
  for (const [col, def] of [
    ['evidence_hash', "TEXT NOT NULL DEFAULT ''"],
    ['prev_evidence_hash', "TEXT NOT NULL DEFAULT ''"],
    ['libos_meta_json', "TEXT NOT NULL DEFAULT '{}'"],
  ]) {
    if (!stepCols.has(col)) {
      sqliteDb.exec(`ALTER TABLE agent_run_steps ADD COLUMN ${col} ${def}`);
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

  let sqliteTxDepth = 0;
  let sqliteSpCounter = 0;
  let afterCommitCallbacks = [];

  const onAfterCommit = cb => {
    if (typeof cb !== 'function') return;
    if (sqliteTxDepth > 0) {
      afterCommitCallbacks.push(cb);
    } else {
      cb();
    }
  };

  const runSqliteTx = fn => {
    if (sqliteTxDepth === 0) {
      sqliteDb.exec('BEGIN IMMEDIATE');
      sqliteTxDepth = 1;
      try {
        const res = fn();
        sqliteDb.exec('COMMIT');
        const cbs = afterCommitCallbacks;
        afterCommitCallbacks = [];
        sqliteTxDepth = 0;
        for (const cb of cbs) {
          try { cb(); } catch (_err) { logSwallowed('server-runs:L355', _err); }
        }
        return res;
      } catch (err) {
        afterCommitCallbacks = [];
        try { sqliteDb.exec('ROLLBACK'); } catch (_err) { logSwallowed('server-runs:L360', _err); }
        sqliteTxDepth = 0;
        throw err;
      }
    }
    const sp = `runs_sp_${++sqliteSpCounter}`;
    const savedLen = afterCommitCallbacks.length;
    sqliteDb.exec(`SAVEPOINT ${sp}`);
    sqliteTxDepth += 1;
    try {
      const res = fn();
      sqliteDb.exec(`RELEASE SAVEPOINT ${sp}`);
      sqliteTxDepth -= 1;
      return res;
    } catch (err) {
      afterCommitCallbacks.length = savedLen;
      try { sqliteDb.exec(`ROLLBACK TO SAVEPOINT ${sp}`); } catch (_err) { logSwallowed('server-runs:L376', _err); }
      try { sqliteDb.exec(`RELEASE SAVEPOINT ${sp}`); } catch (_err) { logSwallowed('server-runs:L377', _err); }
      sqliteTxDepth -= 1;
      throw err;
    }
  };

  const shouldUseRemoteObjectStore = () =>
    Boolean(objectStore && typeof objectStore.putObject === 'function' && objectStore.mode && objectStore.mode !== 'local_disk');

  const enqueueSyncOutbox = (opType, entityKey, payloadObj, { coalesceOpType = '' } = {}) => {
    const cleanOp = String(opType || 'pg_sql').slice(0, 64);
    const cleanKey = String(entityKey || '__global__').slice(0, 128);
    if (coalesceOpType) {
      sqliteDb
        .prepare('DELETE FROM pg_sync_outbox WHERE entity_key = ? AND op_type = ?')
        .run(cleanKey, String(coalesceOpType).slice(0, 64));
    }
    sqliteDb
      .prepare(
        `INSERT INTO pg_sync_outbox (op_type, entity_key, payload_json, attempts, last_error, created_at_ms)
         VALUES (?, ?, ?, 0, '', ?)`
      )
      .run(cleanOp, cleanKey, JSON.stringify(payloadObj || {}), nowFn());
  };

  let outboxDrainInFlight = null;
  let outboxDrainRequested = false;
  let outboxRetryFailedRequested = false;
  let storeClosed = false;

  const executeOutboxRow = async row => {
    const payload = safeParseJson(row.payload_json, {});
    if (row.op_type === 'artifact_upsert') {
      const {
        artifactId,
        runId,
        workspaceId,
        toolName,
        round,
        body = '',
        objectKey = '',
        byteLen = 0,
        confidentiality = 'internal',
        integrity = 'trusted_internal',
        ifcMetaJson = '{}',
        iso = '',
        updatedAtMs = 0,
      } = payload;
      if (shouldUseRemoteObjectStore()) {
        await objectStore.putObject(
          workspaceId,
          'run-artifacts',
          `${runId || 'orphan'}/${artifactId}.txt`,
          Buffer.from(String(body ?? ''), 'utf8'),
          'text/plain; charset=utf-8'
        );
      }
      if (hasPg) {
        const pgBody = objectKey ? '' : String(body ?? '');
        const normConf = normalizeConfidentiality(confidentiality, 'internal');
        const normInteg = normalizeIntegrity(integrity, 'trusted_internal');
        await pgExec(
          `INSERT INTO run_artifacts (artifact_id, run_id, workspace_id, tool_name, round, content, object_key, byte_length, confidentiality, integrity, ifc_meta_json, created_at, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(artifact_id) DO UPDATE SET
             content = excluded.content,
             object_key = excluded.object_key,
             byte_length = excluded.byte_length,
             confidentiality = excluded.confidentiality,
             integrity = excluded.integrity,
             ifc_meta_json = excluded.ifc_meta_json,
             updated_at_ms = excluded.updated_at_ms`,
          [artifactId, runId, workspaceId, toolName, round, pgBody, objectKey, byteLen, normConf, normInteg, String(ifcMetaJson || '{}'), iso, updatedAtMs]
        );
      }
      return;
    }
    if (hasPg && payload?.sql) {
      await pgExec(payload.sql, Array.isArray(payload.params) ? payload.params : []);
    }
  };

  const drainPgOutbox = async ({ retryFailed = true, batchLimit = 64 } = {}) => {
    if (storeClosed || (!hasPg && !shouldUseRemoteObjectStore())) {
      return { flushed: 0, failed: 0, pendingCount: 0, lastError: '' };
    }
    if (outboxDrainInFlight) {
      outboxDrainRequested = true;
      if (retryFailed) outboxRetryFailedRequested = true;
      return outboxDrainInFlight;
    }

    let effectiveRetryFailed = Boolean(retryFailed);
    let drainPromise = null;
    drainPromise = (async () => {
      try {
        await Promise.resolve();
        if (storeClosed) return { flushed: 0, failed: 0, pendingCount: 0, lastError: '' };
        let flushed = 0;
        let failed = 0;
        let lastError = '';
        do {
          outboxDrainRequested = false;
          if (outboxRetryFailedRequested) {
            effectiveRetryFailed = true;
            outboxRetryFailedRequested = false;
          }
          while (!storeClosed) {
            const rows = sqliteDb
              .prepare('SELECT outbox_id, op_type, entity_key, payload_json, attempts FROM pg_sync_outbox ORDER BY outbox_id ASC LIMIT ?')
              .all(batchLimit);
            if (!rows.length) break;
            let hitError = false;
            for (const row of rows) {
              if (!effectiveRetryFailed && Number(row.attempts || 0) > 0) {
                hitError = true;
                break;
              }
              try {
                await executeOutboxRow(row);
                sqliteDb.prepare('DELETE FROM pg_sync_outbox WHERE outbox_id = ?').run(row.outbox_id);
                flushed += 1;
              } catch (err) {
                failed += 1;
                lastError = String(err?.message || err || 'PG outbox sync failed').slice(0, 500);
                try {
                  sqliteDb
                    .prepare('UPDATE pg_sync_outbox SET attempts = attempts + 1, last_error = ? WHERE outbox_id = ?')
                    .run(lastError, row.outbox_id);
                } catch (_err) { logSwallowed('server-runs:L506', _err); }
                hitError = true;
                break;
              }
            }
            if (hitError) break;
          }
        } while (!storeClosed && (outboxDrainRequested || outboxRetryFailedRequested));
        if (storeClosed) return { flushed, failed, pendingCount: 0, lastError };
        const pendingCount = Number(sqliteDb.prepare('SELECT COUNT(*) AS c FROM pg_sync_outbox').get()?.c || 0);
        return { flushed, failed, pendingCount, lastError };
      } finally {
        if (outboxDrainInFlight === drainPromise) {
          outboxDrainInFlight = null;
        }
      }
    })();

    outboxDrainInFlight = drainPromise;
    return drainPromise;
  };

  const scheduleOutboxDrain = () => {
    if (!hasPg && !shouldUseRemoteObjectStore()) return;
    if (outboxDrainInFlight) {
      outboxDrainRequested = true;
      return;
    }
    void drainPgOutbox({ retryFailed: false }).catch(() => {});
  };

  const flushPendingWrites = async () => {
    if (!hasPg && !shouldUseRemoteObjectStore()) return { flushed: 0, failed: 0, pendingCount: 0, lastError: '' };
    return drainPgOutbox({ retryFailed: true });
  };

  const getOutboxStats = () => {
    const row = sqliteDb
      .prepare(
        `SELECT
           COUNT(*) AS pending_count,
           SUM(CASE WHEN attempts > 0 THEN 1 ELSE 0 END) AS failed_count,
           COALESCE(SUM(attempts), 0) AS total_attempts,
           MIN(created_at_ms) AS oldest_created_at_ms
         FROM pg_sync_outbox`
      )
      .get();
    return {
      pendingCount: Number(row?.pending_count || 0),
      failedCount: Number(row?.failed_count || 0),
      totalAttempts: Number(row?.total_attempts || 0),
      oldestCreatedAtMs: row?.oldest_created_at_ms ? Number(row.oldest_created_at_ms) : null,
    };
  };

  const hasPendingOutboxForEntity = entityKey => {
    if (!entityKey || !sqliteDb) return false;
    try {
      return Boolean(sqliteDb.prepare('SELECT 1 FROM pg_sync_outbox WHERE entity_key = ? LIMIT 1').get(String(entityKey)));
    } catch (_err) { logSwallowed('server-runs:L565', _err); return false; }
  };

  const hasAnyPendingOutbox = () => {
    if (!sqliteDb) return false;
    try {
      return Boolean(sqliteDb.prepare('SELECT 1 FROM pg_sync_outbox LIMIT 1').get());
    } catch (_err) { logSwallowed('server-runs:L574', _err); return false; }
  };

  const getPendingOutboxEntitySet = () => {
    if (!sqliteDb) return new Set();
    try {
      const rows = sqliteDb.prepare('SELECT DISTINCT entity_key FROM pg_sync_outbox').all();
      return new Set(rows.map(r => String(r.entity_key || '')));
    } catch {
      return new Set();
    }
  };

  const ensureOutboxDrainedForAsync = async ({ retryFailed = false } = {}) => {
    if (storeClosed || (!hasPg && !shouldUseRemoteObjectStore())) {
      return { flushed: 0, failed: 0, pendingCount: 0, lastError: '' };
    }
    if (outboxDrainInFlight || hasAnyPendingOutbox()) {
      return drainPgOutbox({ retryFailed }).catch(err => ({
        flushed: 0,
        failed: 1,
        pendingCount: hasAnyPendingOutbox() ? 1 : 0,
        lastError: String(err?.message || err || ''),
      }));
    }
    return { flushed: 0, failed: 0, pendingCount: 0, lastError: '' };
  };

  let queueSeqCounter = Number(
    sqliteDb.prepare('SELECT COALESCE(MAX(queue_seq), 0) AS m FROM agent_runs').get()?.m || 0
  );

  const listeners = new Map();

  const serializeRunRowFromRows = (row, stepRows = [], artifactCount = 0) => {
    if (!row) return null;
    const steps = (stepRows || []).map(s => {
      const base = normalizeRunStepRecord(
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
      );
      const libosMeta = safeParseJson(s.libos_meta_json, null);
      return {
        ...base,
        ...(s.evidence_hash ? { evidenceHash: String(s.evidence_hash) } : {}),
        ...(s.prev_evidence_hash ? { prevEvidenceHash: String(s.prev_evidence_hash) } : {}),
        ...(libosMeta && typeof libosMeta === 'object' ? { libos: libosMeta } : {}),
      };
    });
    const lastEvidenceStep = [...steps].reverse().find(s => Boolean(s.evidenceHash));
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
      progentPolicy: safeParseJson(row.progent_policy_json, null),
      recapGraph: safeParseJson(row.recap_graph_json, null),
      focusState: safeParseJson(row.focus_state_json, null),
      dtocState: safeParseJson(row.dtoc_state_json, null),
      contextIndex: safeParseJson(row.context_pilot_json, null),
      externalReadEpoch: row.external_read_epoch || '',
      lastEvidenceHash: lastEvidenceStep?.evidenceHash || LIBOS_GENESIS_EVIDENCE_HASH,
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
      .prepare('SELECT seq, round, kind, tool_name, status, summary, duration_ms, evidence_hash, prev_evidence_hash, libos_meta_json, created_at FROM agent_run_steps WHERE run_id = ? ORDER BY seq ASC LIMIT 500')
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
            compaction_summary, checkpoint_json, queued_payload_json, progent_policy_json, recap_graph_json, focus_state_json, dtoc_state_json, context_pilot_json, queue_seq, heartbeat_ms,
            error, created_at, updated_at, updated_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
            progent_policy_json = excluded.progent_policy_json,
            recap_graph_json = excluded.recap_graph_json,
            focus_state_json = excluded.focus_state_json,
            dtoc_state_json = excluded.dtoc_state_json,
            context_pilot_json = excluded.context_pilot_json,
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
          typeof row.progent_policy_json === 'string' ? row.progent_policy_json : JSON.stringify(row.progent_policy_json || ''),
          typeof row.recap_graph_json === 'string' ? row.recap_graph_json : JSON.stringify(row.recap_graph_json || ''),
          typeof row.focus_state_json === 'string' ? row.focus_state_json : JSON.stringify(row.focus_state_json || ''),
          typeof row.dtoc_state_json === 'string' ? row.dtoc_state_json : JSON.stringify(row.dtoc_state_json || ''),
          typeof row.context_pilot_json === 'string' ? row.context_pilot_json : JSON.stringify(row.context_pilot_json || ''),
          Number(row.queue_seq || 0),
          Number(row.heartbeat_ms || 0),
          row.error || '',
          row.created_at || '',
          row.updated_at || '',
          Number(row.updated_at_ms || 0)
        );
    } catch (_err) { logSwallowed('server-runs:L756', _err); }
  };

  const emitEvent = (runId, evt) => {
    const subs = listeners.get(runId);
    if (subs && subs.size) {
      for (const cb of subs) {
        try {
          cb(evt);
        } catch (_err) { logSwallowed('server-runs:L765', _err); }
      }
    }
    if (coordinator && typeof coordinator.publish === 'function') {
      coordinator.publish(`run:${runId}:events`, {
        ...evt,
        originReplicaId: coordinator.replicaId || '',
      }).catch(() => {});
    }
  };

  const INSERT_EVENT_SQL = `INSERT INTO agent_run_events (run_id, seq, event_type, payload_json, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(run_id, seq) DO NOTHING`;

  const writeEventToPg = async (id, nextSeq, cleanType, eventObj, iso) => {
    await pgExec(INSERT_EVENT_SQL, [id, nextSeq, cleanType, JSON.stringify(eventObj), iso]);
  };

  const appendRunEvent = (runId, eventType, payload = {}) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const cleanType = String(eventType || 'run_state');

    let emitted = null;
    runSqliteTx(() => {
      const maxRow = sqliteDb
        .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM agent_run_events WHERE run_id = ?')
        .get(id);
      const nextSeq = Number(maxRow?.max_seq || 0) + 1;
      const eventObj = {
        ...payload,
        type: cleanType,
        eventType: cleanType,
        eventSeq: nextSeq,
        seq: payload.seq !== undefined ? payload.seq : nextSeq,
        runId: id,
        createdAt: payload.createdAt || iso,
      };
      const eventJson = JSON.stringify(eventObj);
      sqliteDb
        .prepare('INSERT INTO agent_run_events (run_id, seq, event_type, payload_json, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, nextSeq, cleanType, eventJson, iso);
      if (hasPg) {
        enqueueSyncOutbox('run_event_insert', id, {
          sql: INSERT_EVENT_SQL,
          params: [id, nextSeq, cleanType, eventJson, iso],
        });
      }
      emitted = { eventObj, seq: nextSeq };
    });

    if (emitted) {
      onAfterCommit(() => {
        scheduleOutboxDrain();
        emitEvent(id, emitted.eventObj);
      });
      return { ...emitted.eventObj, seq: emitted.seq };
    }
    return null;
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
    } catch (_err) { logSwallowed('server-runs:L855', _err); }
    emitEvent(id, eventObj);
    return { ...eventObj, seq: nextSeq };
  };

  const pruneOldRuns = () => {
    const cap = hasPg ? effectiveMaxRuns : Math.max(8, Math.min(200, Number(effectiveMaxRuns) || 64));
    try {
      runSqliteTx(() => {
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
            const delLedger = sqliteDb.prepare('DELETE FROM agent_side_effect_ledger WHERE run_id = ?');
            for (const v of victims) {
              delSteps.run(v.run_id);
              delEvents.run(v.run_id);
              delArts.run(v.run_id);
              delLedger.run(v.run_id);
              delRun.run(v.run_id);
              if (hasPg) {
                enqueueSyncOutbox('run_delete', v.run_id, {
                  sql: 'DELETE FROM agent_runs WHERE run_id = ?',
                  params: [v.run_id],
                });
                enqueueSyncOutbox('run_ledger_delete', v.run_id, {
                  sql: 'DELETE FROM agent_side_effect_ledger WHERE run_id = ?',
                  params: [v.run_id],
                });
              }
            }
          }
        }
      });
      onAfterCommit(() => scheduleOutboxDrain());
    } catch (_err) { logSwallowed('server-runs:L903', _err); }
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
    progentJson = '',
    recapGraphJson = '',
    focusStateJson = '',
    dtocStateJson = '',
    contextPilotJson = '',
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
    progentJson,
    recapGraphJson,
    focusStateJson,
    dtocStateJson,
    contextPilotJson,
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
        compaction_summary, checkpoint_json, queued_payload_json, progent_policy_json, recap_graph_json, focus_state_json, dtoc_state_json, context_pilot_json, queue_seq, heartbeat_ms,
        error, created_at, updated_at, updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, '', '[]', '[]', '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?)
      ON CONFLICT(run_id) DO UPDATE SET
        status = excluded.status,
        progent_policy_json = excluded.progent_policy_json,
        recap_graph_json = excluded.recap_graph_json,
        focus_state_json = excluded.focus_state_json,
        dtoc_state_json = excluded.dtoc_state_json,
        context_pilot_json = excluded.context_pilot_json,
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
    progentPolicy = null,
    recapGraph = null,
    focusState = null,
    dtocState = null,
    contextIndex = null,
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
    const effectiveProgent = progentPolicy && typeof progentPolicy === 'object'
      ? normalizeProgentPolicy(progentPolicy, id)
      : (checkpoint?.progentPolicy ? normalizeProgentPolicy(checkpoint.progentPolicy, id) : null);
    const progentJson = effectiveProgent ? JSON.stringify(effectiveProgent) : '';
    const effectiveRecap = recapGraph && typeof recapGraph === 'object'
      ? normalizeContextGraph(recapGraph, id)
      : (checkpoint?.recapGraph ? normalizeContextGraph(checkpoint.recapGraph, id) : null);
    const recapGraphJson = effectiveRecap ? JSON.stringify(effectiveRecap) : '';
    const effectiveFocus = focusState && typeof focusState === 'object'
      ? normalizeFocusState(focusState)
      : (checkpoint?.focusState ? normalizeFocusState(checkpoint.focusState) : null);
    const focusStateJson = effectiveFocus ? JSON.stringify(effectiveFocus) : '';
    const effectiveDtoc = dtocState && typeof dtocState === 'object'
      ? normalizeDtocState(dtocState)
      : (checkpoint?.dtocState ? normalizeDtocState(checkpoint.dtocState) : null);
    const dtocStateJson = effectiveDtoc ? JSON.stringify(effectiveDtoc) : '';
    const effectiveContextPilot = contextIndex && typeof contextIndex === 'object'
      ? normalizeContextPilotIndex(contextIndex)
      : (checkpoint?.contextIndex ? normalizeContextPilotIndex(checkpoint.contextIndex) : null);
    const contextPilotJson = effectiveContextPilot ? JSON.stringify(effectiveContextPilot) : '';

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
      progentJson,
      recapGraphJson,
      focusStateJson,
      dtocStateJson,
      contextPilotJson,
      assignedQueueSeq,
      nowMs,
      iso,
    });

    const INSERT_RUN_SQL = `INSERT INTO agent_runs (
        run_id, job_id, thread_id, workspace_id, actor_user_id, kind, status, sandbox_mode,
        model_used, fallback_from, current_step, max_steps, slice_rounds, current_round,
        text, tool_calls_json, added_sources_json, pending_tool_json,
        compaction_summary, checkpoint_json, queued_payload_json, progent_policy_json, recap_graph_json, focus_state_json, dtoc_state_json, context_pilot_json, queue_seq, heartbeat_ms,
        error, created_at, updated_at, updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, '', '[]', '[]', '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?)
      ON CONFLICT(run_id) DO UPDATE SET
        status = excluded.status,
        progent_policy_json = excluded.progent_policy_json,
        recap_graph_json = excluded.recap_graph_json,
        focus_state_json = excluded.focus_state_json,
        dtoc_state_json = excluded.dtoc_state_json,
        context_pilot_json = excluded.context_pilot_json,
        heartbeat_ms = excluded.heartbeat_ms,
        updated_at = excluded.updated_at,
        updated_at_ms = excluded.updated_at_ms`;

    const run = runSqliteTx(() => {
      sqliteDb.prepare(INSERT_RUN_SQL).run(...tuple);
      if (hasPg) {
        enqueueSyncOutbox('run_insert', id, { sql: INSERT_RUN_SQL, params: tuple });
      }
      const created = getRun(id);
      const evtType = cleanStatus === 'queued' ? RUN_EVENT_TYPES.QUEUED : RUN_EVENT_TYPES.CREATED;
      appendRunEvent(id, evtType, { seq: 0, status: cleanStatus, run: created });
      return created;
    });

    onAfterCommit(() => scheduleOutboxDrain());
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
    const effectiveProgent = opts.progentPolicy && typeof opts.progentPolicy === 'object'
      ? normalizeProgentPolicy(opts.progentPolicy, id)
      : (opts.checkpoint?.progentPolicy ? normalizeProgentPolicy(opts.checkpoint.progentPolicy, id) : null);
    const progentJson = effectiveProgent ? JSON.stringify(effectiveProgent) : '';
    const effectiveRecap = opts.recapGraph && typeof opts.recapGraph === 'object'
      ? normalizeContextGraph(opts.recapGraph, id)
      : (opts.checkpoint?.recapGraph ? normalizeContextGraph(opts.checkpoint.recapGraph, id) : null);
    const recapGraphJson = effectiveRecap ? JSON.stringify(effectiveRecap) : '';
    const effectiveFocus = opts.focusState && typeof opts.focusState === 'object'
      ? normalizeFocusState(opts.focusState)
      : (opts.checkpoint?.focusState ? normalizeFocusState(opts.checkpoint.focusState) : null);
    const focusStateJson = effectiveFocus ? JSON.stringify(effectiveFocus) : '';
    const effectiveDtoc = opts.dtocState && typeof opts.dtocState === 'object'
      ? normalizeDtocState(opts.dtocState)
      : (opts.checkpoint?.dtocState ? normalizeDtocState(opts.checkpoint.dtocState) : null);
    const dtocStateJson = effectiveDtoc ? JSON.stringify(effectiveDtoc) : '';
    const effectiveContextPilot = opts.contextIndex && typeof opts.contextIndex === 'object'
      ? normalizeContextPilotIndex(opts.contextIndex)
      : (opts.checkpoint?.contextIndex ? normalizeContextPilotIndex(opts.checkpoint.contextIndex) : null);
    const contextPilotJson = effectiveContextPilot ? JSON.stringify(effectiveContextPilot) : '';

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
      progentJson,
      recapGraphJson,
      focusStateJson,
      dtocStateJson,
      contextPilotJson,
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
    await ensureOutboxDrainedForAsync({ retryFailed: false });
    if (hasPendingOutboxForEntity(id)) {
      const local = getRun(id);
      if (local) return local;
    }
    const rows = await pgQuery('SELECT * FROM agent_runs WHERE run_id = ?', [id]);
    const row = rows?.[0];
    if (!row) {
      return hasPendingOutboxForEntity(id) ? getRun(id) : null;
    }
    const stepRows = await pgQuery(
      'SELECT seq, round, kind, tool_name, status, summary, duration_ms, evidence_hash, prev_evidence_hash, libos_meta_json, created_at FROM agent_run_steps WHERE run_id = ? ORDER BY seq ASC LIMIT 500',
      [id]
    );
    const artCntRows = await pgQuery(
      'SELECT COUNT(*) AS cnt FROM run_artifacts WHERE run_id = ?',
      [id]
    );
    if (hasPendingOutboxForEntity(id)) {
      const local = getRun(id);
      if (local) return local;
    }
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
    await ensureOutboxDrainedForAsync({ retryFailed: false });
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
    const pendingKeys = getPendingOutboxEntitySet();
    const out = [];
    const seen = new Set();
    for (const r of rows) {
      seen.add(r.run_id);
      if (pendingKeys.has(r.run_id)) {
        const local = getRun(r.run_id);
        if (local) {
          out.push(local);
          continue;
        }
      }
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
    if (pendingKeys.size > 0) {
      for (const localRun of listRuns({ limit: cap, status, workspaceId })) {
        if (!seen.has(localRun.runId) && pendingKeys.has(localRun.runId)) {
          out.push(localRun);
        }
      }
      out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
      if (out.length > cap) out.length = cap;
    }
    return out;
  };

  const INSERT_STEP_PG_SQL = `INSERT INTO agent_run_steps (
       run_id, workspace_id, seq, round, kind, tool_name, status, summary, duration_ms, checkpoint_json,
       evidence_hash, prev_evidence_hash, libos_meta_json, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(run_id, seq) DO NOTHING`;

  const buildStepEvidenceFields = (runRow, seq, stepNorm, stepData = {}, prevEvidenceHash = '') => {
    const cleanPrev = String(prevEvidenceHash || '').trim() || LIBOS_GENESIS_EVIDENCE_HASH;
    const argsDigestSha256 = stepData.argsDigestSha256 || (stepData.args ? sha256HexSync(JSON.stringify(stepData.args)) : '');
    const outputDigestSha256 = stepData.outputDigestSha256 || (stepNorm.summary ? sha256HexSync(stepNorm.summary) : '');
    const entry = createEvidenceEntrySync({
      runId: runRow.run_id,
      workspaceId: String(runRow.workspace_id || 'default'),
      seq,
      round: stepNorm.round,
      kind: stepNorm.kind,
      toolName: stepNorm.toolName,
      status: stepNorm.status,
      summary: stepNorm.summary,
      authorRole: stepData.authorRole || (stepData.isAutonomous ? 'autonomous_routine' : 'worker'),
      trustRole: stepData.trustRole || 'self_authored',
      artifactKind: stepData.artifactKind || '',
      artifactKey: stepData.artifactKey || '',
      contentDigestSha256: stepData.contentDigestSha256 || '',
      argsDigestSha256,
      outputDigestSha256,
      ifcLabel: stepData.ifcLabel || null,
      effectClasses: Array.isArray(stepData.effectClasses) ? stepData.effectClasses : [],
      progentRuleHash: stepData.progentRuleHash || '',
      prevEvidenceHash: cleanPrev,
      createdAt: stepNorm.createdAt,
    }, cleanPrev);
    return {
      evidenceHash: entry.evidenceHash,
      prevEvidenceHash: entry.prevEvidenceHash,
      libosMetaJson: JSON.stringify(entry),
      entry,
    };
  };

  const appendStep = (runId, stepData = {}) => {
    const id = String(runId || '').trim();
    const norm = runSqliteTx(() => {
      const row = sqliteDb.prepare('SELECT * FROM agent_runs WHERE run_id = ?').get(id);
      if (!row) return null;
      const maxRow = sqliteDb
        .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM agent_run_steps WHERE run_id = ?')
        .get(id);
      const nextSeq = Number(maxRow?.max_seq || 0) + 1;
      const prevRow = nextSeq > 1
        ? sqliteDb
          .prepare('SELECT evidence_hash FROM agent_run_steps WHERE run_id = ? AND seq < ? ORDER BY seq DESC LIMIT 1')
          .get(id, nextSeq)
        : null;
      const nowMs = nowFn();
      const iso = new Date(nowMs).toISOString();
      const stepNorm = normalizeRunStepRecord({ ...stepData, seq: nextSeq, createdAt: iso }, nextSeq);
      const cpStr = stepData.checkpoint ? JSON.stringify(sanitizeCheckpointTokens(stepData.checkpoint)).slice(0, 120_000) : '';
      const nextRound = Math.max(Number(row.current_round || 0), stepNorm.round);
      const evFields = buildStepEvidenceFields(row, stepNorm.seq, stepNorm, stepData, prevRow?.evidence_hash || '');

      sqliteDb
        .prepare(
          `INSERT INTO agent_run_steps (
             run_id, seq, round, kind, tool_name, status, summary, duration_ms, checkpoint_json,
             evidence_hash, prev_evidence_hash, libos_meta_json, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          stepNorm.seq,
          stepNorm.round,
          stepNorm.kind,
          stepNorm.toolName,
          stepNorm.status,
          stepNorm.summary,
          stepNorm.durationMs,
          cpStr,
          evFields.evidenceHash,
          evFields.prevEvidenceHash,
          evFields.libosMetaJson,
          stepNorm.createdAt
        );
      sqliteDb
        .prepare('UPDATE agent_runs SET current_step = ?, current_round = ?, heartbeat_ms = ?, updated_at = ?, updated_at_ms = ? WHERE run_id = ?')
        .run(stepNorm.seq, nextRound, nowMs, iso, nowMs, id);

      if (hasPg) {
        enqueueSyncOutbox('run_step_insert', id, {
          sql: INSERT_STEP_PG_SQL,
          params: [
            id,
            String(row.workspace_id || 'default'),
            stepNorm.seq,
            stepNorm.round,
            stepNorm.kind,
            stepNorm.toolName,
            stepNorm.status,
            stepNorm.summary,
            stepNorm.durationMs,
            cpStr,
            evFields.evidenceHash,
            evFields.prevEvidenceHash,
            evFields.libosMetaJson,
            stepNorm.createdAt,
          ],
        });
        enqueueSyncOutbox('run_step_progress', id, {
          sql: 'UPDATE agent_runs SET current_step = ?, current_round = ?, heartbeat_ms = ?, updated_at = ?, updated_at_ms = ? WHERE run_id = ?',
          params: [stepNorm.seq, nextRound, nowMs, iso, nowMs, id],
        });
      }

      const stepWithEv = {
        ...stepNorm,
        evidenceHash: evFields.evidenceHash,
        prevEvidenceHash: evFields.prevEvidenceHash,
        libos: evFields.entry,
      };
      const eventType = String(stepData.eventType || RUN_EVENT_TYPES.STEP);
      appendRunEvent(id, eventType, { seq: stepNorm.seq, step: stepWithEv, runId: id });
      return stepWithEv;
    });
    if (norm) onAfterCommit(() => scheduleOutboxDrain());
    return norm;
  };

  const appendStepAsync = async (runId, stepData = {}) => {
    const id = String(runId || '').trim();
    if (!hasPg) return appendStep(id, stepData);
    await ensureOutboxDrainedForAsync({ retryFailed: false });
    if (hasPendingOutboxForEntity(id)) {
      return appendStep(id, stepData);
    }
    const rows = await pgQuery('SELECT * FROM agent_runs WHERE run_id = ?', [id]);
    const row = rows?.[0];
    if (!row) return null;
    const maxRows = await pgQuery(
      'SELECT COALESCE(MAX(seq), 0) AS max_seq FROM agent_run_steps WHERE run_id = ?',
      [id]
    );
    const nextSeq = Number(maxRows?.[0]?.max_seq || 0) + 1;
    const prevRows = nextSeq > 1
      ? await pgQuery(
        'SELECT evidence_hash FROM agent_run_steps WHERE run_id = ? AND seq < ? ORDER BY seq DESC LIMIT 1',
        [id, nextSeq]
      )
      : [];
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const norm = normalizeRunStepRecord({ ...stepData, seq: nextSeq, createdAt: iso }, nextSeq);
    const cpStr = stepData.checkpoint ? JSON.stringify(sanitizeCheckpointTokens(stepData.checkpoint)).slice(0, 120_000) : '';
    const nextRound = Math.max(Number(row.current_round || 0), norm.round);
    const evFields = buildStepEvidenceFields(row, norm.seq, norm, stepData, prevRows?.[0]?.evidence_hash || '');

    await pgExec(INSERT_STEP_PG_SQL, [
      id,
      String(row.workspace_id || 'default'),
      norm.seq,
      norm.round,
      norm.kind,
      norm.toolName,
      norm.status,
      norm.summary,
      norm.durationMs,
      cpStr,
      evFields.evidenceHash,
      evFields.prevEvidenceHash,
      evFields.libosMetaJson,
      norm.createdAt,
    ]);
    await pgExec(
      'UPDATE agent_runs SET current_step = ?, current_round = ?, heartbeat_ms = ?, updated_at = ?, updated_at_ms = ? WHERE run_id = ?',
      [norm.seq, nextRound, nowMs, iso, nowMs, id]
    );
    try {
      if (!hasPendingOutboxForEntity(id)) {
        mirrorRunRowToSqlite({ ...row, current_step: norm.seq, current_round: nextRound, heartbeat_ms: nowMs, updated_at: iso, updated_at_ms: nowMs });
        sqliteDb
          .prepare(
            `INSERT INTO agent_run_steps (
               run_id, seq, round, kind, tool_name, status, summary, duration_ms, checkpoint_json,
               evidence_hash, prev_evidence_hash, libos_meta_json, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
            cpStr,
            evFields.evidenceHash,
            evFields.prevEvidenceHash,
            evFields.libosMetaJson,
            norm.createdAt
          );
      }
    } catch (_err) { logSwallowed('server-runs:L1494', _err); }
    const stepWithEv = {
      ...norm,
      evidenceHash: evFields.evidenceHash,
      prevEvidenceHash: evFields.prevEvidenceHash,
      libos: evFields.entry,
    };
    const eventType = String(stepData.eventType || RUN_EVENT_TYPES.STEP);
    await appendRunEventAsync(id, eventType, { seq: norm.seq, step: stepWithEv, runId: id });
    return stepWithEv;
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
    const progentPolicyJson = patch.progentPolicy !== undefined
      ? (patch.progentPolicy ? JSON.stringify(normalizeProgentPolicy(patch.progentPolicy, row.run_id)) : '')
      : (typeof row.progent_policy_json === 'string' ? row.progent_policy_json : JSON.stringify(row.progent_policy_json || ''));
    const resolvedRecapSource = patch.recapGraph !== undefined
      ? patch.recapGraph
      : (patch.checkpoint?.recapGraph || undefined);
    const recapGraphJson = resolvedRecapSource !== undefined
      ? (resolvedRecapSource ? JSON.stringify(normalizeContextGraph(resolvedRecapSource, row.run_id)) : '')
      : (typeof row.recap_graph_json === 'string' ? row.recap_graph_json : JSON.stringify(row.recap_graph_json || ''));
    const resolvedFocusSource = patch.focusState !== undefined
      ? patch.focusState
      : (patch.checkpoint?.focusState || undefined);
    const focusStateJson = resolvedFocusSource !== undefined
      ? (resolvedFocusSource ? JSON.stringify(normalizeFocusState(resolvedFocusSource)) : '')
      : (typeof row.focus_state_json === 'string' ? row.focus_state_json : JSON.stringify(row.focus_state_json || ''));
    const resolvedDtocSource = patch.dtocState !== undefined
      ? patch.dtocState
      : (patch.checkpoint?.dtocState || undefined);
    const dtocStateJson = resolvedDtocSource !== undefined
      ? (resolvedDtocSource ? JSON.stringify(normalizeDtocState(resolvedDtocSource)) : '')
      : (typeof row.dtoc_state_json === 'string' ? row.dtoc_state_json : JSON.stringify(row.dtoc_state_json || ''));
    const resolvedContextPilotSource = patch.contextIndex !== undefined
      ? patch.contextIndex
      : (patch.checkpoint?.contextIndex || undefined);
    const contextPilotJson = resolvedContextPilotSource !== undefined
      ? (resolvedContextPilotSource ? JSON.stringify(normalizeContextPilotIndex(resolvedContextPilotSource)) : '')
      : (typeof row.context_pilot_json === 'string' ? row.context_pilot_json : JSON.stringify(row.context_pilot_json || ''));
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
        progentPolicyJson,
        recapGraphJson,
        focusStateJson,
        dtocStateJson,
        contextPilotJson,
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
        queued_payload_json = ?, progent_policy_json = ?, recap_graph_json = ?, focus_state_json = ?, dtoc_state_json = ?, context_pilot_json = ?, heartbeat_ms = ?, error = ?, updated_at = ?, updated_at_ms = ?
    WHERE run_id = ?`;

  const updateRunState = (runId, nextState, patch = {}) => {
    const id = String(runId || '').trim();
    const updated = runSqliteTx(() => {
      const row = sqliteDb.prepare('SELECT * FROM agent_runs WHERE run_id = ?').get(id);
      if (!row) return null;
      const comp = applyRunStateUpdateFields(row, nextState, patch);
      if (comp.skip) return serializeRunRow(row);

      sqliteDb.prepare(UPDATE_RUN_SQL).run(...comp.params, id);
      if (hasPg) {
        enqueueSyncOutbox('run_state_update', id, {
          sql: UPDATE_RUN_SQL,
          params: [...comp.params, id],
        });
      }

      const nextRun = getRun(id);
      appendRunEvent(
        id,
        isTerminalRunState(comp.targetState) ? RUN_EVENT_TYPES.SETTLED : RUN_EVENT_TYPES.STATE,
        {
          seq: nextRun?.currentStep || 0,
          status: comp.targetState,
          run: nextRun,
        }
      );
      return nextRun;
    });
    if (updated) onAfterCommit(() => scheduleOutboxDrain());
    return updated;
  };

  const updateRunStateAsync = async (runId, nextState, patch = {}) => {
    const id = String(runId || '').trim();
    if (!hasPg) return updateRunState(id, nextState, patch);
    await ensureOutboxDrainedForAsync({ retryFailed: false });
    // Keep FIFO persistency order with any un-flushed outbox writes (e.g., pending artifact_upsert before checkpoint)
    if (hasAnyPendingOutbox()) {
      return updateRunState(id, nextState, patch);
    }
    const rows = await pgQuery('SELECT * FROM agent_runs WHERE run_id = ?', [id]);
    const row = rows?.[0];
    if (!row) return null;
    const comp = applyRunStateUpdateFields(row, nextState, patch);
    if (comp.skip) return getRunAsync(id);
    await pgExec(UPDATE_RUN_SQL, [...comp.params, id]);
    try {
      if (!hasPendingOutboxForEntity(id)) {
        sqliteDb.prepare(UPDATE_RUN_SQL).run(...comp.params, id);
      }
    } catch (_err) { logSwallowed('server-runs:L1648', _err); }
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

  const UPDATE_PROGENT_POLICY_SQL = 'UPDATE agent_runs SET progent_policy_json = ?, updated_at = ?, updated_at_ms = ? WHERE run_id = ?';

  const narrowRunProgentPolicy = (runId, delta = {}, { actor = 'system', reason = 'Monotonic confinement update', round = 0 } = {}) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return { ok: false, error: 'Invalid runId.' };
    let result = null;
    runSqliteTx(() => {
      const row = sqliteDb.prepare('SELECT * FROM agent_runs WHERE run_id = ?').get(id);
      if (!row) {
        result = { ok: false, error: 'Run not found.' };
        return;
      }
      const existing = safeParseJson(row.progent_policy_json, null);
      const curPolicy = existing ? normalizeProgentPolicy(existing, id) : normalizeProgentPolicy({ runId: id }, id);
      const narrowRes = narrowProgentPolicy(curPolicy, delta, {
        actor,
        reason,
        strictRejectWidening: true,
      });
      if (!narrowRes.ok) {
        result = {
          ok: false,
          widenedAttempted: true,
          rejectedWidenings: narrowRes.rejectedWidenings || [],
          policy: curPolicy,
          error: narrowRes.error,
        };
        return;
      }
      const nowMs = nowFn();
      const iso = new Date(nowMs).toISOString();
      const json = JSON.stringify(narrowRes.policy);
      sqliteDb.prepare(UPDATE_PROGENT_POLICY_SQL).run(json, iso, nowMs, id);
      if (hasPg) {
        enqueueSyncOutbox('run_progent_update', id, {
          sql: UPDATE_PROGENT_POLICY_SQL,
          params: [json, iso, nowMs, id],
        });
      }
      appendStep(id, {
        round: Number(round || row.current_round || 0),
        kind: 'progent_narrow',
        toolName: 'narrow_run_policy',
        status: 'done',
        summary: `Progent policy narrowed to rev ${narrowRes.policy.revision}: ${String(reason || '').slice(0, 120)}`,
        eventType: RUN_EVENT_TYPES.STEP,
      });
      appendRunEvent(id, 'progent_policy', {
        op: 'narrow',
        revision: narrowRes.policy.revision,
        policyDigestSha256: narrowRes.policy.policyDigestSha256,
        actor,
        reason,
        runId: id,
      });
      result = {
        ok: true,
        policy: narrowRes.policy,
        run: getRun(id),
      };
    });
    if (result?.ok) onAfterCommit(() => scheduleOutboxDrain());
    return result || { ok: false, error: 'Unable to narrow run policy.' };
  };

  const narrowRunProgentPolicyAsync = async (runId, delta = {}, opts = {}) => {
    if (!hasPg) return narrowRunProgentPolicy(runId, delta, opts);
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return { ok: false, error: 'Invalid runId.' };
    await ensureOutboxDrainedForAsync({ retryFailed: false });
    if (hasPendingOutboxForEntity(id)) return narrowRunProgentPolicy(id, delta, opts);
    const rows = await pgQuery('SELECT * FROM agent_runs WHERE run_id = ?', [id]);
    const row = rows?.[0];
    if (!row) return { ok: false, error: 'Run not found.' };
    const existing = safeParseJson(row.progent_policy_json, null);
    const curPolicy = existing ? normalizeProgentPolicy(existing, id) : normalizeProgentPolicy({ runId: id }, id);
    const narrowRes = narrowProgentPolicy(curPolicy, delta, {
      actor: opts.actor || 'system',
      reason: opts.reason || 'Monotonic confinement update',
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
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const json = JSON.stringify(narrowRes.policy);
    await pgExec(UPDATE_PROGENT_POLICY_SQL, [json, iso, nowMs, id]);
    try {
      if (!hasPendingOutboxForEntity(id)) {
        sqliteDb.prepare(UPDATE_PROGENT_POLICY_SQL).run(json, iso, nowMs, id);
      }
    } catch (_err) { logSwallowed('server-runs:L1760', _err); }
    await appendStepAsync(id, {
      round: Number(opts.round || row.current_round || 0),
      kind: 'progent_narrow',
      toolName: 'narrow_run_policy',
      status: 'done',
      summary: `Progent policy narrowed to rev ${narrowRes.policy.revision}: ${String(opts.reason || '').slice(0, 120)}`,
    });
    await appendRunEventAsync(id, 'progent_policy', {
      op: 'narrow',
      revision: narrowRes.policy.revision,
      policyDigestSha256: narrowRes.policy.policyDigestSha256,
      actor: opts.actor || 'system',
      reason: opts.reason || '',
      runId: id,
    });
    return { ok: true, policy: narrowRes.policy, run: await getRunAsync(id) };
  };

  const widenRunProgentPolicyWithAuth = (runId, opts = {}) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return { ok: false, error: 'Invalid runId.' };
    let result = null;
    runSqliteTx(() => {
      const row = sqliteDb.prepare('SELECT * FROM agent_runs WHERE run_id = ?').get(id);
      if (!row) {
        result = { ok: false, error: 'Run not found.' };
        return;
      }
      const existing = safeParseJson(row.progent_policy_json, null);
      const curPolicy = existing ? normalizeProgentPolicy(existing, id) : normalizeProgentPolicy({ runId: id }, id);
      const widenRes = widenProgentPolicyWithAuthorization(curPolicy, opts);
      if (!widenRes.ok) {
        result = widenRes;
        return;
      }
      const nowMs = nowFn();
      const iso = new Date(nowMs).toISOString();
      const json = JSON.stringify(widenRes.policy);
      sqliteDb.prepare(UPDATE_PROGENT_POLICY_SQL).run(json, iso, nowMs, id);
      if (hasPg) {
        enqueueSyncOutbox('run_progent_update', id, {
          sql: UPDATE_PROGENT_POLICY_SQL,
          params: [json, iso, nowMs, id],
        });
      }
      appendStep(id, {
        round: Number(opts.round || row.current_round || 0),
        kind: 'progent_widen',
        toolName: String(opts.toolName || 'reauth'),
        status: 'done',
        summary: `Progent Passkey re-auth widened policy to rev ${widenRes.policy.revision} (${widenRes.wideningApplied.join(', ') || opts.toolName || 'grant'})`,
      });
      appendRunEvent(id, 'progent_policy', {
        op: 'widen_authorized',
        revision: widenRes.policy.revision,
        policyDigestSha256: widenRes.policy.policyDigestSha256,
        grant: widenRes.grant,
        runId: id,
      });
      result = {
        ok: true,
        grant: widenRes.grant,
        wideningApplied: widenRes.wideningApplied,
        policy: widenRes.policy,
        run: getRun(id),
      };
    });
    if (result?.ok) onAfterCommit(() => scheduleOutboxDrain());
    return result || { ok: false, error: 'Unable to authorize run policy widening.' };
  };

  const widenRunProgentPolicyWithAuthAsync = async (runId, opts = {}) => {
    if (!hasPg) return widenRunProgentPolicyWithAuth(runId, opts);
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return { ok: false, error: 'Invalid runId.' };
    await ensureOutboxDrainedForAsync({ retryFailed: false });
    if (hasPendingOutboxForEntity(id)) return widenRunProgentPolicyWithAuth(id, opts);
    const rows = await pgQuery('SELECT * FROM agent_runs WHERE run_id = ?', [id]);
    const row = rows?.[0];
    if (!row) return { ok: false, error: 'Run not found.' };
    const existing = safeParseJson(row.progent_policy_json, null);
    const curPolicy = existing ? normalizeProgentPolicy(existing, id) : normalizeProgentPolicy({ runId: id }, id);
    const widenRes = widenProgentPolicyWithAuthorization(curPolicy, opts);
    if (!widenRes.ok) return widenRes;
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const json = JSON.stringify(widenRes.policy);
    await pgExec(UPDATE_PROGENT_POLICY_SQL, [json, iso, nowMs, id]);
    try {
      if (!hasPendingOutboxForEntity(id)) {
        sqliteDb.prepare(UPDATE_PROGENT_POLICY_SQL).run(json, iso, nowMs, id);
      }
    } catch (_err) { logSwallowed('server-runs:L1853', _err); }
    await appendStepAsync(id, {
      round: Number(opts.round || row.current_round || 0),
      kind: 'progent_widen',
      toolName: String(opts.toolName || 'reauth'),
      status: 'done',
      summary: `Progent Passkey re-auth widened policy to rev ${widenRes.policy.revision}`,
    });
    await appendRunEventAsync(id, 'progent_policy', {
      op: 'widen_authorized',
      revision: widenRes.policy.revision,
      policyDigestSha256: widenRes.policy.policyDigestSha256,
      grant: widenRes.grant,
      runId: id,
    });
    return {
      ok: true,
      grant: widenRes.grant,
      wideningApplied: widenRes.wideningApplied,
      policy: widenRes.policy,
      run: await getRunAsync(id),
    };
  };

  const HEARTBEAT_SQL = "UPDATE agent_runs SET heartbeat_ms = ?, updated_at_ms = ?, updated_at = ? WHERE run_id = ? AND status = 'running'";

  const touchHeartbeat = (runId, ts = nowFn()) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return;
    const iso = new Date(ts).toISOString();
    try {
      runSqliteTx(() => {
        const res = sqliteDb.prepare(HEARTBEAT_SQL).run(ts, ts, iso, id);
        if (hasPg && Number(res?.changes || 0) > 0) {
          enqueueSyncOutbox(
            'run_heartbeat',
            id,
            { sql: HEARTBEAT_SQL, params: [ts, ts, iso, id] },
            { coalesceOpType: 'run_heartbeat' }
          );
        }
      });
      onAfterCommit(() => scheduleOutboxDrain());
    } catch (_err) { logSwallowed('server-runs:L1896', _err); }
  };

  const countActiveRunningRuns = ({ workspaceId = '' } = {}) => {
    try {
      const cleanWs = String(workspaceId || '').trim();
      const row = cleanWs
        ? sqliteDb.prepare("SELECT COUNT(*) AS cnt FROM agent_runs WHERE workspace_id = ? AND status = 'running'").get(cleanWs)
        : sqliteDb.prepare("SELECT COUNT(*) AS cnt FROM agent_runs WHERE status = 'running'").get();
      return Number(row?.cnt || 0);
    } catch (_err) { logSwallowed('server-runs:L1906', _err); return 0; }
  };

  const countActiveRunningRunsAsync = async ({ workspaceId = '' } = {}) => {
    if (!hasPg) return countActiveRunningRuns({ workspaceId });
    try {
      const cleanWs = String(workspaceId || '').trim();
      const rows = cleanWs
        ? await pgQuery("SELECT COUNT(*) AS cnt FROM agent_runs WHERE workspace_id = ? AND status = 'running'", [cleanWs])
        : await pgQuery("SELECT COUNT(*) AS cnt FROM agent_runs WHERE status = 'running'");
      return Number(rows?.[0]?.cnt || 0);
    } catch (_err) { logSwallowed('server-runs:L1919', _err); return 0; }
  };

  const hasValidCheckpointShape = cp =>
    Boolean(cp && typeof cp === 'object' && (Array.isArray(cp.loopContents) || Boolean(cp.ropeRootHash)));

  const reapStaleRuns = ({
    staleMs = DEFAULT_STALE_HEARTBEAT_MS,
    forceOrphaned = false,
    isInMemoryActiveFn = null,
    resolveFallbackCheckpointFn = null,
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
      let cp = safeParseJson(row.checkpoint_json, null);
      let usedFallback = false;
      if (!hasValidCheckpointShape(cp) && typeof resolveFallbackCheckpointFn === 'function') {
        try {
          const fallbackCp = resolveFallbackCheckpointFn(row);
          if (hasValidCheckpointShape(fallbackCp)) {
            cp = fallbackCp;
            usedFallback = true;
          }
        } catch (_err) { logSwallowed('server-runs:L1956', _err); }
      }
      if (hasValidCheckpointShape(cp)) {
        appendStep(row.run_id, {
          round: Number(cp.round || row.current_round || 0),
          kind: 'reaper',
          toolName: 'crash_recovery',
          status: 'paused_resumable',
          summary: usedFallback
            ? 'Recovered interrupted run from companion job checkpoint; queued for auto-resume.'
            : 'Recovered interrupted run from last checkpoint; queued for auto-resume.',
        });
        const updated = updateRunState(row.run_id, 'paused_resumable', {
          ...(usedFallback ? { checkpoint: cp, currentRound: Number(cp.round || row.current_round || 0) } : {}),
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
    resolveFallbackCheckpointFn = null,
  } = {}) => {
    if (hasPg) {
      await ensureOutboxDrainedForAsync({ retryFailed: true });
    }
    const nowMs = nowFn();
    const useLocalFallback = !hasPg || hasAnyPendingOutbox();
    const rows = useLocalFallback
      ? sqliteDb.prepare("SELECT * FROM agent_runs WHERE status = 'running' ORDER BY updated_at_ms ASC LIMIT 100").all()
      : await pgQuery("SELECT * FROM agent_runs WHERE status = 'running' ORDER BY updated_at_ms ASC LIMIT 100");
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
      let cp = safeParseJson(row.checkpoint_json, null);
      let usedFallback = false;
      if (!hasValidCheckpointShape(cp) && typeof resolveFallbackCheckpointFn === 'function') {
        try {
          const fallbackCp = await Promise.resolve(resolveFallbackCheckpointFn(row));
          if (hasValidCheckpointShape(fallbackCp)) {
            cp = fallbackCp;
            usedFallback = true;
          }
        } catch (_err) { logSwallowed('server-runs:L2028', _err); }
      }
      if (hasValidCheckpointShape(cp)) {
        const stepData = {
          round: Number(cp.round || row.current_round || 0),
          kind: 'reaper',
          toolName: 'crash_recovery',
          status: 'paused_resumable',
          summary: usedFallback
            ? 'Recovered interrupted run from companion job checkpoint; queued for auto-resume.'
            : 'Recovered interrupted run from last checkpoint; queued for auto-resume.',
        };
        const patch = {
          ...(usedFallback ? { checkpoint: cp, currentRound: Number(cp.round || row.current_round || 0) } : {}),
          error: 'Interrupted prior to completion; resumable from last checkpoint.',
          pendingToolAction: null,
        };
        if (useLocalFallback || hasAnyPendingOutbox()) {
          appendStep(row.run_id, stepData);
          const updated = updateRunState(row.run_id, 'paused_resumable', patch);
          if (updated) reaped.push(updated);
        } else {
          await appendStepAsync(row.run_id, stepData);
          const updated = await updateRunStateAsync(row.run_id, 'paused_resumable', patch);
          if (updated) reaped.push(updated);
        }
      } else {
        const stepData = {
          round: Number(row.current_round || 0),
          kind: 'reaper',
          toolName: 'crash_recovery',
          status: 'failed',
          summary: 'Interrupted before any round checkpoint could be persisted.',
        };
        const patch = {
          error: 'Interrupted before any round checkpoint was saved.',
          pendingToolAction: null,
        };
        if (useLocalFallback || hasAnyPendingOutbox()) {
          appendStep(row.run_id, stepData);
          const updated = updateRunState(row.run_id, 'failed', patch);
          if (updated) reaped.push(updated);
        } else {
          await appendStepAsync(row.run_id, stepData);
          const updated = await updateRunStateAsync(row.run_id, 'failed', patch);
          if (updated) reaped.push(updated);
        }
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
    await ensureOutboxDrainedForAsync({ retryFailed: false });
    if (hasAnyPendingOutbox()) {
      return selectNextRunnable({ maxConcurrent });
    }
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
    const statuses =
      Array.isArray(expectedStatuses) && expectedStatuses.length
        ? expectedStatuses
        : ['queued', 'paused_resumable', 'waiting_approval'];
    if (!hasPg) {
      return runSqliteTx(() => {
        const row = sqliteDb.prepare('SELECT status FROM agent_runs WHERE run_id = ?').get(id);
        if (!row || !statuses.includes(normalizeRunState(row.status))) return null;
        return updateRunState(id, 'running');
      });
    }
    await ensureOutboxDrainedForAsync({ retryFailed: false });
    if (hasAnyPendingOutbox()) {
      return runSqliteTx(() => {
        const row = sqliteDb.prepare('SELECT status FROM agent_runs WHERE run_id = ?').get(id);
        if (!row || !statuses.includes(normalizeRunState(row.status))) return null;
        return updateRunState(id, 'running');
      });
    }
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const ph = statuses.map(() => '?').join(', ');
    const rows = await pgQuery(
      `UPDATE agent_runs
       SET status = 'running', heartbeat_ms = ?, updated_at = ?, updated_at_ms = ?
       WHERE run_id = ? AND status IN (${ph})
       RETURNING *`,
      [nowMs, iso, nowMs, id, ...statuses]
    );
    const row = rows?.[0];
    if (!row) return null;
    if (!hasPendingOutboxForEntity(id)) {
      mirrorRunRowToSqlite(row);
    }
    return getRunAsync(id);
  };

  const resolveArtifactIfcInputs = (cleanTool, { confidentiality, integrity, ifcLabel, ifcMeta } = {}) => {
    const cleanMeta = ifcMeta && typeof ifcMeta === 'object' && !Array.isArray(ifcMeta) ? ifcMeta : {};
    const inferred = cleanTool ? classifySourceIfcLabel(cleanTool, cleanMeta) : { confidentiality: 'internal', integrity: 'trusted_internal' };
    const normConf = normalizeConfidentiality(
      ifcLabel?.confidentiality ?? confidentiality ?? inferred.confidentiality,
      inferred.confidentiality
    );
    const normInteg = normalizeIntegrity(
      ifcLabel?.integrity ?? integrity ?? inferred.integrity,
      inferred.integrity
    );
    const ifcMetaJson = JSON.stringify(cleanMeta);
    return { confidentiality: normConf, integrity: normInteg, ifcLabel: { confidentiality: normConf, integrity: normInteg }, ifcMeta: cleanMeta, ifcMetaJson };
  };

  const saveArtifact = ({
    artifactId = '',
    runId = '',
    workspaceId = 'default',
    toolName = '',
    round = 0,
    content = '',
    confidentiality = '',
    integrity = '',
    ifcLabel = null,
    ifcMeta = null,
  } = {}) => {
    const id = isValidRunArtifactId(artifactId)
      ? String(artifactId).trim()
      : `art-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const cleanRunId = String(runId || '').trim();
    const body = String(content ?? '');
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const cleanTool = String(toolName || '').slice(0, 120);
    const cleanRound = Math.max(0, Number(round) || 0);
    const byteLen = Buffer.byteLength(body, 'utf8');
    const remoteObj = shouldUseRemoteObjectStore();
    const ifcResolved = resolveArtifactIfcInputs(cleanTool, { confidentiality, integrity, ifcLabel, ifcMeta });

    const outObj = runSqliteTx(() => {
      const runRow = cleanRunId ? sqliteDb.prepare('SELECT workspace_id FROM agent_runs WHERE run_id = ?').get(cleanRunId) : null;
      const cleanWs = String(workspaceId || runRow?.workspace_id || 'default').slice(0, 48) || 'default';
      const objectKey = remoteObj
        ? `tenants/${cleanWs}/run-artifacts/${cleanRunId || 'orphan'}/${id}.txt`
        : '';

      sqliteDb
        .prepare(
          `INSERT INTO run_artifacts (artifact_id, run_id, workspace_id, tool_name, round, content, object_key, byte_length, confidentiality, integrity, ifc_meta_json, created_at, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(artifact_id) DO UPDATE SET
             content = excluded.content,
             object_key = excluded.object_key,
             byte_length = excluded.byte_length,
             confidentiality = excluded.confidentiality,
             integrity = excluded.integrity,
             ifc_meta_json = excluded.ifc_meta_json,
             updated_at_ms = excluded.updated_at_ms`
        )
        .run(
          id,
          cleanRunId,
          cleanWs,
          cleanTool,
          cleanRound,
          body,
          objectKey,
          byteLen,
          ifcResolved.confidentiality,
          ifcResolved.integrity,
          ifcResolved.ifcMetaJson,
          iso,
          nowMs
        );

      if (hasPg || remoteObj) {
        enqueueSyncOutbox(
          'artifact_upsert',
          `art:${id}`,
          {
            artifactId: id,
            runId: cleanRunId,
            workspaceId: cleanWs,
            toolName: cleanTool,
            round: cleanRound,
            body,
            objectKey,
            byteLen,
            confidentiality: ifcResolved.confidentiality,
            integrity: ifcResolved.integrity,
            ifcMetaJson: ifcResolved.ifcMetaJson,
            iso,
            updatedAtMs: nowMs,
          },
          { coalesceOpType: 'artifact_upsert' }
        );
      }

      return {
        ok: true,
        artifactId: id,
        runId: cleanRunId,
        toolName: cleanTool,
        round: cleanRound,
        byteLength: byteLen,
        objectKey,
        confidentiality: ifcResolved.confidentiality,
        integrity: ifcResolved.integrity,
        ifcLabel: ifcResolved.ifcLabel,
        ifcMeta: ifcResolved.ifcMeta,
        createdAt: iso,
      };
    });

    onAfterCommit(() => scheduleOutboxDrain());
    return outObj;
  };

  const saveArtifactAsync = async ({
    artifactId = '',
    runId = '',
    workspaceId = 'default',
    toolName = '',
    round = 0,
    content = '',
    confidentiality = '',
    integrity = '',
    ifcLabel = null,
    ifcMeta = null,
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
    const ifcResolved = resolveArtifactIfcInputs(cleanTool, { confidentiality, integrity, ifcLabel, ifcMeta });
    let objectKey = '';
    if (shouldUseRemoteObjectStore()) {
      const putRes = await objectStore.putObject(cleanWs, 'run-artifacts', `${cleanRunId || 'orphan'}/${id}.txt`, Buffer.from(body, 'utf8'), 'text/plain; charset=utf-8');
      objectKey = String(putRes?.key || `tenants/${cleanWs}/run-artifacts/${cleanRunId || 'orphan'}/${id}.txt`);
    }
    if (hasPg) {
      const pgBody = objectKey ? '' : body;
      await pgExec(
        `INSERT INTO run_artifacts (artifact_id, run_id, workspace_id, tool_name, round, content, object_key, byte_length, confidentiality, integrity, ifc_meta_json, created_at, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(artifact_id) DO UPDATE SET
           content = excluded.content,
           object_key = excluded.object_key,
           byte_length = excluded.byte_length,
           confidentiality = excluded.confidentiality,
           integrity = excluded.integrity,
           ifc_meta_json = excluded.ifc_meta_json,
           updated_at_ms = excluded.updated_at_ms`,
        [
          id,
          cleanRunId,
          cleanWs,
          cleanTool,
          cleanRound,
          pgBody,
          objectKey,
          byteLen,
          ifcResolved.confidentiality,
          ifcResolved.integrity,
          ifcResolved.ifcMetaJson,
          iso,
          nowMs,
        ]
      );
    }
    try {
      sqliteDb
        .prepare(
          `INSERT INTO run_artifacts (artifact_id, run_id, workspace_id, tool_name, round, content, object_key, byte_length, confidentiality, integrity, ifc_meta_json, created_at, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(artifact_id) DO UPDATE SET
             content = excluded.content,
             object_key = excluded.object_key,
             byte_length = excluded.byte_length,
             confidentiality = excluded.confidentiality,
             integrity = excluded.integrity,
             ifc_meta_json = excluded.ifc_meta_json,
             updated_at_ms = excluded.updated_at_ms`
        )
        .run(
          id,
          cleanRunId,
          cleanWs,
          cleanTool,
          cleanRound,
          body,
          objectKey,
          byteLen,
          ifcResolved.confidentiality,
          ifcResolved.integrity,
          ifcResolved.ifcMetaJson,
          iso,
          nowMs
        );
    } catch (_err) { logSwallowed('server-runs:L2364', _err); }
    return {
      ok: true,
      artifactId: id,
      runId: cleanRunId,
      toolName: cleanTool,
      round: cleanRound,
      byteLength: byteLen,
      objectKey,
      confidentiality: ifcResolved.confidentiality,
      integrity: ifcResolved.integrity,
      ifcLabel: ifcResolved.ifcLabel,
      ifcMeta: ifcResolved.ifcMeta,
      createdAt: iso,
    };
  };

  const sliceArtifactRow = (row, full, { offsetChars = 0, maxChars = 12_000, allowLargeSlice = false } = {}) => {
    const start = Math.max(0, Number(offsetChars) || 0);
    const capLimit = allowLargeSlice ? 256_000 : 32_000;
    const limit = Math.max(256, Math.min(capLimit, Number(maxChars) || 12_000));
    const slice = full.slice(start, start + limit);
    const nextOffsetChars = start + slice.length;
    const confidentiality = normalizeConfidentiality(row.confidentiality, 'internal');
    const integrity = normalizeIntegrity(row.integrity, 'trusted_internal');
    const ifcMeta = safeParseJson(row.ifc_meta_json, {});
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
      confidentiality,
      integrity,
      ifcLabel: { confidentiality, integrity },
      ifcMeta,
      createdAt: row.created_at,
    };
  };

  const getArtifact = (artifactId, { runId = '', offsetChars = 0, maxChars = 12_000, allowLargeSlice = false } = {}) => {
    const id = String(artifactId || '').trim();
    if (!isValidRunArtifactId(id)) {
      return { ok: false, error: 'Invalid artifactId format.' };
    }
    let row = runId
      ? sqliteDb.prepare('SELECT * FROM run_artifacts WHERE artifact_id = ? AND run_id = ?').get(id, String(runId).trim())
      : sqliteDb.prepare('SELECT * FROM run_artifacts WHERE artifact_id = ?').get(id);
    if (!row && runId && (id.startsWith('artca_') || id.startsWith('art_ch-'))) {
      const reqRun = sqliteDb.prepare('SELECT workspace_id FROM agent_runs WHERE run_id = ?').get(String(runId).trim());
      const reqWs = String(reqRun?.workspace_id || '').trim();
      if (reqWs) {
        row = sqliteDb.prepare('SELECT * FROM run_artifacts WHERE artifact_id = ? AND workspace_id = ?').get(id, reqWs);
      }
    }
    if (!row) {
      return { ok: false, error: `Artifact "${id}" not found.` };
    }
    return sliceArtifactRow(row, String(row.content || ''), { offsetChars, maxChars, allowLargeSlice });
  };

  const getArtifactAsync = async (artifactId, { runId = '', offsetChars = 0, maxChars = 12_000, allowLargeSlice = false } = {}) => {
    const id = String(artifactId || '').trim();
    if (!isValidRunArtifactId(id)) {
      return { ok: false, error: 'Invalid artifactId format.' };
    }
    if (!hasPg && !shouldUseRemoteObjectStore()) {
      return getArtifact(id, { runId, offsetChars, maxChars, allowLargeSlice });
    }
    await ensureOutboxDrainedForAsync({ retryFailed: true });
    if (hasPendingOutboxForEntity(`art:${id}`)) {
      const localArt = getArtifact(id, { runId, offsetChars, maxChars, allowLargeSlice });
      if (localArt?.ok) return localArt;
    }
    let row = null;
    if (hasPg) {
      const rows = runId
        ? await pgQuery('SELECT * FROM run_artifacts WHERE artifact_id = ? AND run_id = ?', [id, String(runId).trim()])
        : await pgQuery('SELECT * FROM run_artifacts WHERE artifact_id = ?', [id]);
      row = rows?.[0] || null;
      if (!row && runId && (id.startsWith('artca_') || id.startsWith('art_ch-'))) {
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
      if (!row && runId && (id.startsWith('artca_') || id.startsWith('art_ch-'))) {
        const reqRun = sqliteDb.prepare('SELECT workspace_id FROM agent_runs WHERE run_id = ?').get(String(runId).trim());
        const reqWs = String(reqRun?.workspace_id || '').trim();
        if (reqWs) {
          row = sqliteDb.prepare('SELECT * FROM run_artifacts WHERE artifact_id = ? AND workspace_id = ?').get(id, reqWs);
        }
      }
    }
    if (!row) {
      if (hasPendingOutboxForEntity(`art:${id}`)) {
        return getArtifact(id, { runId, offsetChars, maxChars, allowLargeSlice });
      }
      return { ok: false, error: `Artifact "${id}" not found.` };
    }
    let full = String(row.content || '');
    if (!full && row.object_key && objectStore && typeof objectStore.getObject === 'function') {
      const cleanWs = String(row.workspace_id || 'default');
      const obj = await objectStore.getObject(cleanWs, 'run-artifacts', `${row.run_id || 'orphan'}/${row.artifact_id}.txt`).catch(() => null);
      const rawBytes = obj?.bytes || obj?.buffer || null;
      if (rawBytes) {
        full = Buffer.isBuffer(rawBytes) ? rawBytes.toString('utf8') : Buffer.from(rawBytes).toString('utf8');
      }
    }
    if (!full && hasPendingOutboxForEntity(`art:${id}`)) {
      const localArt = getArtifact(id, { runId, offsetChars, maxChars, allowLargeSlice });
      if (localArt?.ok) return localArt;
    }
    return sliceArtifactRow(row, full, { offsetChars, maxChars, allowLargeSlice });
  };

  const formatArtifactListRow = r => {
    const confidentiality = normalizeConfidentiality(r.confidentiality, 'internal');
    const integrity = normalizeIntegrity(r.integrity, 'trusted_internal');
    const ifcMeta = safeParseJson(r.ifc_meta_json, {});
    return {
      artifactId: r.artifact_id,
      runId: r.run_id,
      toolName: r.tool_name || '',
      round: Number(r.round || 0),
      byteLength: Number(r.byte_length || 0),
      confidentiality,
      integrity,
      ifcLabel: { confidentiality, integrity },
      ifcMeta,
      createdAt: r.created_at,
    };
  };

  const listArtifacts = runId => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return [];
    const rows = sqliteDb
      .prepare('SELECT artifact_id, run_id, tool_name, round, byte_length, confidentiality, integrity, ifc_meta_json, created_at FROM run_artifacts WHERE run_id = ? ORDER BY updated_at_ms ASC')
      .all(id);
    return rows.map(formatArtifactListRow);
  };

  const listArtifactsAsync = async runId => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return [];
    if (!hasPg) return listArtifacts(id);
    await ensureOutboxDrainedForAsync({ retryFailed: false });
    const rows = await pgQuery(
      'SELECT artifact_id, run_id, tool_name, round, byte_length, confidentiality, integrity, ifc_meta_json, created_at FROM run_artifacts WHERE run_id = ? ORDER BY updated_at_ms ASC',
      [id]
    );
    const out = rows.map(formatArtifactListRow);
    if (hasAnyPendingOutbox()) {
      const seen = new Set(out.map(a => a.artifactId));
      for (const localArt of listArtifacts(id)) {
        if (!seen.has(localArt.artifactId) && hasPendingOutboxForEntity(`art:${localArt.artifactId}`)) {
          out.push(localArt);
        }
      }
    }
    return out;
  };

  const updateArtifactIfcLabel = (artifactId, { confidentiality = '', integrity = '', ifcMetaPatch = null } = {}) => {
    const id = String(artifactId || '').trim();
    if (!isValidRunArtifactId(id)) return { ok: false, error: 'Invalid artifactId format.' };
    const existing = sqliteDb.prepare('SELECT * FROM run_artifacts WHERE artifact_id = ?').get(id);
    if (!existing) return { ok: false, error: `Artifact "${id}" not found.` };
    const nextConf = confidentiality
      ? normalizeConfidentiality(confidentiality, existing.confidentiality || 'internal')
      : normalizeConfidentiality(existing.confidentiality, 'internal');
    const nextInteg = integrity
      ? normalizeIntegrity(integrity, existing.integrity || 'trusted_internal')
      : normalizeIntegrity(existing.integrity, 'trusted_internal');
    const prevMeta = safeParseJson(existing.ifc_meta_json, {});
    const mergedMeta = ifcMetaPatch && typeof ifcMetaPatch === 'object' ? { ...prevMeta, ...ifcMetaPatch } : prevMeta;
    const mergedJson = JSON.stringify(mergedMeta);
    const nowMs = nowFn();
    runSqliteTx(() => {
      sqliteDb
        .prepare(
          `UPDATE run_artifacts
           SET confidentiality = ?, integrity = ?, ifc_meta_json = ?, updated_at_ms = ?
           WHERE artifact_id = ?`
        )
        .run(nextConf, nextInteg, mergedJson, nowMs, id);
      if (hasPg) {
        enqueueSyncOutbox('pg_sql', `art_ifc:${id}`, {
          sql: `UPDATE run_artifacts SET confidentiality = ?, integrity = ?, ifc_meta_json = ?, updated_at_ms = ? WHERE artifact_id = ?`,
          params: [nextConf, nextInteg, mergedJson, nowMs, id],
        });
      }
    });
    onAfterCommit(() => scheduleOutboxDrain());
    return {
      ok: true,
      artifactId: id,
      confidentiality: nextConf,
      integrity: nextInteg,
      ifcLabel: { confidentiality: nextConf, integrity: nextInteg },
      ifcMeta: mergedMeta,
    };
  };

  const updateArtifactIfcLabelAsync = async (artifactId, opts = {}) => {
    const res = updateArtifactIfcLabel(artifactId, opts);
    if (!res.ok || !hasPg) return res;
    try {
      await ensureOutboxDrainedForAsync({ retryFailed: false });
    } catch (_err) { logSwallowed('server-runs:L2587', _err); }
    return res;
  };

  const formatEvidenceEntriesFromStepRows = (runId, workspaceId, stepRows = []) => {
    return (stepRows || []).map(r => {
      const parsed = safeParseJson(r.libos_meta_json, null);
      if (parsed && typeof parsed === 'object' && parsed.seq) {
        return {
          ...parsed,
          runId: parsed.runId || runId,
          workspaceId: parsed.workspaceId || workspaceId,
          seq: Number(r.seq),
          round: Number(r.round || 0),
          kind: r.kind || parsed.kind || 'step',
          toolName: r.tool_name || parsed.toolName || '',
          status: r.status || parsed.status || 'done',
          summaryDigestSha256: r.summary !== undefined ? sha256HexSync(String(r.summary || '')) : (parsed.summaryDigestSha256 || ''),
          evidenceHash: r.evidence_hash || parsed.evidenceHash || '',
          prevEvidenceHash: r.prev_evidence_hash || parsed.prevEvidenceHash || '',
          createdAt: r.created_at || parsed.createdAt || '',
        };
      }
      return {
        runId,
        workspaceId,
        seq: Number(r.seq),
        round: Number(r.round || 0),
        kind: r.kind || 'step',
        toolName: r.tool_name || '',
        status: r.status || 'done',
        summaryDigestSha256: r.summary !== undefined ? sha256HexSync(String(r.summary || '')) : '',
        authorRole: 'worker',
        trustRole: 'self_authored',
        argsDigestSha256: '',
        outputDigestSha256: '',
        ifcLabel: null,
        effectClasses: [],
        progentRuleHash: '',
        prevEvidenceHash: r.prev_evidence_hash || '',
        evidenceHash: r.evidence_hash || '',
        createdAt: r.created_at || '',
      };
    });
  };

  const getRunEvidenceChain = (runId) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    const runRow = sqliteDb.prepare('SELECT run_id, workspace_id FROM agent_runs WHERE run_id = ?').get(id);
    if (!runRow) return null;
    const wsId = String(runRow.workspace_id || 'default');
    const stepRows = sqliteDb
      .prepare(
        `SELECT seq, round, kind, tool_name, status, summary, evidence_hash, prev_evidence_hash, libos_meta_json, created_at
         FROM agent_run_steps WHERE run_id = ? ORDER BY seq ASC LIMIT 1000`
      )
      .all(id);
    const rawEntries = formatEvidenceEntriesFromStepRows(id, wsId, stepRows);
    const hasHashes = rawEntries.some(e => Boolean(e.evidenceHash));
    const check = hasHashes
      ? verifyEvidenceChainSync(rawEntries.filter(e => Boolean(e.evidenceHash)))
      : { ok: true, valid: true, brokenAtSeq: 0, reason: '', entryCount: rawEntries.length, headEvidenceHash: LIBOS_GENESIS_EVIDENCE_HASH };
    const authoredArtifacts = sqliteDb
      .prepare('SELECT * FROM agent_artifact_provenance WHERE run_id = ? ORDER BY updated_at_ms ASC LIMIT 200')
      .all(id)
      .map(r => safeParseJson(r.record_json, null))
      .filter(Boolean);
    return {
      ok: true,
      runId: id,
      workspaceId: wsId,
      valid: Boolean(check.valid),
      tampered: Boolean(!check.valid),
      brokenAtSeq: Number(check.brokenAtSeq || 0),
      reason: check.reason || '',
      stepCount: rawEntries.length,
      lastEvidenceHash: check.headEvidenceHash || LIBOS_GENESIS_EVIDENCE_HASH,
      entries: rawEntries,
      authoredArtifacts,
    };
  };

  const getRunEvidenceChainAsync = async (runId) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    if (!hasPg) return getRunEvidenceChain(id);
    await ensureOutboxDrainedForAsync({ retryFailed: false });
    if (hasPendingOutboxForEntity(id)) return getRunEvidenceChain(id);
    const runRows = await pgQuery('SELECT run_id, workspace_id FROM agent_runs WHERE run_id = ?', [id]);
    const runRow = runRows?.[0];
    if (!runRow) return getRunEvidenceChain(id);
    const wsId = String(runRow.workspace_id || 'default');
    const stepRows = await pgQuery(
      `SELECT seq, round, kind, tool_name, status, summary, evidence_hash, prev_evidence_hash, libos_meta_json, created_at
       FROM agent_run_steps WHERE run_id = ? ORDER BY seq ASC LIMIT 1000`,
      [id]
    );
    const rawEntries = formatEvidenceEntriesFromStepRows(id, wsId, stepRows);
    const hasHashes = rawEntries.some(e => Boolean(e.evidenceHash));
    const check = hasHashes
      ? verifyEvidenceChainSync(rawEntries.filter(e => Boolean(e.evidenceHash)))
      : { ok: true, valid: true, brokenAtSeq: 0, reason: '', entryCount: rawEntries.length, headEvidenceHash: LIBOS_GENESIS_EVIDENCE_HASH };
    const artRows = await pgQuery(
      'SELECT record_json FROM agent_artifact_provenance WHERE run_id = ? ORDER BY updated_at_ms ASC LIMIT 200',
      [id]
    );
    const authoredArtifacts = artRows.map(r => safeParseJson(r.record_json, null)).filter(Boolean);
    return {
      ok: true,
      runId: id,
      workspaceId: wsId,
      valid: Boolean(check.valid),
      tampered: Boolean(!check.valid),
      brokenAtSeq: Number(check.brokenAtSeq || 0),
      reason: check.reason || '',
      stepCount: rawEntries.length,
      lastEvidenceHash: check.headEvidenceHash || LIBOS_GENESIS_EVIDENCE_HASH,
      entries: rawEntries,
      authoredArtifacts,
    };
  };

  const getRunContextGraph = (runId) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    const run = getRun(id);
    if (!run) return null;
    const stored = run.recapGraph || run.checkpoint?.recapGraph || null;
    if (stored && Array.isArray(stored.nodes) && stored.nodes.length > 0) {
      return {
        ok: true,
        runId: id,
        workspaceId: run.workspaceId || 'default',
        source: run.recapGraph ? 'persisted' : 'checkpoint',
        graph: normalizeContextGraph(stored, id),
      };
    }
    const loopMsgs = Array.isArray(run.checkpoint?.loopContents?.messages)
      ? run.checkpoint.loopContents.messages
      : Array.isArray(run.checkpoint?.loopContents)
      ? run.checkpoint.loopContents
      : [];
    const built = buildOrUpdateContextGraph(loopMsgs, {
      runId: id,
      ropeRootHash: String(run.checkpoint?.ropeRootHash || ''),
      runSteps: run.steps || [],
    });
    return {
      ok: true,
      runId: id,
      workspaceId: run.workspaceId || 'default',
      source: 'reconstructed',
      graph: built,
    };
  };

  const getRunContextGraphAsync = async (runId) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    if (!hasPg) return getRunContextGraph(id);
    const run = await getRunAsync(id);
    if (!run) return null;
    const stored = run.recapGraph || run.checkpoint?.recapGraph || null;
    if (stored && Array.isArray(stored.nodes) && stored.nodes.length > 0) {
      return {
        ok: true,
        runId: id,
        workspaceId: run.workspaceId || 'default',
        source: run.recapGraph ? 'persisted' : 'checkpoint',
        graph: normalizeContextGraph(stored, id),
      };
    }
    const loopMsgs = Array.isArray(run.checkpoint?.loopContents?.messages)
      ? run.checkpoint.loopContents.messages
      : Array.isArray(run.checkpoint?.loopContents)
      ? run.checkpoint.loopContents
      : [];
    const built = buildOrUpdateContextGraph(loopMsgs, {
      runId: id,
      ropeRootHash: String(run.checkpoint?.ropeRootHash || ''),
      runSteps: run.steps || [],
    });
    return {
      ok: true,
      runId: id,
      workspaceId: run.workspaceId || 'default',
      source: 'reconstructed',
      graph: built,
    };
  };

  const getRunFocusMemory = (runId) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    const run = getRun(id);
    if (!run) return null;
    const stored = run.focusState || run.checkpoint?.focusState || null;
    const focusState = normalizeFocusState(stored);
    return {
      ok: true,
      runId: id,
      workspaceId: run.workspaceId || 'default',
      source: run.focusState ? 'persisted' : (run.checkpoint?.focusState ? 'checkpoint' : 'empty'),
      focusState,
      knowledgeMarkdown: renderFocusKnowledgeBlockMarkdown(focusState.knowledgeBlocks, focusState.activePhase),
    };
  };

  const getRunFocusMemoryAsync = async (runId) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    if (!hasPg) return getRunFocusMemory(id);
    const run = await getRunAsync(id);
    if (!run) return null;
    const stored = run.focusState || run.checkpoint?.focusState || null;
    const focusState = normalizeFocusState(stored);
    return {
      ok: true,
      runId: id,
      workspaceId: run.workspaceId || 'default',
      source: run.focusState ? 'persisted' : (run.checkpoint?.focusState ? 'checkpoint' : 'empty'),
      focusState,
      knowledgeMarkdown: renderFocusKnowledgeBlockMarkdown(focusState.knowledgeBlocks, focusState.activePhase),
    };
  };

  const getRunDtocPlaceholders = (runId) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    const run = getRun(id);
    if (!run) return null;
    const stored = run.dtocState || run.checkpoint?.dtocState || null;
    const dtocState = normalizeDtocState(stored);
    return {
      ok: true,
      runId: id,
      workspaceId: run.workspaceId || 'default',
      source: run.dtocState ? 'persisted' : (run.checkpoint?.dtocState ? 'checkpoint' : 'empty'),
      dtocState,
      stats: dtocState.stats,
      manifestMarkdown: renderDtocCompactionManifest(dtocState),
    };
  };

  const getRunDtocPlaceholdersAsync = async (runId) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    if (!hasPg) return getRunDtocPlaceholders(id);
    const run = await getRunAsync(id);
    if (!run) return null;
    const stored = run.dtocState || run.checkpoint?.dtocState || null;
    const dtocState = normalizeDtocState(stored);
    return {
      ok: true,
      runId: id,
      workspaceId: run.workspaceId || 'default',
      source: run.dtocState ? 'persisted' : (run.checkpoint?.dtocState ? 'checkpoint' : 'empty'),
      dtocState,
      stats: dtocState.stats,
      manifestMarkdown: renderDtocCompactionManifest(dtocState),
    };
  };

  const getRunContextPilot = (runId) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    const run = getRun(id);
    if (!run) return null;
    const stored = run.contextIndex || run.checkpoint?.contextIndex || null;
    const contextIndex = normalizeContextPilotIndex(stored);
    return {
      ok: true,
      runId: id,
      workspaceId: run.workspaceId || 'default',
      source: run.contextIndex ? 'persisted' : (run.checkpoint?.contextIndex ? 'checkpoint' : 'empty'),
      contextIndex,
      stats: contextIndex.stats,
    };
  };

  const getRunContextPilotAsync = async (runId) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    if (!hasPg) return getRunContextPilot(id);
    const run = await getRunAsync(id);
    if (!run) return null;
    const stored = run.contextIndex || run.checkpoint?.contextIndex || null;
    const contextIndex = normalizeContextPilotIndex(stored);
    return {
      ok: true,
      runId: id,
      workspaceId: run.workspaceId || 'default',
      source: run.contextIndex ? 'persisted' : (run.checkpoint?.contextIndex ? 'checkpoint' : 'empty'),
      contextIndex,
      stats: contextIndex.stats,
    };
  };

  const getRunRacLineage = (runId) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    const run = getRun(id);
    if (!run) return null;
    const stored = run.checkpoint?.racState || null;
    const report = buildRacInspectionReport(
      stored || createInitialRacState({ runId: id, sessionId: run.threadId || '', workspaceId: run.workspaceId || 'default' })
    );
    return {
      ...report,
      runId: id,
      workspaceId: run.workspaceId || 'default',
      source: stored ? 'checkpoint' : 'empty',
    };
  };

  const getRunRacLineageAsync = async (runId) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    if (!hasPg) return getRunRacLineage(id);
    const run = await getRunAsync(id);
    if (!run) return null;
    const stored = run.checkpoint?.racState || null;
    const report = buildRacInspectionReport(
      stored || createInitialRacState({ runId: id, sessionId: run.threadId || '', workspaceId: run.workspaceId || 'default' })
    );
    return {
      ...report,
      runId: id,
      workspaceId: run.workspaceId || 'default',
      source: stored ? 'checkpoint' : 'empty',
    };
  };

  const recordArtifactProvenance = (recordInput = {}, wsOpt = { workspaceId: 'default' }) => {
    const optWs = typeof wsOpt === 'string' ? wsOpt : wsOpt?.workspaceId;
    const wsId = String(optWs || recordInput?.workspaceId || 'default').trim().slice(0, 48) || 'default';
    const rec = (recordInput?.provenanceHash && normalizeArtifactProvenanceRecord(recordInput))
      || createArtifactProvenanceRecord(recordInput);
    const nowMs = nowFn();
    const recJson = JSON.stringify(rec);
    runSqliteTx(() => {
      sqliteDb
        .prepare(
          `INSERT INTO agent_artifact_provenance (
             workspace_id, artifact_key, run_id, step_seq, artifact_kind, author_role,
             trust_role, max_trust_role, self_authored, tainted, content_digest_sha256,
             evidence_hash, provenance_hash, endorsed, endorsed_by, endorsed_at, record_json, updated_at_ms
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(workspace_id, artifact_key) DO UPDATE SET
             run_id = excluded.run_id,
             step_seq = excluded.step_seq,
             artifact_kind = excluded.artifact_kind,
             author_role = excluded.author_role,
             trust_role = excluded.trust_role,
             max_trust_role = excluded.max_trust_role,
             self_authored = excluded.self_authored,
             tainted = excluded.tainted,
             content_digest_sha256 = excluded.content_digest_sha256,
             evidence_hash = excluded.evidence_hash,
             provenance_hash = excluded.provenance_hash,
             endorsed = excluded.endorsed,
             endorsed_by = excluded.endorsed_by,
             endorsed_at = excluded.endorsed_at,
             record_json = excluded.record_json,
             updated_at_ms = excluded.updated_at_ms`
        )
        .run(
          wsId,
          rec.artifactKey,
          rec.runId,
          rec.stepSeq,
          rec.artifactKind,
          rec.authorRole,
          rec.trustRole,
          rec.maxTrustRole,
          rec.selfAuthored ? 1 : 0,
          rec.tainted ? 1 : 0,
          rec.contentDigestSha256,
          rec.stepEvidenceHash,
          rec.provenanceHash,
          rec.endorsed ? 1 : 0,
          rec.endorsedBy,
          rec.endorsedAt,
          recJson,
          nowMs
        );
      if (hasPg) {
        enqueueSyncOutbox('pg_sql', `prov:${wsId}:${rec.artifactKey}`, {
          sql: `INSERT INTO agent_artifact_provenance (
                  workspace_id, artifact_key, run_id, step_seq, artifact_kind, author_role,
                  trust_role, max_trust_role, self_authored, tainted, content_digest_sha256,
                  evidence_hash, provenance_hash, endorsed, endorsed_by, endorsed_at, record_json, updated_at_ms
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(workspace_id, artifact_key) DO UPDATE SET
                  run_id = excluded.run_id,
                  step_seq = excluded.step_seq,
                  artifact_kind = excluded.artifact_kind,
                  author_role = excluded.author_role,
                  trust_role = excluded.trust_role,
                  max_trust_role = excluded.max_trust_role,
                  self_authored = excluded.self_authored,
                  tainted = excluded.tainted,
                  content_digest_sha256 = excluded.content_digest_sha256,
                  evidence_hash = excluded.evidence_hash,
                  provenance_hash = excluded.provenance_hash,
                  endorsed = excluded.endorsed,
                  endorsed_by = excluded.endorsed_by,
                  endorsed_at = excluded.endorsed_at,
                  record_json = excluded.record_json,
                  updated_at_ms = excluded.updated_at_ms`,
          params: [
            wsId,
            rec.artifactKey,
            rec.runId,
            rec.stepSeq,
            rec.artifactKind,
            rec.authorRole,
            rec.trustRole,
            rec.maxTrustRole,
            rec.selfAuthored ? 1 : 0,
            rec.tainted ? 1 : 0,
            rec.contentDigestSha256,
            rec.stepEvidenceHash,
            rec.provenanceHash,
            rec.endorsed ? 1 : 0,
            rec.endorsedBy,
            rec.endorsedAt,
            recJson,
            nowMs,
          ],
        });
      }
    });
    onAfterCommit(() => scheduleOutboxDrain());
    return rec;
  };

  const getWorkspaceArtifactProvenance = (workspaceId = 'default', artifactKey = '') => {
    const wsId = String(workspaceId || 'default').trim().slice(0, 48) || 'default';
    if (artifactKey) {
      const row = sqliteDb
        .prepare('SELECT record_json FROM agent_artifact_provenance WHERE workspace_id = ? AND artifact_key = ?')
        .get(wsId, String(artifactKey).trim());
      return row?.record_json ? safeParseJson(row.record_json, null) : null;
    }
    const rows = sqliteDb
      .prepare('SELECT record_json FROM agent_artifact_provenance WHERE workspace_id = ? ORDER BY updated_at_ms DESC LIMIT 300')
      .all(wsId);
    const artifacts = {};
    for (const r of rows) {
      const parsed = safeParseJson(r.record_json, null);
      if (parsed?.artifactKey) artifacts[parsed.artifactKey] = parsed;
    }
    return { artifacts };
  };

  const endorseArtifactProvenance = (workspaceId = 'default', artifactKey = '', { endorsementId = '', endorsedBy = 'passkey_hitl', actualContent = undefined } = {}) => {
    const wsId = String(workspaceId || 'default').trim().slice(0, 48) || 'default';
    const key = String(artifactKey || '').trim();
    if (!key) return { ok: false, error: 'artifactKey is required' };
    const existing = getWorkspaceArtifactProvenance(wsId, key);
    if (!existing) return { ok: false, error: `Provenance record "${key}" not found` };
    const endRes = endorseLibOsArtifact(existing, { endorsementId, endorsedBy, actualContent });
    if (!endRes.ok) return { ok: false, tampered: Boolean(endRes.tampered), error: endRes.error || 'Endorsement failed' };
    const saved = recordArtifactProvenance(endRes.provenance, { workspaceId: wsId });
    return { ok: true, provenance: saved };
  };

  const getRuntimeKv = kvKey => {
    const key = String(kvKey || '').trim();
    if (!key) return null;
    try {
      const row = sqliteDb.prepare('SELECT value_json FROM runtime_kv_state WHERE kv_key = ?').get(key);
      return row?.value_json ? safeParseJson(row.value_json, null) : null;
    } catch (_err) { logSwallowed('server-runs:L3062', _err); return null; }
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

  const UPSERT_KV_SQL = `INSERT INTO runtime_kv_state (kv_key, value_json, updated_at_ms)
     VALUES (?, ?, ?)
     ON CONFLICT(kv_key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at_ms = excluded.updated_at_ms`;

  const setRuntimeKv = (kvKey, valueObj) => {
    const key = String(kvKey || '').trim();
    if (!key) return;
    const json = JSON.stringify(valueObj ?? null);
    const ts = nowFn();
    try {
      runSqliteTx(() => {
        sqliteDb.prepare(UPSERT_KV_SQL).run(key, json, ts);
        if (hasPg) {
          enqueueSyncOutbox(
            'runtime_kv_upsert',
            `kv:${key}`,
            { sql: UPSERT_KV_SQL, params: [key, json, ts] },
            { coalesceOpType: 'runtime_kv_upsert' }
          );
        }
      });
      onAfterCommit(() => scheduleOutboxDrain());
    } catch (_err) { logSwallowed('server-runs:L3103', _err); }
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
    } catch (_err) { logSwallowed('server-runs:L3121', _err); }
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
    const result = runSqliteTx(() => {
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
    });
    onAfterCommit(() => scheduleOutboxDrain());
    return result;
  };

  const cancelRunAsync = async runId => {
    if (!hasPg) return cancelRun(runId);
    await ensureOutboxDrainedForAsync({ retryFailed: false });
    if (hasAnyPendingOutbox()) return cancelRun(runId);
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
      Promise.resolve(
        coordinator.subscribe(`run:${id}:events`, evt => {
          if (disposed || !evt || typeof evt !== 'object') return;
          if (evt.originReplicaId && coordinator.replicaId && evt.originReplicaId === coordinator.replicaId) return;
          try { listener(evt); } catch (_err) { logSwallowed('server-runs:L3288', _err); }
        })
      )
        .then(fn => {
          if (typeof fn !== 'function') return;
          if (disposed) {
            Promise.resolve(fn()).catch(() => {});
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
      if (typeof remoteUnsub === 'function') {
        Promise.resolve(remoteUnsub()).catch(() => {});
      }
    };
  };

  const init = async () => {
    if (!hasPg && !shouldUseRemoteObjectStore()) return;
    try {
      // KDB/FlintKV crash recovery: flush any durable SQLite outbox entries to PG
      // BEFORE reading PG state back into SQLite so local committed writes never disappear.
      await drainPgOutbox({ retryFailed: true });
      if (!hasPg) return;
      const maxRow = await pgQuery('SELECT COALESCE(MAX(queue_seq), 0) AS m FROM agent_runs');
      queueSeqCounter = Math.max(queueSeqCounter, Number(maxRow?.[0]?.m || 0));
      const kvRows = await pgQuery('SELECT kv_key, value_json, updated_at_ms FROM runtime_kv_state');
      for (const r of kvRows) {
        const hasPendingKv = sqliteDb
          .prepare('SELECT 1 FROM pg_sync_outbox WHERE entity_key = ? LIMIT 1')
          .get(`kv:${r.kv_key}`);
        if (hasPendingKv) continue;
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
        } catch (_err) { logSwallowed('server-runs:L3339', _err); }
      }
      const recentRuns = await pgQuery('SELECT * FROM agent_runs ORDER BY updated_at_ms DESC LIMIT ?', [Math.min(200, effectiveMaxRuns)]);
      for (const r of recentRuns) {
        const hasPendingRun = sqliteDb
          .prepare('SELECT 1 FROM pg_sync_outbox WHERE entity_key = ? LIMIT 1')
          .get(r.run_id);
        if (hasPendingRun) continue;
        mirrorRunRowToSqlite(r);
      }
    } catch (_err) { logSwallowed('server-runs:L3349', _err); }
  };

  const normalizeSideEffectRow = r => {
    if (!r) return null;
    return {
      runId: r.run_id,
      stepSeq: Number(r.step_seq || 0),
      argDigestSha256: String(r.arg_digest_sha256 || ''),
      workspaceId: r.workspace_id || 'default',
      toolName: r.tool_name || '',
      callId: r.call_id || '',
      status: r.status || 'committed',
      externalEpoch: r.external_epoch || '',
      result: safeParseJson(r.result_json, {}),
      resultDigestSha256: r.result_digest_sha256 || '',
      committedAtMs: Number(r.committed_at_ms || 0),
      createdAt: r.created_at || '',
    };
  };

  const getCommittedSideEffect = (runId, stepSeq, argDigestSha256) => {
    const id = String(runId || '').trim();
    const digest = String(argDigestSha256 || '').trim().toLowerCase();
    const seq = Math.max(0, Math.trunc(Number(stepSeq) || 0));
    if (!isValidAgentRunId(id) || !digest) return null;
    try {
      const row = sqliteDb
        .prepare(
          `SELECT * FROM agent_side_effect_ledger
           WHERE run_id = ? AND step_seq = ? AND arg_digest_sha256 = ? AND status = 'committed'`
        )
        .get(id, seq, digest);
      return normalizeSideEffectRow(row);
    } catch (_err) { logSwallowed('server-runs:L3383', _err); return null; }
  };

  const getCommittedSideEffectAsync = async (runId, stepSeq, argDigestSha256) => {
    const local = getCommittedSideEffect(runId, stepSeq, argDigestSha256);
    if (local || !hasPg) return local;
    const id = String(runId || '').trim();
    const digest = String(argDigestSha256 || '').trim().toLowerCase();
    const seq = Math.max(0, Math.trunc(Number(stepSeq) || 0));
    if (!isValidAgentRunId(id) || !digest) return null;
    try {
      const rows = await pgQuery(
        `SELECT * FROM agent_side_effect_ledger
         WHERE run_id = ? AND step_seq = ? AND arg_digest_sha256 = ? AND status = 'committed'`,
        [id, seq, digest]
      );
      if (rows?.[0]) {
        try {
          sqliteDb
            .prepare(
              `INSERT INTO agent_side_effect_ledger (
                run_id, step_seq, arg_digest_sha256, workspace_id, tool_name, call_id, status, external_epoch, result_json, result_digest_sha256, committed_at_ms, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(run_id, step_seq, arg_digest_sha256) DO NOTHING`
            )
            .run(
              rows[0].run_id,
              Number(rows[0].step_seq || 0),
              rows[0].arg_digest_sha256,
              rows[0].workspace_id || 'default',
              rows[0].tool_name || '',
              rows[0].call_id || '',
              rows[0].status || 'committed',
              rows[0].external_epoch || '',
              rows[0].result_json || '{}',
              rows[0].result_digest_sha256 || '',
              Number(rows[0].committed_at_ms || 0),
              rows[0].created_at || new Date().toISOString()
            );
        } catch (_err) { logSwallowed('server-runs:L3424', _err); }
        return normalizeSideEffectRow(rows[0]);
      }
    } catch (_err) { logSwallowed('server-runs:L3427', _err); }
    return null;
  };

  const UPSERT_SIDE_EFFECT_SQL = `INSERT INTO agent_side_effect_ledger (
      run_id, step_seq, arg_digest_sha256, workspace_id, tool_name, call_id, status, external_epoch, result_json, result_digest_sha256, committed_at_ms, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(run_id, step_seq, arg_digest_sha256) DO UPDATE SET
      status = excluded.status,
      external_epoch = excluded.external_epoch,
      result_json = excluded.result_json,
      result_digest_sha256 = excluded.result_digest_sha256,
      committed_at_ms = excluded.committed_at_ms`;

  const recordCommittedSideEffect = ({
    runId = '',
    stepSeq = 0,
    argDigestSha256 = '',
    workspaceId = 'default',
    toolName = '',
    callId = '',
    status = 'committed',
    externalEpoch = '',
    result = {},
    resultDigestSha256 = '',
  } = {}) => {
    const id = String(runId || '').trim();
    const digest = String(argDigestSha256 || '').trim().toLowerCase();
    const seq = Math.max(0, Math.trunc(Number(stepSeq) || 0));
    if (!isValidAgentRunId(id) || !digest) return null;
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    const wsId = String(workspaceId || 'default').slice(0, 48);
    const cleanTool = String(toolName || '').slice(0, 120);
    const cleanCall = String(callId || '').slice(0, 80);
    const cleanStatus = String(status || 'committed').slice(0, 32);
    const cleanEpoch = String(externalEpoch || '').slice(0, 120);
    const resJson = JSON.stringify(result ?? {}).slice(0, 64_000);
    const resDigest = String(resultDigestSha256 || sha256HexSync(resJson)).slice(0, 64);
    const params = [id, seq, digest, wsId, cleanTool, cleanCall, cleanStatus, cleanEpoch, resJson, resDigest, nowMs, iso];
    runSqliteTx(() => {
      sqliteDb.prepare(UPSERT_SIDE_EFFECT_SQL).run(...params);
      if (hasPg) {
        enqueueSyncOutbox('side_effect_upsert', `se:${id}:${seq}:${digest.slice(0, 16)}`, {
          sql: UPSERT_SIDE_EFFECT_SQL,
          params,
        });
      }
    });
    onAfterCommit(() => scheduleOutboxDrain());
    return normalizeSideEffectRow({
      run_id: id,
      step_seq: seq,
      arg_digest_sha256: digest,
      workspace_id: wsId,
      tool_name: cleanTool,
      call_id: cleanCall,
      status: cleanStatus,
      external_epoch: cleanEpoch,
      result_json: resJson,
      result_digest_sha256: resDigest,
      committed_at_ms: nowMs,
      created_at: iso,
    });
  };

  const recordCommittedSideEffectAsync = async (entry = {}) => {
    const local = recordCommittedSideEffect(entry);
    if (!local || !hasPg) return local;
    try {
      await ensureOutboxDrainedForAsync({ retryFailed: false });
    } catch (_err) { logSwallowed('server-runs:L3498', _err); }
    return local;
  };

  const listRunSideEffects = (runId, { limit = 100 } = {}) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return [];
    const cap = Math.max(1, Math.min(500, Number(limit) || 100));
    const rows = sqliteDb
      .prepare('SELECT * FROM agent_side_effect_ledger WHERE run_id = ? ORDER BY step_seq ASC LIMIT ?')
      .all(id, cap);
    return rows.map(normalizeSideEffectRow);
  };

  const updateRunExternalEpoch = (runId, externalEpoch = '') => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return false;
    const epoch = String(externalEpoch || '').slice(0, 120);
    const nowMs = nowFn();
    const iso = new Date(nowMs).toISOString();
    runSqliteTx(() => {
      sqliteDb
        .prepare('UPDATE agent_runs SET external_read_epoch = ?, updated_at = ?, updated_at_ms = ? WHERE run_id = ?')
        .run(epoch, iso, nowMs, id);
      if (hasPg) {
        enqueueSyncOutbox('run_epoch_update', id, {
          sql: 'UPDATE agent_runs SET external_read_epoch = ?, updated_at = ?, updated_at_ms = ? WHERE run_id = ?',
          params: [epoch, iso, nowMs, id],
        });
      }
    });
    onAfterCommit(() => scheduleOutboxDrain());
    return true;
  };

  const updateRunExternalEpochAsync = async (runId, externalEpoch = '') => {
    const ok = updateRunExternalEpoch(runId, externalEpoch);
    if (ok && hasPg) {
      await ensureOutboxDrainedForAsync({ retryFailed: false }).catch(() => {});
    }
    return ok;
  };

  const close = () => {
    storeClosed = true;
    if (!db && sqliteDb) {
      try { sqliteDb.close(); } catch (_err) { logSwallowed('server-runs:L3544', _err); }
    }
  };

  return {
    isPg: hasPg,
    init,
    flushPendingWrites,
    replayPgOutbox: () => drainPgOutbox({ retryFailed: true }),
    getOutboxStats,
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
    narrowRunProgentPolicy,
    narrowRunProgentPolicyAsync,
    widenRunProgentPolicyWithAuth,
    widenRunProgentPolicyWithAuthAsync,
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
    updateArtifactIfcLabel,
    updateArtifactIfcLabelAsync,
    getRunEvidenceChain,
    getRunEvidenceChainAsync,
    getRunContextGraph,
    getRunContextGraphAsync,
    getRunFocusMemory,
    getRunFocusMemoryAsync,
    getRunDtocPlaceholders,
    getRunDtocPlaceholdersAsync,
    getRunContextPilot,
    getRunContextPilotAsync,
    getRunRacLineage,
    getRunRacLineageAsync,
    recordArtifactProvenance,
    getWorkspaceArtifactProvenance,
    endorseArtifactProvenance,
    getCommittedSideEffect,
    getCommittedSideEffectAsync,
    recordCommittedSideEffect,
    recordCommittedSideEffectAsync,
    listRunSideEffects,
    updateRunExternalEpoch,
    updateRunExternalEpochAsync,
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
