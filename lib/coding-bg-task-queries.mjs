/**
 * lib/coding-bg-task-queries.mjs
 *
 * Extracted async MCP task tracking and background task query/log/stop operations
 * from server-coding.mjs, sharing bgTasks and lifecycle helpers from createCodingExecOps.
 */

import {
  DEFAULT_EGRESS_NETWORK_POLICY,
  redactBrokeredSecretsFromOutput,
} from '../web/lib/coding-session-core.mjs';
import { normalizeWorkspaceId } from '../server-sandbox.mjs';

export function createCodingBgTaskQueries({
  bgTasks,
  BG_TASK_ID_RE,
  resolveJobStore,
  getCollectKnownConnectorSecrets,
  createBgTaskId,
  pruneStaleBgTasks,
  emitBgEvent,
  appendBgLog,
  settleBgTask,
  serializeBgTask,
  killChildProcessTree,
}) {
  const collectKnownConnectorSecrets = (...args) => getCollectKnownConnectorSecrets()(...args);

  const trackAsyncMcpTask = ({
    workspaceId = 'default',
    sessionId = '',
    serverId = '',
    toolName = '',
    label = '',
    promise = null,
    abortController = null,
    wakeOnComplete = true,
    wakeThreadId = '',
    actorUserId = '',
    timeoutMs = 300_000,
  } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    const taskLabel = String(label || `${serverId}:${toolName}` || 'async_mcp').trim().slice(0, 120);
    const taskId = createBgTaskId({
      kind: 'async_mcp',
      workspaceId: cleanWs,
      actorUserId: String(actorUserId || ''),
      primaryModel: taskLabel,
    });
    const startedAtMs = Date.now();
    const startedAt = new Date(startedAtMs).toISOString();
    const redactionSecrets = collectKnownConnectorSecrets(cleanWs);
    const scrubOut = text => redactBrokeredSecretsFromOutput(text, redactionSecrets);

    const task = {
      taskId,
      workspaceId: cleanWs,
      sessionId: String(sessionId || '').trim(),
      kind: 'async_mcp',
      status: 'running',
      label: taskLabel,
      command: '',
      args: [],
      serverId: String(serverId || '').slice(0, 80),
      toolName: String(toolName || '').slice(0, 120),
      exitCode: null,
      error: '',
      stdout: '',
      stderr: '',
      combinedLog: '',
      totalLogChars: 0,
      truncated: false,
      wakeOnComplete: wakeOnComplete !== false,
      wakeThreadId: String(wakeThreadId || '').trim().slice(0, 120),
      actorUserId: String(actorUserId || '').trim().slice(0, 80),
      sandboxBackend: 'mcp_async',
      osIsolated: false,
      networkPolicy: 'brokered_mcp',
      worktreeEpoch: null,
      startedAtMs,
      startedAt,
      updatedAt: startedAt,
      finishedAt: '',
      durationMs: 0,
      settled: false,
      child: null,
      abortController: abortController || null,
      timer: null,
      killTimer: null,
    };

    pruneStaleBgTasks();
    bgTasks.set(taskId, task);
    emitBgEvent(task, {
      type: 'bg_task_started',
      status: 'running',
      label: taskLabel,
      serverId: task.serverId,
      toolName: task.toolName,
    });

    const clampedTimeout = Math.max(1000, Math.min(1_800_000, Number(timeoutMs) || 300_000));
    task.timer = setTimeout(() => {
      if (task.settled) return;
      try {
        task.abortController?.abort(new Error('Async MCP task timed out'));
      } catch (err) {
        console.warn(`[server-coding] async MCP abort on timeout failed for ${task.taskId}:`, String(err?.message || err));
      }
      settleBgTask(task, { status: 'error', exitCode: 124, error: `Async MCP task timed out after ${clampedTimeout}ms.` });
    }, clampedTimeout);
    task.timer.unref?.();

    if (promise && typeof promise.then === 'function') {
      Promise.resolve(promise)
        .then(result => {
          if (task.settled) return;
          const summaryText = typeof result === 'string'
            ? result
            : JSON.stringify(result ?? { ok: true }, null, 2);
          appendBgLog(task, 'stdout', scrubOut(summaryText));
          settleBgTask(task, { status: 'done', exitCode: 0, error: '' });
        })
        .catch(err => {
          if (task.settled) return;
          const msg = scrubOut(String(err?.message || err || 'Async MCP task failed.'));
          appendBgLog(task, 'stderr', `${msg}\n`);
          settleBgTask(task, { status: 'error', exitCode: 1, error: msg });
        });
    }

    return {
      ok: true,
      status: 202,
      taskId,
      jobId: taskId,
      task: serializeBgTask(task),
    };
  };

  const getBackgroundTaskStatus = ({
    workspaceId = 'default',
    taskId = '',
    sessionId = '',
    status = '',
  } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    const cleanTid = String(taskId || '').trim();
    if (cleanTid) {
      if (!BG_TASK_ID_RE.test(cleanTid)) {
        return { ok: false, status: 400, error: 'Invalid taskId format.' };
      }
      const live = bgTasks.get(cleanTid);
      if (live) {
        if (live.workspaceId !== cleanWs) {
          return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
        }
        return { ok: true, task: serializeBgTask(live) };
      }
      const store = resolveJobStore();
      const persisted = store && typeof store.getJob === 'function' ? store.getJob(cleanTid) : null;
      if (persisted && (persisted.kind === 'code_exec_bg' || persisted.kind === 'async_mcp')) {
        if (normalizeWorkspaceId(persisted.workspaceId) !== cleanWs) {
          return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
        }
        return {
          ok: true,
          task: {
            taskId: persisted.jobId,
            jobId: persisted.jobId,
            workspaceId: persisted.workspaceId,
            sessionId: '',
            kind: persisted.kind,
            status: persisted.status,
            label: persisted.modelUsed || persisted.kind,
            command: persisted.modelUsed || '',
            args: [],
            exitCode: persisted.status === 'done' ? 0 : (persisted.status === 'error' ? 1 : null),
            durationMs: 0,
            error: String(persisted.error || ''),
            logBytes: String(persisted.text || '').length,
            truncated: false,
            wakeOnComplete: false,
            wakeThreadId: '',
            sandboxBackend: '',
            osIsolated: false,
            networkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
            worktreeEpoch: null,
            startedAt: persisted.createdAt,
            updatedAt: persisted.updatedAt,
            finishedAt: persisted.status === 'running' ? '' : persisted.updatedAt,
          },
        };
      }
      return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
    }

    const cleanSid = String(sessionId || '').trim();
    const cleanStatus = String(status || '').trim().toLowerCase();
    const seen = new Set();
    const tasks = [];
    for (const t of bgTasks.values()) {
      if (t.workspaceId !== cleanWs) continue;
      if (cleanSid && t.sessionId !== cleanSid) continue;
      if (cleanStatus && t.status !== cleanStatus) continue;
      seen.add(t.taskId);
      tasks.push(serializeBgTask(t));
    }
    const store = resolveJobStore();
    if (store && typeof store.listJobs === 'function' && !cleanSid) {
      try {
        const persisted = store.listJobs([], { workspaceId: cleanWs });
        for (const j of persisted) {
          if (seen.has(j.jobId)) continue;
          if (j.kind !== 'code_exec_bg' && j.kind !== 'async_mcp') continue;
          if (cleanStatus && j.status !== cleanStatus) continue;
          tasks.push({
            taskId: j.jobId,
            jobId: j.jobId,
            workspaceId: j.workspaceId,
            sessionId: '',
            kind: j.kind,
            status: j.status,
            label: j.modelUsed || j.kind,
            command: j.modelUsed || '',
            args: [],
            exitCode: j.status === 'done' ? 0 : (j.status === 'error' ? 1 : null),
            durationMs: 0,
            error: String(j.error || ''),
            logBytes: Number(j.textLength || 0),
            truncated: false,
            wakeOnComplete: false,
            wakeThreadId: '',
            sandboxBackend: '',
            osIsolated: false,
            networkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
            worktreeEpoch: null,
            startedAt: j.createdAt,
            updatedAt: j.updatedAt,
            finishedAt: j.status === 'running' ? '' : j.updatedAt,
          });
        }
      } catch (err) {
        console.warn('[server-coding] jobStore list hydrate failed:', String(err?.message || err));
      }
    }
    tasks.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    return {
      ok: true,
      tasks,
      runningCount: tasks.filter(t => t.status === 'running').length,
      totalCount: tasks.length,
    };
  };

  const getBackgroundTaskLogs = ({
    workspaceId = 'default',
    taskId = '',
    offset = 0,
    tailLines = 0,
    maxChars = 8000,
    stream = 'all',
  } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    const cleanTid = String(taskId || '').trim();
    if (!cleanTid || !BG_TASK_ID_RE.test(cleanTid)) {
      return { ok: false, status: 400, error: 'Valid taskId is required.' };
    }
    const clampedMax = Math.max(1, Math.min(64_000, Number(maxChars) || 8000));
    const cleanStream = ['stdout', 'stderr', 'all'].includes(String(stream || '').toLowerCase())
      ? String(stream).toLowerCase()
      : 'all';

    let rawLog = '';
    let taskStatus = '';
    let exitCode = null;
    let truncatedBuffer = false;
    const live = bgTasks.get(cleanTid);
    if (live) {
      if (live.workspaceId !== cleanWs) {
        return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
      }
      rawLog = cleanStream === 'stdout' ? live.stdout : cleanStream === 'stderr' ? live.stderr : live.combinedLog;
      taskStatus = live.status;
      exitCode = live.exitCode;
      truncatedBuffer = Boolean(live.truncated);
    } else {
      const store = resolveJobStore();
      const persisted = store && typeof store.getJob === 'function' ? store.getJob(cleanTid) : null;
      if (!persisted || (persisted.kind !== 'code_exec_bg' && persisted.kind !== 'async_mcp')) {
        return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
      }
      if (normalizeWorkspaceId(persisted.workspaceId) !== cleanWs) {
        return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
      }
      rawLog = String(persisted.text || '');
      taskStatus = persisted.status;
      exitCode = persisted.status === 'done' ? 0 : (persisted.status === 'error' ? 1 : null);
    }

    let sliced = '';
    let nextOffset = rawLog.length;
    const tail = Math.max(0, Math.floor(Number(tailLines) || 0));
    if (tail > 0) {
      const lines = rawLog.split('\n');
      sliced = lines.slice(-tail).join('\n');
      if (sliced.length > clampedMax) sliced = sliced.slice(sliced.length - clampedMax);
    } else {
      const start = Math.max(0, Math.min(rawLog.length, Math.floor(Number(offset) || 0)));
      sliced = rawLog.slice(start, start + clampedMax);
      nextOffset = start + sliced.length;
    }

    return {
      ok: true,
      taskId: cleanTid,
      status: taskStatus,
      exitCode,
      stream: cleanStream,
      logs: sliced,
      nextOffset,
      totalChars: rawLog.length,
      hasMore: nextOffset < rawLog.length,
      truncatedBuffer,
    };
  };

  const stopBackgroundTask = ({
    workspaceId = 'default',
    taskId = '',
    reason = 'Stopped by user.',
  } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    const cleanTid = String(taskId || '').trim();
    if (!cleanTid || !BG_TASK_ID_RE.test(cleanTid)) {
      return { ok: false, status: 400, error: 'Valid taskId is required.' };
    }
    const task = bgTasks.get(cleanTid);
    if (!task) {
      const store = resolveJobStore();
      const persisted = store && typeof store.getJob === 'function' ? store.getJob(cleanTid) : null;
      if (persisted && (persisted.kind === 'code_exec_bg' || persisted.kind === 'async_mcp') && normalizeWorkspaceId(persisted.workspaceId) === cleanWs) {
        if (persisted.status === 'running' && typeof store.cancelJob === 'function') {
          store.cancelJob(cleanTid);
        }
        return { ok: true, taskId: cleanTid, status: 'cancelled', alreadyStopped: persisted.status !== 'running' };
      }
      return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
    }
    if (task.workspaceId !== cleanWs) {
      return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
    }
    if (task.settled || task.status !== 'running') {
      return { ok: true, taskId: cleanTid, status: task.status, alreadyStopped: true, task: serializeBgTask(task) };
    }
    const child = task.child;
    const ac = task.abortController;
    settleBgTask(task, {
      status: 'cancelled',
      exitCode: null,
      error: String(reason || 'Stopped by user.').slice(0, 240),
    });
    if (ac) {
      try {
        ac.abort(new Error('Cancelled by user'));
      } catch (err) {
        console.warn('[server-coding] cancel bg task abort failed:', String(err?.message || err));
      }
    }
    if (child) {
      killChildProcessTree(child, 'SIGTERM');
      const forceTimer = setTimeout(() => killChildProcessTree(child, 'SIGKILL'), 1500);
      forceTimer.unref?.();
    }
    return {
      ok: true,
      taskId: cleanTid,
      status: 'cancelled',
      alreadyStopped: false,
      task: serializeBgTask(task),
    };
  };


  return {
    trackAsyncMcpTask,
    getBackgroundTaskStatus,
    getBackgroundTaskLogs,
    stopBackgroundTask,
  };
}
