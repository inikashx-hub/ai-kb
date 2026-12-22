// Coding session file editing, patching, grep, execution, and background task helpers.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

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
} = {}) {
  const resolveSafeSessionFile = (session, relPath) => {
    const root = path.resolve(String(session?.worktreePath || session?.cwd || process.cwd()));
    const target = path.resolve(root, String(relPath || ''));
    if (target !== root && !target.startsWith(root + path.sep)) {
      throw new Error('Path escapes session workspace root.');
    }
    return { root, target };
  };

  const editFile = ({ sessionId, workspaceId, filePath, oldText, newText, replaceAll = false } = {}) => {
    try {
      const session = requireSession(sessionId, workspaceId);
      const { target } = resolveSafeSessionFile(session, filePath);
      if (!fs.existsSync(target)) {
        return { ok: false, status: 404, error: `File not found: ${filePath}` };
      }
      const prev = fs.readFileSync(target, 'utf8');
      const needle = String(oldText ?? '');
      if (!needle || !prev.includes(needle)) {
        return { ok: false, status: 400, error: 'Target text not found in file.' };
      }
      const next = replaceAll ? prev.split(needle).join(String(newText ?? '')) : prev.replace(needle, String(newText ?? ''));
      fs.writeFileSync(target, next, 'utf8');
      invalidateSessionCodeGraph?.(session);
      bumpWorktreeEpoch?.(session);
      recordDeltaBoxCheckpoint?.(session, filePath);
      persistCodingState?.();
      clearSessionFailures?.(session);
      emitSessionEvent?.(session, { type: 'file_edited', filePath });
      return { ok: true, filePath, bytes: Buffer.byteLength(next, 'utf8') };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Failed to edit file.') };
    }
  };

  const applyPatch = ({ sessionId, workspaceId, filePath, hunks = [], content = undefined } = {}) => {
    try {
      const session = requireSession(sessionId, workspaceId);
      const { target } = resolveSafeSessionFile(session, filePath);
      if (content !== undefined) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, String(content), 'utf8');
      } else {
        const prev = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
        let next = prev;
        for (const h of Array.isArray(hunks) ? hunks : []) {
          if (h?.oldText !== undefined && h?.newText !== undefined && next.includes(String(h.oldText))) {
            next = next.replace(String(h.oldText), String(h.newText));
          }
        }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, next, 'utf8');
      }
      invalidateSessionCodeGraph?.(session);
      bumpWorktreeEpoch?.(session);
      recordDeltaBoxCheckpoint?.(session, filePath);
      persistCodingState?.();
      emitSessionEvent?.(session, { type: 'file_patched', filePath });
      return { ok: true, filePath };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Failed to apply patch.') };
    }
  };

  const grepFiles = ({ sessionId, workspaceId, pattern = '', maxMatches = 100 } = {}) => {
    try {
      const session = requireSession(sessionId, workspaceId);
      const root = path.resolve(String(session?.worktreePath || session?.cwd || process.cwd()));
      const needle = String(pattern || '').trim();
      if (!needle) return { ok: true, matches: [] };
      const matches = [];
      const walk = dir => {
        if (matches.length >= maxMatches) return;
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          if (ent.name === 'node_modules' || ent.name === '.git' || ent.name === 'dist') continue;
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) {
            walk(full);
          } else if (ent.isFile()) {
            let text = '';
            try {
              text = fs.readFileSync(full, 'utf8');
            } catch (readErr) {
              void readErr;
              continue;
            }
            const lines = text.split('\n');
            for (let i = 0; i < lines.length; i++) {
              if (lines[i].includes(needle)) {
                matches.push({
                  file: path.relative(root, full).replace(/\\/g, '/'),
                  line: i + 1,
                  text: lines[i].slice(0, 240),
                });
                if (matches.length >= maxMatches) return;
              }
            }
          }
        }
      };
      walk(root);
      return { ok: true, matches };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Failed to grep files.'), matches: [] };
    }
  };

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

  const execInSession = async ({ sessionId, workspaceId, command = '', timeoutMs = 30000 } = {}) => {
    try {
      const session = requireSession(sessionId, workspaceId);
      const cwd = path.resolve(String(session?.worktreePath || session?.cwd || process.cwd()));
      const cmd = String(command || '').trim();
      if (!cmd) return { ok: false, status: 400, error: 'Empty command.' };
      return await new Promise(resolve => {
        const child = spawn('bash', ['-lc', cmd], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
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
          resolve({ ok: false, exitCode: 1, stdout, stderr, error: String(err?.message || err) });
        });
        child.on('close', code => {
          clearTimeout(timer);
          resolve({ ok: code === 0, exitCode: code ?? 1, stdout, stderr });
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
