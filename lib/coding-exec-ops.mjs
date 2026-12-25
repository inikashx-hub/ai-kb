// Coding session file editing, patching, grep, execution, and background task helpers.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

import { createCodingFileOpsManager } from './coding-file-ops.mjs';

export function createCodingExecOps({
  getBgOnBroadcast,
  getBgOnTaskComplete,
  bgTasks,
  MAX_BG_LOG_CHARS = 64000,
  MAX_BG_TASKS_PER_WS = 24,
  invalidateSessionCodeGraph,
  bumpWorktreeEpoch,
  recordDeltaBoxCheckpoint,
  persistCodingState,
  emitSessionEvent,
  recordSessionFailure,
  clearSessionFailures,
  requireSession,
  getOrCreateTeamBoard,
  getWorkspacePermissionPolicy,
} = {}) {
  const fileOps = createCodingFileOpsManager({
    requireSession,
    getWorkspacePermissionPolicy,
    getOrCreateTeamBoard,
    recordDeltaBoxCheckpoint,
    bumpWorktreeEpoch,
    persistCodingState,
    emitSessionEvent,
  });

  const editFile = (opts = {}) => {
    const normalized = opts && !opts.path && opts.filePath ? { ...opts, path: opts.filePath } : opts;
    const res = fileOps.editFile(normalized);
    if (res?.ok) {
      const chk = requireSession(normalized?.workspaceId || 'default', normalized?.sessionId || '');
      if (chk?.ok) {
        invalidateSessionCodeGraph?.(chk.session.sessionId);
        clearSessionFailures?.(chk.session);
      }
    }
    return res;
  };

  const applyPatch = (opts = {}) => {
    const res = fileOps.applyPatch(opts);
    if (res?.ok) {
      const chk = requireSession(opts?.workspaceId || 'default', opts?.sessionId || '');
      if (chk?.ok) {
        invalidateSessionCodeGraph?.(chk.session.sessionId);
        clearSessionFailures?.(chk.session);
      }
    }
    return res;
  };

  const grepFiles = (opts = {}) => fileOps.grepFiles(opts);

  const killChildProcessTree = (child, signal = 'SIGTERM') => {
    if (!child || typeof child.kill !== 'function') return;
    try {
      child.kill(signal);
    } catch (killErr) {
      void killErr;
    }
  };

  const emitBgEvent = (task, event = {}) => {
    const fn = typeof getBgOnBroadcast === 'function' ? getBgOnBroadcast() : null;
    if (typeof fn === 'function') {
      fn({ ...event, taskId: task?.id, workspaceId: task?.workspaceId, sessionId: task?.sessionId });
    }
  };

  const appendBgLog = (task, stream, chunk) => {
    if (!task) return;
    const text = String(chunk || '');
    if (!text) return;
    const field = stream === 'stderr' ? 'stderr' : 'stdout';
    const next = `${task[field] || ''}${text}`;
    task[field] = next.length > MAX_BG_LOG_CHARS ? next.slice(next.length - MAX_BG_LOG_CHARS) : next;
    task.updatedAt = new Date().toISOString();
  };

  const serializeBgTask = task => {
    if (!task) return null;
    return {
      id: task.id,
      kind: task.kind || 'exec',
      workspaceId: task.workspaceId || 'default',
      sessionId: task.sessionId || '',
      label: task.label || '',
      status: task.status || 'running',
      exitCode: task.exitCode ?? null,
      error: task.error || '',
      stdout: task.stdout || '',
      stderr: task.stderr || '',
      startedAt: task.startedAt || '',
      finishedAt: task.finishedAt || '',
      updatedAt: task.updatedAt || '',
    };
  };

  const settleBgTask = (task, { status = 'done', exitCode = 0, error = '' } = {}) => {
    if (!task) return null;
    task.status = status;
    task.exitCode = exitCode;
    task.error = String(error || '');
    task.finishedAt = new Date().toISOString();
    task.updatedAt = task.finishedAt;
    emitBgEvent(task, { type: 'bg_task_settled', status, exitCode, error: task.error });
    const doneFn = typeof getBgOnTaskComplete === 'function' ? getBgOnTaskComplete() : null;
    if (typeof doneFn === 'function') doneFn(task);
    return task;
  };

  const pruneStaleBgTasks = () => {
    if (!bgTasks || typeof bgTasks.entries !== 'function') return;
    const byWs = new Map();
    for (const [id, task] of bgTasks.entries()) {
      const ws = task?.workspaceId || 'default';
      if (!byWs.has(ws)) byWs.set(ws, []);
      byWs.get(ws).push([id, task]);
    }
    for (const list of byWs.values()) {
      if (list.length <= MAX_BG_TASKS_PER_WS) continue;
      list.sort((a, b) => String(a[1]?.updatedAt || '').localeCompare(String(b[1]?.updatedAt || '')));
      const dropCount = list.length - MAX_BG_TASKS_PER_WS;
      for (let i = 0; i < dropCount; i++) {
        if (list[i][1]?.status !== 'running') bgTasks.delete(list[i][0]);
      }
    }
  };

  const createBgTaskId = ({ kind = 'exec', workspaceId = 'default' } = {}) =>
    `${String(kind).replace(/[^a-z0-9_-]/gi, '')}-${String(workspaceId).slice(0, 8)}-${crypto.randomUUID().slice(0, 8)}`;

  const execInSession = async ({ sessionId = '', workspaceId = 'default', command = '', args = [], cwd = '', timeoutMs = 30000 } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk || !chk.ok) return chk || { ok: false, status: 404, error: 'Session not found.' };
    const session = chk.session;
    try {
      const worktreeRoot = path.resolve(String(session?.worktreeDir || session?.worktreePath || session?.cwd || process.cwd()));
      const effectiveCwd = cwd ? path.resolve(worktreeRoot, String(cwd)) : worktreeRoot;
      if (effectiveCwd !== worktreeRoot && !effectiveCwd.startsWith(worktreeRoot + path.sep)) {
        return { ok: false, status: 400, error: 'Path escapes session workspace root.' };
      }
      const cmd = String(command || '').trim();
      if (!cmd) return { ok: false, status: 400, error: 'Empty command.' };
      const argList = Array.isArray(args) ? args.map(a => String(a)) : [];
      const childEnv = { ...process.env };
      delete childEnv.NODE_TEST_CONTEXT;
      const startedAt = Date.now();
      return await new Promise(resolve => {
        const child = argList.length > 0
          ? spawn(cmd, argList, { cwd: effectiveCwd, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] })
          : spawn('bash', ['-lc', cmd], { cwd: effectiveCwd, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => killChildProcessTree(child, 'SIGKILL'), Math.max(1000, Number(timeoutMs) || 30000));
        child.stdout.on('data', d => {
          stdout = (stdout + d.toString()).slice(-MAX_BG_LOG_CHARS);
        });
        child.stderr.on('data', d => {
          stderr = (stderr + d.toString()).slice(-MAX_BG_LOG_CHARS);
        });
        child.on('error', err => {
          clearTimeout(timer);
          recordSessionFailure?.(session, err);
          resolve({ ok: false, exitCode: 1, stdout, stderr, output: `${stdout}${stderr}`, durationMs: Date.now() - startedAt, error: String(err?.message || err) });
        });
        child.on('close', code => {
          clearTimeout(timer);
          const exitCode = code ?? 1;
          resolve({ ok: exitCode === 0, exitCode, stdout, stderr, output: `${stdout}${stderr}`, durationMs: Date.now() - startedAt });
        });
      });
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Execution failed.') };
    }
  };

  const execBgInSession = ({ sessionId, workspaceId = 'default', command = '', label = '' } = {}) => {
    const taskId = createBgTaskId({ kind: 'exec', workspaceId });
    const now = new Date().toISOString();
    const task = {
      id: taskId,
      kind: 'exec',
      workspaceId,
      sessionId,
      label: label || String(command || '').slice(0, 80),
      status: 'running',
      exitCode: null,
      error: '',
      stdout: '',
      stderr: '',
      startedAt: now,
      updatedAt: now,
      finishedAt: '',
      child: null,
    };
    if (bgTasks && typeof bgTasks.set === 'function') bgTasks.set(taskId, task);
    pruneStaleBgTasks();
    void execInSession({ sessionId, workspaceId, command }).then(res => {
      if (res.stdout) appendBgLog(task, 'stdout', res.stdout);
      if (res.stderr) appendBgLog(task, 'stderr', res.stderr);
      settleBgTask(task, { status: res.ok ? 'done' : 'error', exitCode: res.exitCode ?? 1, error: res.error || '' });
    });
    return { ok: true, taskId, task: serializeBgTask(task) };
  };

  return {
    listFiles: fileOps.listFiles,
    readFile: fileOps.readFile,
    writeFile: fileOps.writeFile,
    editFile,
    applyPatch,
    grepFiles,
    execInSession,
    emitBgEvent,
    killChildProcessTree,
    appendBgLog,
    pruneStaleBgTasks,
    serializeBgTask,
    settleBgTask,
    createBgTaskId,
    execBgInSession,
  };
}
