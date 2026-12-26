// Coding session file editing, patching, grep, execution, and background task helpers.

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
  captureWorktreeSnapshot,
  checkChangedFilesDiagnosticsDelta,
  isReadOnlyExecCommand,
  listSnapshotChangedPaths,
  resolveInsideDir,
  restoreWorktreeSnapshot,
} from './coding-worktree-helpers.mjs';
import { createCodingFileOpsManager } from './coding-file-ops.mjs';

const DEFAULT_SHELL_BINARY_RE = /^(?:sh|bash|zsh)$/;
const DEFAULT_COMPOUND_SHELL_SYNTAX_RE = /(?:[|&;<>`$()]|\|\||&&|\n)/;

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
  getDetectedSandboxCaps,
  collectKnownConnectorSecrets,
  microVmWorker = null,
  egressProxy = null,
  SHELL_BINARY_RE = DEFAULT_SHELL_BINARY_RE,
  COMPOUND_SHELL_SYNTAX_RE = DEFAULT_COMPOUND_SHELL_SYNTAX_RE,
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

  const execInSession = async ({
    sessionId = '',
    workspaceId = 'default',
    command = '',
    args = [],
    commandLine = '',
    cwd = '',
    timeoutMs = 30000,
    approved = false,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk || !chk.ok) return chk || { ok: false, status: 404, error: 'Session not found.' };
    const session = chk.session;
    const cleanWs = String(workspaceId || session?.workspaceId || 'default').trim() || 'default';
    try {
      const worktreeRoot = path.resolve(String(session?.worktreeDir || session?.worktreePath || session?.cwd || process.cwd()));
      const policy = typeof getWorkspacePermissionPolicy === 'function'
        ? getWorkspacePermissionPolicy(cleanWs)
        : { mode: 'auto', sandboxEnabled: true, networkIsolated: true, allowCompoundShellInSandbox: true, allowLocalPorts: [], egressAllowlist: [], allowRules: [], askRules: [], denyRules: [] };
      const sandboxCaps = typeof getDetectedSandboxCaps === 'function'
        ? getDetectedSandboxCaps()
        : { backend: 'constrained_exec', osIsolated: false };
      const microVmActive = Boolean(policy.sandboxEnabled !== false && microVmWorker?.isAvailable?.());
      const effectiveBackend = microVmActive
        ? 'microvm_worker'
        : (policy.sandboxEnabled !== false ? String(sandboxCaps.backend || 'constrained_exec') : 'constrained_exec');
      const isKernelOrContainerSandboxed = Boolean(
        policy.sandboxEnabled !== false &&
        (microVmActive || (sandboxCaps.osIsolated && ['bwrap', 'docker', 'sandbox-exec'].includes(effectiveBackend)))
      );

      const cleanCmd = String(command || '').trim();
      const cleanArgs = Array.isArray(args) ? args.map(a => String(a ?? '')) : [];
      const rawCommandLine = String(commandLine || '').trim();
      const effectiveCmdLine = rawCommandLine || [cleanCmd, ...cleanArgs].filter(Boolean).join(' ').trim();

      if (!effectiveCmdLine) {
        return { ok: false, status: 400, sandboxBackend: effectiveBackend, error: 'Empty command.' };
      }

      // 1. Hard-block dangerous commands regardless of mode, allow rules, or approved flag.
      const hardBlock = detectHardBlockedCommand(effectiveCmdLine);
      if (hardBlock.blocked) {
        return {
          ok: false,
          status: 403,
          permissionDecision: 'deny',
          matchedRule: hardBlock.rule || 'HARD_BLOCK',
          hardBlocked: true,
          sandboxBackend: effectiveBackend,
          error: hardBlock.reason,
        };
      }

      const wantsCompoundShell = Boolean(
        (rawCommandLine && (!cleanCmd || SHELL_BINARY_RE.test(cleanCmd) || COMPOUND_SHELL_SYNTAX_RE.test(rawCommandLine))) ||
        (cleanCmd && SHELL_BINARY_RE.test(cleanCmd))
      );
      const useCompoundShell = Boolean(
        wantsCompoundShell &&
        isKernelOrContainerSandboxed &&
        policy.allowCompoundShellInSandbox !== false
      );

      // 2. Enforce static fallback allowlist when no OS/container/MicroVM sandbox is active.
      if (!isKernelOrContainerSandboxed && (!cleanCmd || !ALLOWED_CODING_COMMANDS.has(cleanCmd))) {
        return {
          ok: false,
          status: 400,
          sandboxBackend: effectiveBackend,
          error: `Command "${cleanCmd || '(empty)'}" requires an OS/container sandbox (bwrap, Docker, sandbox-exec, or MicroVM) because no sandbox backend is active. Fallback allowlist: ${Array.from(ALLOWED_CODING_COMMANDS).join(', ')}`,
        };
      }

      // 3. Evaluate permission policy (hard-block > deny > ask > allow > mode).
      const permEval = evaluateExecutionPermission(policy, {
        toolName: 'code_exec',
        subject: effectiveCmdLine,
        commandLine: effectiveCmdLine,
        sandboxed: isKernelOrContainerSandboxed,
      });

      if (permEval.decision === 'deny') {
        return {
          ok: false,
          status: 403,
          permissionDecision: 'deny',
          matchedRule: permEval.matchedRule,
          hardBlocked: permEval.hardBlocked,
          mode: permEval.mode,
          sandboxBackend: effectiveBackend,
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
          sandboxBackend: effectiveBackend,
          commandLine: effectiveCmdLine,
          error: permEval.reason,
        };
      }

      // 4. Enforce cwd containment within the session worktree root.
      let effectiveCwd = worktreeRoot;
      if (cwd) {
        try {
          effectiveCwd = resolveInsideDir(worktreeRoot, String(cwd), { allowRoot: true }).absPath;
        } catch (err) {
          return { ok: false, status: 400, sandboxBackend: effectiveBackend, error: String(err?.message || 'Path escapes session workspace root.') };
        }
      }

      // 5. Probe credential paths, build egress policy, sanitize env, and prepare output redaction.
      const homeDir = os.homedir();
      const existingCredPaths = SANDBOX_DENIED_CREDENTIAL_SUBPATHS
        .map(rel => path.join(homeDir, rel))
        .filter(p => {
          try {
            return fs.existsSync(p);
          } catch {
            return false;
          }
        });

      const egressInfo = buildAllowlistedEgressEnv({
        networkIsolated: policy.networkIsolated !== false,
        allowlistedDomains: Array.isArray(policy.egressAllowlist) ? policy.egressAllowlist : [],
        egressProxyUrl: typeof egressProxy?.getProxyEnv === 'function'
          ? (egressProxy.getProxyEnv()?.HTTPS_PROXY || egressProxy.getProxyEnv()?.HTTP_PROXY || '')
          : '',
        caCertPath: typeof egressProxy?.getCaCertPath === 'function' ? String(egressProxy.getCaCertPath() || '') : '',
      });

      const safeEnv = sanitizeSandboxEnv(process.env, {
        egressEnv: egressInfo.env,
        networkPolicy: egressInfo.networkPolicy,
      });

      const redactionSecrets = typeof collectKnownConnectorSecrets === 'function'
        ? collectKnownConnectorSecrets(cleanWs)
        : [];
      const scrubOut = text => redactBrokeredSecretsFromOutput(String(text || ''), redactionSecrets);

      const readOnlyCmd = !useCompoundShell && isReadOnlyExecCommand(cleanCmd, cleanArgs);
      const preSnap = !readOnlyCmd && !microVmActive ? captureWorktreeSnapshot(worktreeRoot) : null;
      const clampedTimeout = Math.max(1000, Math.min(1_800_000, Number(timeoutMs) || 30000));
      const startedAt = Date.now();

      let execResult;
      let usedBackend = effectiveBackend;
      let osIsolated = false;
      let networkPolicy = egressInfo.networkPolicy || DEFAULT_EGRESS_NETWORK_POLICY;

      if (microVmActive && typeof microVmWorker?.executeVmTool === 'function') {
        const vmCmd = useCompoundShell ? 'sh' : (cleanCmd || 'sh');
        const vmArgs = useCompoundShell ? ['-lc', effectiveCmdLine] : cleanArgs;
        osIsolated = true;
        const vmRes = await microVmWorker.executeVmTool('vm_exec', {
          workspaceId: cleanWs,
          sessionId: session.sessionId,
          command: vmCmd,
          args: vmArgs,
          commandLine: effectiveCmdLine,
          cwd: effectiveCwd,
          env: safeEnv,
          timeoutMs: clampedTimeout,
          networkPolicy,
        });
        execResult = {
          exitCode: typeof vmRes?.exitCode === 'number' ? vmRes.exitCode : (vmRes?.ok ? 0 : 1),
          stdout: scrubOut(vmRes?.stdout || ''),
          stderr: scrubOut(vmRes?.stderr || ''),
          error: vmRes?.error ? scrubOut(vmRes.error) : '',
        };
      } else {
        const spawnSpec = buildSandboxedSpawnSpec({
          backend: policy.sandboxEnabled !== false ? sandboxCaps.backend : 'constrained_exec',
          worktreeDir: worktreeRoot,
          execCwd: effectiveCwd,
          command: useCompoundShell ? 'sh' : cleanCmd,
          args: useCompoundShell ? ['-lc', effectiveCmdLine] : cleanArgs,
          homeDir,
          existingCredPaths,
          networkIsolated: policy.networkIsolated !== false,
          allowLocalPorts: Array.isArray(policy.allowLocalPorts) ? policy.allowLocalPorts : [],
          allowCompoundShell: useCompoundShell,
          compoundCommandLine: effectiveCmdLine,
          egressProxyUrl: egressInfo.proxyActive ? (egressInfo.env.HTTPS_PROXY || '') : '',
          egressCaCertPath: egressInfo.proxyActive ? (egressInfo.env.SSL_CERT_FILE || '') : '',
          allowlistedDomains: egressInfo.allowlistedDomains,
          dockerImage: resolveSandboxDockerImage(),
        });
        usedBackend = spawnSpec.backend;
        osIsolated = Boolean(spawnSpec.osIsolated);
        networkPolicy = spawnSpec.networkPolicy || networkPolicy;

        execResult = await new Promise(resolve => {
          const child = spawn(spawnSpec.spawnCommand, spawnSpec.spawnArgs, {
            cwd: effectiveCwd,
            env: safeEnv,
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          let stdout = '';
          let stderr = '';
          let settled = false;
          const finish = res => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(res);
          };
          const timer = setTimeout(() => {
            killChildProcessTree(child, 'SIGKILL');
            finish({
              exitCode: 124,
              stdout: scrubOut(stdout),
              stderr: scrubOut(stderr),
              error: `Command timed out after ${clampedTimeout}ms.`,
            });
          }, clampedTimeout);
          child.stdout.on('data', d => {
            stdout = (stdout + d.toString()).slice(-MAX_BG_LOG_CHARS);
          });
          child.stderr.on('data', d => {
            stderr = (stderr + d.toString()).slice(-MAX_BG_LOG_CHARS);
          });
          child.on('error', err => {
            recordSessionFailure?.(session, err);
            finish({
              exitCode: 1,
              stdout: scrubOut(stdout),
              stderr: scrubOut(stderr),
              error: scrubOut(err?.message || err),
            });
          });
          child.on('close', code => {
            finish({
              exitCode: code ?? 1,
              stdout: scrubOut(stdout),
              stderr: scrubOut(stderr),
              error: '',
            });
          });
        });
      }

      const exitCode = Number(execResult.exitCode ?? 1);
      const stdout = execResult.stdout || '';
      const stderr = execResult.stderr || '';
      const durationMs = Date.now() - startedAt;

      let rolledBack = false;
      let admissionRejected = false;
      let transaction = preSnap?.ok
        ? { snapshotted: true, changed: false, rolledBack: false, reason: '', changedPaths: [] }
        : undefined;

      if (preSnap?.ok) {
        const diffInfo = listSnapshotChangedPaths(worktreeRoot, preSnap);
        const changedPaths = Array.isArray(diffInfo?.paths) ? diffInfo.paths : [];
        if (changedPaths.length > 0) {
          transaction.changed = true;
          transaction.changedPaths = changedPaths;
          if (exitCode !== 0) {
            restoreWorktreeSnapshot(worktreeRoot, preSnap);
            rolledBack = true;
            transaction.rolledBack = true;
            transaction.reason = 'exec_nonzero_exit';
          } else {
            const delta = checkChangedFilesDiagnosticsDelta(worktreeRoot, preSnap, changedPaths);
            if (delta.regressed) {
              restoreWorktreeSnapshot(worktreeRoot, preSnap);
              rolledBack = true;
              admissionRejected = true;
              transaction.rolledBack = true;
              transaction.reason = 'exec_diagnostics_regression';
              transaction.regressions = delta.regressions;
            } else {
              bumpWorktreeEpoch?.(session, 'exec');
              invalidateSessionCodeGraph?.(session.sessionId);
              persistCodingState?.();
            }
          }
        }
      }

      const ok = exitCode === 0 && !admissionRejected;
      const baseRes = {
        ok,
        ...(admissionRejected ? { status: 422 } : {}),
        exitCode,
        stdout,
        stderr,
        output: `${stdout}${stderr}`,
        durationMs,
        sandboxBackend: usedBackend,
        osIsolated,
        networkPolicy,
        rolledBack,
        ...(admissionRejected ? { admissionRejected: true, error: 'Execution introduced syntax/diagnostics regressions and was rolled back.' } : {}),
        ...(execResult.error && !admissionRejected ? { error: execResult.error } : {}),
        ...(transaction ? { transaction } : {}),
        worktreeEpoch: Math.max(0, Number(session?.worktreeEpoch) || 0),
      };
      return baseRes;
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Execution failed.') };
    }
  };

  const execBgInSession = ({ sessionId, workspaceId = 'default', command = '', args = [], commandLine = '', cwd = '', timeoutMs = 30000, approved = false, label = '' } = {}) => {
    const taskId = createBgTaskId({ kind: 'exec', workspaceId });
    const now = new Date().toISOString();
    const task = {
      id: taskId,
      kind: 'exec',
      workspaceId,
      sessionId,
      label: label || String(commandLine || command || '').slice(0, 80),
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
    void execInSession({ sessionId, workspaceId, command, args, commandLine, cwd, timeoutMs, approved }).then(res => {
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
