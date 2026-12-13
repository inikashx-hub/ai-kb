/**
 * Durable Agent Run & Step Checkpoint Store (Express SQLite backend).
 * Persists agent_runs and sequential agent_run_steps in SQLite and emits
 * live events for SSE stream reattachment (`GET /api/runs/:id/events?afterSeq=...`).
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_MAX_RUN_STEPS,
  DEFAULT_RUN_SLICE_ROUNDS,
  canTransitionRunState,
  clampMaxRunSteps,
  clampSliceRounds,
  isTerminalRunState,
  normalizeRunState,
  normalizeRunStepRecord,
  normalizeSandboxMode,
} from './web/lib/run-state-core.mjs';

const VALID_RUN_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;

export function isValidAgentRunId(id = '') {
  return VALID_RUN_ID_RE.test(String(id || '').trim());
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
      current_step INTEGER NOT NULL DEFAULT 0,
      max_steps INTEGER NOT NULL DEFAULT 16,
      slice_rounds INTEGER NOT NULL DEFAULT 3,
      current_round INTEGER NOT NULL DEFAULT 0,
      text TEXT NOT NULL DEFAULT '',
      tool_calls_json TEXT NOT NULL DEFAULT '[]',
      added_sources_json TEXT NOT NULL DEFAULT '[]',
      pending_tool_json TEXT NOT NULL DEFAULT '',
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
  `);

  const listeners = new Map();

  const serializeRunRow = row => {
    if (!row) return null;
    const steps = sqliteDb
      .prepare('SELECT seq, round, kind, tool_name, status, summary, duration_ms, created_at FROM agent_run_steps WHERE run_id = ? ORDER BY seq ASC LIMIT 120')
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
    return {
      runId: row.run_id,
      jobId: row.job_id || '',
      threadId: row.thread_id || '',
      workspaceId: row.workspace_id || 'default',
      kind: row.kind || 'chat',
      status: normalizeRunState(row.status),
      sandboxMode: normalizeSandboxMode(row.sandbox_mode),
      modelUsed: row.model_used || '',
      currentStep: Number(row.current_step || 0),
      maxSteps: Number(row.max_steps || DEFAULT_MAX_RUN_STEPS),
      sliceRounds: Number(row.slice_rounds || DEFAULT_RUN_SLICE_ROUNDS),
      currentRound: Number(row.current_round || 0),
      text: row.text || '',
      toolCalls: safeParseJson(row.tool_calls_json, []),
      addedSources: safeParseJson(row.added_sources_json, []),
      pendingToolAction: safeParseJson(row.pending_tool_json, null),
      error: row.error || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      steps,
    };
  };

  const emitEvent = (runId, evt) => {
    const subs = listeners.get(runId);
    if (!subs || !subs.size) return;
    for (const cb of subs) {
      try {
        cb(evt);
      } catch {}
    }
  };

  const pruneOldRuns = () => {
    const cap = Math.max(8, Math.min(200, Number(maxRuns) || 64));
    try {
      sqliteDb.exec(`
        DELETE FROM agent_run_steps
        WHERE run_id NOT IN (
          SELECT run_id FROM agent_runs ORDER BY updated_at_ms DESC LIMIT ${cap}
        );
        DELETE FROM agent_runs
        WHERE run_id NOT IN (
          SELECT run_id FROM agent_runs ORDER BY updated_at_ms DESC LIMIT ${cap}
        );
      `);
    } catch {}
  };

  const createRun = ({
    runId = '',
    jobId = '',
    threadId = '',
    workspaceId = 'default',
    kind = 'chat',
    sandboxMode = 'cloud_vm',
    modelUsed = '',
    maxSteps = DEFAULT_MAX_RUN_STEPS,
    sliceRounds = DEFAULT_RUN_SLICE_ROUNDS,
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
    sqliteDb
      .prepare(
        `INSERT INTO agent_runs (
          run_id, job_id, thread_id, workspace_id, kind, status, sandbox_mode,
          model_used, current_step, max_steps, slice_rounds, current_round,
          text, tool_calls_json, added_sources_json, pending_tool_json, error,
          created_at, updated_at, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, 'running', ?, ?, 0, ?, ?, 0, '', '[]', '[]', '', '', ?, ?, ?)
        ON CONFLICT(run_id) DO UPDATE SET
          status = 'running',
          updated_at = excluded.updated_at,
          updated_at_ms = excluded.updated_at_ms`
      )
      .run(
        id,
        String(jobId || '').slice(0, 64),
        String(threadId || '').slice(0, 80),
        String(workspaceId || 'default').slice(0, 48),
        kind === 'synthesize' ? 'synthesize' : 'chat',
        cleanMode,
        String(modelUsed || '').slice(0, 80),
        cleanMax,
        cleanSlice,
        iso,
        iso,
        nowMs
      );
    const run = getRun(id);
    emitEvent(id, { type: 'run_created', seq: 0, run });
    return run;
  };

  const getRun = runId => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return null;
    const row = sqliteDb.prepare('SELECT * FROM agent_runs WHERE run_id = ?').get(id);
    return serializeRunRow(row);
  };

  const listRuns = ({ limit = 24, status = '' } = {}) => {
    const cap = Math.max(1, Math.min(100, Number(limit) || 24));
    const cleanStatus = status ? normalizeRunState(status) : '';
    const rows = cleanStatus
      ? sqliteDb.prepare('SELECT * FROM agent_runs WHERE status = ? ORDER BY updated_at_ms DESC LIMIT ?').all(cleanStatus, cap)
      : sqliteDb.prepare('SELECT * FROM agent_runs ORDER BY updated_at_ms DESC LIMIT ?').all(cap);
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
        stepData.checkpoint ? JSON.stringify(stepData.checkpoint).slice(0, 60_000) : '',
        norm.createdAt
      );
    sqliteDb
      .prepare('UPDATE agent_runs SET current_step = ?, current_round = ?, updated_at = ?, updated_at_ms = ? WHERE run_id = ?')
      .run(norm.seq, Math.max(Number(row.current_round || 0), norm.round), iso, nowMs, id);
    emitEvent(id, { type: 'run_step', seq: norm.seq, step: norm, runId: id });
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
    const text = patch.text !== undefined ? String(patch.text || '').slice(0, 240_000) : row.text;
    const currentRound = patch.currentRound !== undefined ? Number(patch.currentRound || 0) : Number(row.current_round || 0);
    const toolCallsJson = patch.toolCalls !== undefined ? JSON.stringify(patch.toolCalls || []) : row.tool_calls_json;
    const sourcesJson = patch.addedSources !== undefined ? JSON.stringify(patch.addedSources || []) : row.added_sources_json;
    const pendingJson = patch.pendingToolAction !== undefined
      ? (patch.pendingToolAction ? JSON.stringify(patch.pendingToolAction) : '')
      : row.pending_tool_json;
    const error = patch.error !== undefined ? String(patch.error || '').slice(0, 1200) : row.error;

    sqliteDb
      .prepare(
        `UPDATE agent_runs
         SET status = ?, model_used = ?, current_round = ?, text = ?, tool_calls_json = ?,
             added_sources_json = ?, pending_tool_json = ?, error = ?, updated_at = ?, updated_at_ms = ?
         WHERE run_id = ?`
      )
      .run(
        targetState,
        modelUsed,
        currentRound,
        text,
        toolCallsJson,
        sourcesJson,
        pendingJson,
        error,
        iso,
        nowMs,
        id
      );

    const updated = getRun(id);
    emitEvent(id, {
      type: isTerminalRunState(targetState) ? 'run_settled' : 'run_state',
      seq: updated?.currentStep || 0,
      status: targetState,
      run: updated,
    });
    return updated;
  };

  const getEventsAfter = (runId, afterSeq = 0) => {
    const id = String(runId || '').trim();
    if (!isValidAgentRunId(id)) return [];
    const minSeq = Math.max(0, Number(afterSeq) || 0);
    const rows = sqliteDb
      .prepare('SELECT seq, round, kind, tool_name, status, summary, duration_ms, created_at FROM agent_run_steps WHERE run_id = ? AND seq > ? ORDER BY seq ASC LIMIT 120')
      .all(id, minSeq);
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
    return updateRunState(run.runId, 'cancelled', { pendingToolAction: null });
  };

  const subscribe = (runId, listener) => {
    const id = String(runId || '').trim();
    if (!listeners.has(id)) listeners.set(id, new Set());
    listeners.get(id).add(listener);
    return () => {
      const set = listeners.get(id);
      if (!set) return;
      set.delete(listener);
      if (set.size === 0) listeners.delete(id);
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
    updateRunState,
    getEventsAfter,
    cancelRun,
    subscribe,
    close,
  };
}
