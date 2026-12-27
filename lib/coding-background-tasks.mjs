/**
 * lib/coding-background-tasks.mjs
 *
 * Extracted non-blocking background task execution & async MCP tracking
 * subsystem from server-coding.mjs.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import {
  DEFAULT_EGRESS_NETWORK_POLICY,
  SANDBOX_DENIED_CREDENTIAL_SUBPATHS,
  buildAllowlistedEgressEnv,
  buildSandboxedSpawnSpec,
  detectHardBlockedCommand,
  evaluateExecutionPermission,
  redactBrokeredSecretsFromOutput,
  sanitizeSandboxEnv,
} from '../web/lib/coding-session-core.mjs';
import {
  ALLOWED_CODING_COMMANDS,
  resolveSandboxDockerImage,
} from './coding-sandbox-policy.mjs';
import {
  isReadOnlyExecCommand,
  resolveInsideDir,
} from './coding-worktree-helpers.mjs';
import { normalizeWorkspaceId } from '../server-sandbox.mjs';

const SHELL_BINARY_RE = /^(?:sh|bash|zsh)$/;
const COMPOUND_SHELL_SYNTAX_RE = /(?:[|&;<>`$()]|\|\||&&|\n)/;
const BG_TASK_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const MAX_BG_LOG_CHARS = 240_000;

export function createCodingBackgroundTasksManager({
  requireSession,
  resolveJobStore,
  getBroadcastFn,
  getTaskCompleteFn,
  getWorkspacePermissionPolicy,
  getDetectedSandboxCaps,
  egressProxy = null,
  collectKnownConnectorSecrets,
  bumpWorktreeEpoch,
  persistCodingState,
  emitSessionEvent,
  invalidateSessionCodeGraph,
  maxBgTasksPerWorkspace = 8,
}) {
  const bgTasks = new Map();
  const maxBgTasksPerWs = Math.max(1, Math.min(32, Number(maxBgTasksPerWorkspace) || 8));

  const emitBgEvent = (task, evt) => {
    if (!task || !evt) return;
    const payload = {
      ...evt,
      taskId: task.taskId,
      jobId: task.taskId,
      workspaceId: task.workspaceId,
      sessionId: task.sessionId || '',
      kind: task.kind,
      ts: new Date().toISOString(),
    };
    if (task.sessionId) {
      emitSessionEvent(task.sessionId, payload);
    }
    const onBroadcast = getBroadcastFn?.();
    if (typeof onBroadcast === 'function') {
      try {
        onBroadcast(payload);
      } catch (err) {
        console.warn('[coding-bg-tasks] bg event broadcast failed:', String(err?.message || err));
      }
    }
  };

  const killChildProcessTree = (child, signal = 'SIGTERM') => {
    if (!child) return;
    try {
      if (process.platform !== 'win32' && Number.isInteger(child.pid) && child.pid > 0) {
        process.kill(-child.pid, signal);
        return;
      }
    } catch (err) {
      if (err?.code !== 'ESRCH') {
        console.warn('[coding-bg-tasks] process group kill failed:', String(err?.message || err));
      }
    }
    try {
      child.kill(signal);
    } catch (err) {
      if (err?.code !== 'ESRCH') {
        console.warn('[coding-bg-tasks] child kill failed:', String(err?.message || err));
      }
    }
  };

  const appendBgLog = (task, stream, scrubbedText) => {
    const chunk = String(scrubbedText || '');
    if (!chunk) return;
    const appendBounded = (prev, next) => {
      const combined = prev + next;
      if (combined.length <= MAX_BG_LOG_CHARS) return combined;
      task.truncated = true;
      return combined.slice(combined.length - MAX_BG_LOG_CHARS);
    };
    task.combinedLog = appendBounded(task.combinedLog || '', chunk);
    if (stream === 'stderr') {
      task.stderr = appendBounded(task.stderr || '', chunk);
    } else {
      task.stdout = appendBounded(task.stdout || '', chunk);
    }
    task.totalLogChars = Number(task.totalLogChars || 0) + chunk.length;
    task.updatedAt = new Date().toISOString();
    const store = resolveJobStore();
    if (store && typeof store.appendChunk === 'function') {
      try {
        store.appendChunk(task.taskId, chunk);
      } catch (err) {
        console.warn(`[coding-bg-tasks] jobStore.appendChunk failed for ${task.taskId}:`, String(err?.message || err));
      }
    }
    emitBgEvent(task, {
      type: 'bg_task_log',
      stream: stream === 'stderr' ? 'stderr' : 'stdout',
      chunk,
      totalChars: task.totalLogChars,
    });
  };

  const pruneStaleBgTasks = () => {
    if (bgTasks.size <= 128) return;
    const entries = Array.from(bgTasks.entries())
      .filter(([, t]) => t.status !== 'running')
      .sort((a, b) => (a[1].updatedAt < b[1].updatedAt ? -1 : 1));
    while (bgTasks.size > 128 && entries.length > 0) {
      const [oldId] = entries.shift();
      bgTasks.delete(oldId);
    }
  };

  const serializeBgTask = (task) => {
    if (!task) return null;
    return {
      taskId: task.taskId,
      jobId: task.taskId,
      workspaceId: task.workspaceId,
      sessionId: task.sessionId || '',
      kind: task.kind,
      status: task.status,
      label: task.label || '',
      command: task.command || '',
      args: Array.isArray(task.args) ? [...task.args] : [],
      serverId: task.serverId || '',
      toolName: task.toolName || '',
      exitCode: task.exitCode === undefined ? null : task.exitCode,
      durationMs: Number(task.durationMs || (task.status === 'running' ? Math.max(0, Date.now() - task.startedAtMs) : 0)),
      error: String(task.error || ''),
      logBytes: Number(task.totalLogChars || 0),
      truncated: Boolean(task.truncated),
      wakeOnComplete: Boolean(task.wakeOnComplete),
      wakeThreadId: String(task.wakeThreadId || ''),
      sandboxBackend: String(task.sandboxBackend || ''),
      osIsolated: Boolean(task.osIsolated),
      networkPolicy: String(task.networkPolicy || DEFAULT_EGRESS_NETWORK_POLICY),
      worktreeEpoch: task.worktreeEpoch === undefined ? null : Number(task.worktreeEpoch),
      startedAt: task.startedAt,
      updatedAt: task.updatedAt,
      finishedAt: task.finishedAt || '',
    };
  };

  const fireBgTaskCompleteWake = (task) => {
    if (!task || !task.wakeOnComplete || task.status === 'cancelled') return;
    const onTaskComplete = getTaskCompleteFn?.();
    if (typeof onTaskComplete !== 'function') return;
    const tail = String(task.combinedLog || '').slice(-1800);
    const payload = {
      taskId: task.taskId,
      jobId: task.taskId,
      workspaceId: task.workspaceId,
      sessionId: task.sessionId || '',
      kind: task.kind,
      status: task.status,
      label: task.label || task.command || task.toolName || task.taskId,
      command: task.command || '',
      args: Array.isArray(task.args) ? [...task.args] : [],
      exitCode: task.exitCode === undefined ? null : task.exitCode,
      durationMs: Number(task.durationMs || 0),
      error: String(task.error || ''),
      logTail: tail,
      wakeThreadId: String(task.wakeThreadId || ''),
      actorUserId: String(task.actorUserId || ''),
      worktreeEpoch: task.worktreeEpoch === undefined ? null : Number(task.worktreeEpoch),
    };
    Promise.resolve()
      .then(() => onTaskComplete(payload))
      .catch(err => {
        console.warn(`[coding-bg-tasks] wake callback failed for ${task.taskId}:`, String(err?.message || err));
      });
  };

  const settleBgTask = (task, { status, exitCode = null, error = '' }) => {
    if (!task || task.settled) return;
    task.settled = true;
    if (task.timer) {
      clearTimeout(task.timer);
      task.timer = null;
    }
    if (task.killTimer) {
      clearTimeout(task.killTimer);
      task.killTimer = null;
    }
    const nowMs = Date.now();
    task.status = status;
    task.exitCode = exitCode;
    task.error = String(error || '').slice(0, 1200);
    task.durationMs = Math.max(0, nowMs - task.startedAtMs);
    task.finishedAt = new Date(nowMs).toISOString();
    task.updatedAt = task.finishedAt;
    task.child = null;
    task.abortController = null;

    const store = resolveJobStore();
    if (store) {
      try {
        if (typeof store.upsertTraceStep === 'function') {
          store.upsertTraceStep(task.taskId, {
            id: `bg_${task.taskId}_end`,
            type: task.kind,
            label: task.label || task.command || task.toolName || task.taskId,
            status: status === 'done' ? 'done' : 'error',
            summary: status === 'done'
              ? `Exited ${exitCode ?? 0} in ${task.durationMs}ms`
              : (task.error || `Exited ${exitCode ?? 1}`),
            durationMs: task.durationMs,
          });
        }
        if (status === 'done' && typeof store.finishJob === 'function') {
          store.finishJob(task.taskId, { model: task.label || task.command || task.toolName });
        } else if (status === 'cancelled' && typeof store.cancelJob === 'function') {
          store.cancelJob(task.taskId);
        } else if (typeof store.failJob === 'function') {
          store.failJob(task.taskId, task.error || `Task exited with status ${exitCode ?? 1}`);
        }
      } catch (err) {
        console.warn(`[coding-bg-tasks] jobStore settle failed for ${task.taskId}:`, String(err?.message || err));
      }
    }

    const evtType = status === 'done'
      ? 'bg_task_completed'
      : status === 'cancelled'
        ? 'bg_task_stopped'
        : 'bg_task_failed';
    emitBgEvent(task, {
      type: evtType,
      status: task.status,
      exitCode: task.exitCode,
      durationMs: task.durationMs,
      error: task.error,
      label: task.label || '',
      worktreeEpoch: task.worktreeEpoch,
    });

    fireBgTaskCompleteWake(task);
  };

  const countRunningBgTasksForWorkspace = (workspaceId) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    let count = 0;
    for (const t of bgTasks.values()) {
      if (t.workspaceId === cleanWs && t.status === 'running') count += 1;
    }
    return count;
  };

  const createBgTaskId = ({ kind, workspaceId, actorUserId, primaryModel }) => {
    const store = resolveJobStore();
    if (store && typeof store.createJob === 'function') {
      try {
        const created = store.createJob({
          kind,
          workspaceId,
          actorUserId,
          primaryModel: String(primaryModel || kind).slice(0, 80),
          status: 'running',
        });
        if (created?.jobId) return String(created.jobId);
      } catch (err) {
        console.warn('[coding-bg-tasks] createBgTaskId job store registration failed:', String(err?.message || err));
      }
    }
    return `bg_${crypto.randomBytes(6).toString('hex')}`;
  };

  const execBgInSession = async ({
    workspaceId = 'default',
    sessionId = '',
    command = '',
    args = [],
    cwd = '',
    timeoutMs = 120_000,
    approved = false,
    commandLine = '',
    label = '',
    wakeOnComplete = true,
    wakeThreadId = '',
    actorUserId = '',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const cleanWs = normalizeWorkspaceId(workspaceId);

    if (countRunningBgTasksForWorkspace(cleanWs) >= maxBgTasksPerWs) {
      return {
        ok: false,
        status: 429,
        error: `Background task limit reached (${maxBgTasksPerWs} active tasks for workspace). Wait for a task to finish or stop one with code_task_stop.`,
      };
    }

    const rawCommandLine = String(commandLine || '').trim();
    const cleanCmd = path.basename(String(command || '').trim());
    const cleanArgs = (Array.isArray(args) ? args : []).map(a => String(a ?? '')).slice(0, 80);
    const effectiveCmdLine = String(rawCommandLine || [cleanCmd, ...cleanArgs].filter(Boolean).join(' ')).trim();

    const policy = getWorkspacePermissionPolicy(cleanWs);
    const sandboxCaps = getDetectedSandboxCaps();
    const isKernelOrContainerSandboxed = Boolean(
      policy.sandboxEnabled &&
      (sandboxCaps.backend === 'bwrap' || sandboxCaps.backend === 'docker' || sandboxCaps.backend === 'sandbox-exec')
    );
    const canUseCompoundShell =
      Boolean(policy.allowCompoundShellInSandbox !== false) &&
      isKernelOrContainerSandboxed;
    const isShellCmd = SHELL_BINARY_RE.test(cleanCmd);
    const useCompoundShell = Boolean(
      canUseCompoundShell &&
      effectiveCmdLine &&
      (isShellCmd || !cleanCmd || (rawCommandLine && COMPOUND_SHELL_SYNTAX_RE.test(rawCommandLine)))
    );

    const hardBlock = detectHardBlockedCommand(effectiveCmdLine);
    if (hardBlock.blocked) {
      return {
        ok: false,
        status: 403,
        permissionDecision: 'deny',
        matchedRule: 'HARD_BLOCK',
        hardBlocked: true,
        sandboxBackend: sandboxCaps.backend,
        error: hardBlock.reason,
      };
    }

    if (!effectiveCmdLine) {
      return {
        ok: false,
        status: 400,
        sandboxBackend: sandboxCaps.backend,
        error: 'Command is required for background coding session execution.',
      };
    }

    if (!isKernelOrContainerSandboxed && (!cleanCmd || !ALLOWED_CODING_COMMANDS.has(cleanCmd))) {
      return {
        ok: false,
        status: 400,
        sandboxBackend: sandboxCaps.backend,
        error: `Command "${cleanCmd || '(empty)'}" requires an OS/container sandbox (bwrap, Docker, or sandbox-exec) because no sandbox backend is active. Fallback allowlist: ${Array.from(ALLOWED_CODING_COMMANDS).join(', ')}`,
      };
    }

    const permEval = evaluateExecutionPermission(policy, {
      toolName: 'code_exec',
      subject: effectiveCmdLine,
      commandLine: effectiveCmdLine,
      sandboxed: Boolean(policy.sandboxEnabled && sandboxCaps.osIsolated),
    });

    if (permEval.decision === 'deny') {
      return {
        ok: false,
        status: 403,
        permissionDecision: 'deny',
        matchedRule: permEval.matchedRule,
        hardBlocked: permEval.hardBlocked,
        mode: permEval.mode,
        sandboxBackend: sandboxCaps.backend,
        error: permEval.reason,
      };
    }

    if (permEval.decision === 'ask' && !approved) {
      return {
        ok: false,
        status: 409,
        requiresApproval: true,
        permissionDecision: 'ask',
        matchedRule: permEval.matchedRule,
        mode: permEval.mode,
        sandboxBackend: sandboxCaps.backend,
        commandLine: effectiveCmdLine,
        error: permEval.reason,
      };
    }

    let execCwd = s.worktreeDir;
    if (cwd) {
      try {
        execCwd = resolveInsideDir(s.worktreeDir, cwd, { allowRoot: true }).absPath;
      } catch (err) {
        return { ok: false, status: 400, error: String(err?.message || 'Invalid cwd') };
      }
    }

    const homeDir = os.homedir();
    const existingCredPaths = SANDBOX_DENIED_CREDENTIAL_SUBPATHS
      .map(rel => path.join(homeDir, rel))
      .filter(p => {
        try {
          return fs.existsSync(p);
        } catch (err) {
          console.warn(`[coding-bg-tasks] credential path probe failed for ${p}:`, String(err?.message || err));
          return false;
        }
      });

    const egressInfo = buildAllowlistedEgressEnv({
      networkIsolated: Boolean(policy.networkIsolated),
      allowlistedDomains: Array.isArray(policy.egressAllowlist) ? policy.egressAllowlist : [],
      egressProxyUrl: typeof egressProxy?.getProxyEnv === 'function'
        ? (egressProxy.getProxyEnv()?.HTTPS_PROXY || egressProxy.getProxyEnv()?.HTTP_PROXY || '')
        : '',
      caCertPath: typeof egressProxy?.getCaCertPath === 'function' ? String(egressProxy.getCaCertPath() || '') : '',
    });

    const spawnSpec = buildSandboxedSpawnSpec({
      backend: policy.sandboxEnabled ? sandboxCaps.backend : 'constrained_exec',
      worktreeDir: s.worktreeDir,
      execCwd,
      command: cleanCmd || 'sh',
      args: cleanArgs,
      homeDir,
      existingCredPaths,
      networkIsolated: Boolean(policy.networkIsolated),
      allowLocalPorts: Array.isArray(policy.allowLocalPorts) ? policy.allowLocalPorts : [],
      allowCompoundShell: useCompoundShell,
      compoundCommandLine: effectiveCmdLine,
      egressProxyUrl: egressInfo.proxyActive ? (egressInfo.env.HTTPS_PROXY || '') : '',
      egressCaCertPath: egressInfo.proxyActive ? (egressInfo.env.SSL_CERT_FILE || '') : '',
      allowlistedDomains: egressInfo.allowlistedDomains,
      dockerImage: resolveSandboxDockerImage(),
    });

    const clampedTimeout = Math.max(1000, Math.min(1_800_000, Number(timeoutMs) || 120_000));
    const safeEnv = sanitizeSandboxEnv(process.env, {
      egressEnv: egressInfo.env,
      networkPolicy: egressInfo.networkPolicy,
    });
    const redactionSecrets = collectKnownConnectorSecrets(cleanWs);
    const scrubOut = text => redactBrokeredSecretsFromOutput(text, redactionSecrets);

    const startedAtMs = Date.now();
    const startedAt = new Date(startedAtMs).toISOString();
    const taskLabel = String(label || effectiveCmdLine).trim().slice(0, 120);
    const taskId = createBgTaskId({
      kind: 'code_exec_bg',
      workspaceId: cleanWs,
      actorUserId: String(actorUserId || ''),
      primaryModel: taskLabel,
    });

    const task = {
      taskId,
      workspaceId: cleanWs,
      sessionId: s.sessionId,
      kind: 'code_exec_bg',
      status: 'running',
      label: taskLabel,
      command: cleanCmd,
      args: cleanArgs,
      serverId: '',
      toolName: '',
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
      sandboxBackend: spawnSpec.backend,
      osIsolated: Boolean(spawnSpec.osIsolated),
      networkPolicy: spawnSpec.networkPolicy || DEFAULT_EGRESS_NETWORK_POLICY,
      worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
      startedAtMs,
      startedAt,
      updatedAt: startedAt,
      finishedAt: '',
      durationMs: 0,
      settled: false,
      child: null,
      abortController: null,
      timer: null,
      killTimer: null,
    };

    pruneStaleBgTasks();
    bgTasks.set(taskId, task);

    const store = resolveJobStore();
    if (store && typeof store.upsertTraceStep === 'function') {
      try {
        store.upsertTraceStep(taskId, {
          id: `bg_${taskId}_start`,
          type: 'code_exec_bg',
          label: taskLabel,
          status: 'running',
          summary: `Started "${effectiveCmdLine}"`,
        });
      } catch (err) {
        console.warn(`[coding-bg-tasks] bg task start trace step failed for ${taskId}:`, String(err?.message || err));
      }
    }

    emitBgEvent(task, {
      type: 'bg_task_started',
      status: 'running',
      label: taskLabel,
      command: cleanCmd,
      args: cleanArgs,
      sandboxBackend: spawnSpec.backend,
      networkPolicy: task.networkPolicy,
    });

    let child;
    try {
      child = spawn(spawnSpec.spawnCommand, spawnSpec.spawnArgs, {
        cwd: execCwd,
        shell: false,
        detached: process.platform !== 'win32',
        env: safeEnv,
      });
    } catch (err) {
      const msg = scrubOut(String(err?.message || 'Failed to spawn background command'));
      settleBgTask(task, { status: 'error', exitCode: 1, error: msg });
      return {
        ok: false,
        status: 500,
        taskId,
        jobId: taskId,
        sessionId: s.sessionId,
        error: msg,
      };
    }

    task.child = child;
    task.timer = setTimeout(() => {
      if (task.settled) return;
      killChildProcessTree(child, 'SIGTERM');
      task.killTimer = setTimeout(() => killChildProcessTree(child, 'SIGKILL'), 2000);
      task.killTimer.unref?.();
      settleBgTask(task, {
        status: 'error',
        exitCode: 124,
        error: `Background command timed out after ${clampedTimeout}ms.`,
      });
    }, clampedTimeout);
    task.timer.unref?.();

    child.stdout?.on('data', chunk => {
      if (task.settled) return;
      appendBgLog(task, 'stdout', scrubOut(chunk.toString('utf8')));
    });
    child.stderr?.on('data', chunk => {
      if (task.settled) return;
      appendBgLog(task, 'stderr', scrubOut(chunk.toString('utf8')));
    });
    child.on('error', err => {
      if (task.settled) return;
      const msg = scrubOut(String(err?.message || 'Background process error'));
      appendBgLog(task, 'stderr', `${msg}\n`);
      settleBgTask(task, { status: 'error', exitCode: 1, error: msg });
    });
    child.on('close', code => {
      if (task.settled) return;
      const exitCode = Number(code ?? 0);
      try {
        if (!isReadOnlyExecCommand(cleanCmd, cleanArgs)) {
          bumpWorktreeEpoch(s, `code_exec_bg:${cleanCmd}`);
          task.worktreeEpoch = Math.max(0, Number(s.worktreeEpoch) || 0);
          persistCodingState();
        } else {
          invalidateSessionCodeGraph(s.sessionId);
        }
      } catch (err) {
        console.warn('[coding-bg-tasks] bg task post-exit worktree sync failed:', String(err?.message || err));
      }
      settleBgTask(task, {
        status: exitCode === 0 ? 'done' : 'error',
        exitCode,
        error: exitCode === 0 ? '' : `Command exited with status ${exitCode}.`,
      });
    });

    return {
      ok: true,
      status: 202,
      taskId,
      jobId: taskId,
      sessionId: s.sessionId,
      taskStatus: 'running',
      label: taskLabel,
      command: cleanCmd,
      args: cleanArgs,
      sandboxBackend: spawnSpec.backend,
      osIsolated: Boolean(spawnSpec.osIsolated),
      networkPolicy: task.networkPolicy,
      wakeOnComplete: task.wakeOnComplete,
      startedAt,
      timeoutMs: clampedTimeout,
    };
  };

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
        console.warn(`[coding-bg-tasks] async MCP abort on timeout failed for ${task.taskId}:`, String(err?.message || err));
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
        console.warn('[coding-bg-tasks] jobStore list hydrate failed:', String(err?.message || err));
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
        console.warn('[coding-bg-tasks] cancel bg task abort failed:', String(err?.message || err));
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

  const disposeBgTasks = () => {
    for (const task of bgTasks.values()) {
      if (task.timer) { clearTimeout(task.timer); task.timer = null; }
      if (task.killTimer) { clearTimeout(task.killTimer); task.killTimer = null; }
      if (task.child && !task.settled) {
        killChildProcessTree(task.child, 'SIGKILL');
      }
      if (task.abortController && !task.settled) {
        try {
          task.abortController.abort(new Error('Session manager disposed'));
        } catch (err) {
          console.warn(`[coding-bg-tasks] dispose task abort failed for ${task.taskId}:`, String(err?.message || err));
        }
      }
    }
    bgTasks.clear();
  };

  return {
    execBgInSession,
    trackAsyncMcpTask,
    getBackgroundTaskStatus,
    getBackgroundTaskLogs,
    stopBackgroundTask,
    disposeBgTasks,
  };
}
