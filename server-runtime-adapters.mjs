/**
 * Unified SandboxRuntime & BrowserSessionRuntime Adapters (3 Backends):
 * 1. DockerSandboxRuntime (persistent per-workspace Docker containers for BOTH runCode & vm_exec,
 *    with Linux bubblewrap `bwrap` namespace fallback via server-sandbox.mjs)
 * 2. CloudflareContainerRuntime (@cloudflare/sandbox / env.SANDBOX or remote SANDBOX_URL runner)
 * 3. CompanionNodeRuntime (outbound WebSocket tunnel authenticated via `local_nodes` lease)
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import {
  evaluateLocalNodeLease,
  validateLocalNodeCommand,
} from './web/lib/duet-core.mjs';
import {
  normalizeSandboxLanguage,
  normalizeWorkspaceRelPath,
  sanitizeSandboxResult,
  sanitizeScratchFilename,
  validateSandboxArgs,
  validateVmToolArgs,
} from './web/lib/sandbox-core.mjs';
import {
  buildRunnerScriptContent,
  isRestrictedBrowserProfileArg,
  normalizeNetworkPolicy,
  normalizeWorkspaceId,
} from './server-sandbox.mjs';

import {
  RUNTIME_ADAPTER_TYPES,
  createCloudflareContainerAdapter,
  createCompanionNodeManager,
  selectSandboxRuntimeAdapter,
} from './web/lib/runtime-adapters-core.mjs';

export {
  RUNTIME_ADAPTER_TYPES,
  createCloudflareContainerAdapter,
  createCompanionNodeManager,
  selectSandboxRuntimeAdapter,
};
const TABLE_SENTINEL = '__AIKB_TABLE_JSON__:';

function extractTableMarkers(rawStdout = '') {
  const lines = String(rawStdout || '').split(/\r?\n/);
  const kept = [];
  let tableData = null;
  for (const line of lines) {
    if (line.startsWith(TABLE_SENTINEL)) {
      try {
        tableData = JSON.parse(line.slice(TABLE_SENTINEL.length));
      } catch {}
    } else {
      kept.push(line);
    }
  }
  return { cleanStdout: kept.join('\n').trimEnd(), tableData };
}

export function probeDockerAvailability({
  dockerImage = '',
  dockerBin = 'docker',
  spawnSyncImpl = spawnSync,
} = {}) {
  const cleanImg = String(dockerImage || '').trim();
  if (!cleanImg) {
    return { available: false, reason: 'AIKB_DOCKER_SANDBOX_IMAGE not configured' };
  }
  try {
    const infoRes = spawnSyncImpl(dockerBin, ['info', '--format', '{{.ServerVersion}}'], {
      stdio: 'pipe',
      timeout: 3000,
      encoding: 'utf8',
    });
    if (infoRes.error || infoRes.status !== 0) {
      return {
        available: false,
        reason: String(infoRes.error?.message || infoRes.stderr || 'Docker daemon unreachable').trim().slice(0, 200),
      };
    }
    return {
      available: true,
      serverVersion: String(infoRes.stdout || '').trim(),
      reason: '',
    };
  } catch (err) {
    return { available: false, reason: String(err?.message || 'Docker probe failed') };
  }
}

export function buildDockerContainerRunArgs({
  containerName,
  workspaceId,
  mountSrc,
  netMountSrc = '',
  allowNetwork = false,
  dockerImage,
  runtime = '',
} = {}) {
  const cleanRuntime = String(runtime || '').trim();
  const args = [
    'run',
    '-d',
    '--init',
    ...(cleanRuntime ? [`--runtime=${cleanRuntime}`] : []),
    '--name', containerName,
    '--label', 'aikb.sandbox=1',
    '--label', `aikb.workspace=${workspaceId}`,
    '--user', '10001:10001',
    '--read-only',
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=128m',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges:true',
    '--pids-limit=128',
    '--memory=512m',
    '--cpus=1',
    '--network=none',
    '-v', `${mountSrc}:/workspace:rw`,
  ];
  if (allowNetwork && netMountSrc) {
    args.push('-v', `${netMountSrc}:/run/aikb-net:rw`);
  }
  args.push('-w', '/workspace', dockerImage, 'sleep', 'infinity');
  return args;
}


/**
 * 1. DockerSandboxRuntime Adapter
 * Runs BOTH `runCode` and `vm_exec` inside a persistent per-workspace Docker container
 * (`AIKB_DOCKER_SANDBOX_IMAGE`) with `--network=none`, `--cap-drop=ALL`, `--read-only`,
 * and cgroup limits; automatically falls back to `bwrap` namespace isolation in `sandboxRuntime`
 * when Docker is not available.
 */
export function createDockerSandboxAdapter({
  sandboxRuntime,
  browserSessionRuntime = null,
  dockerImage = (typeof process !== 'undefined' && process.env?.AIKB_DOCKER_SANDBOX_IMAGE) || '',
  dockerRuntime = (typeof process !== 'undefined' && process.env?.AIKB_DOCKER_RUNTIME) || '',
  dockerBin = 'docker',
  workspaceHostBase = '',
  spawnImpl = null,
  dockerProbe = null,
} = {}) {
  const cleanDockerImage = String(dockerImage || '').trim();
  const hasExplicitSpawn = typeof spawnImpl === 'function';
  const spawnFn = hasExplicitSpawn ? spawnImpl : spawn;
  const probedDocker = cleanDockerImage
    ? (dockerProbe || (hasExplicitSpawn ? { available: true, reason: '' } : probeDockerAvailability({ dockerImage: cleanDockerImage, dockerBin })))
    : { available: false, reason: 'AIKB_DOCKER_SANDBOX_IMAGE not configured' };

  const activeContainers = new Map(); // workspaceId -> { containerName, networkPolicy }

  const spawnDockerCommand = (args, { timeoutMs = 8000 } = {}) =>
    new Promise(resolve => {
      const t0 = Date.now();
      let stdout = '';
      let stderr = '';
      let settled = false;
      const child = spawnFn(dockerBin, args, {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { child.kill('SIGKILL'); } catch {}
          resolve({
            ok: false,
            exitCode: -1,
            timedOut: true,
            stdout,
            stderr: `${stderr}\nDocker sandbox timed out after ${timeoutMs}ms`.trim(),
            durationMs: Date.now() - t0,
          });
        }
      }, timeoutMs);
      child.stdout?.on('data', d => {
        if (stdout.length < 24_000) stdout += d.toString('utf8').slice(0, 24_000 - stdout.length);
      });
      child.stderr?.on('data', d => {
        if (stderr.length < 12_000) stderr += d.toString('utf8').slice(0, 12_000 - stderr.length);
      });
      child.on('error', err => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          ok: false,
          exitCode: -1,
          timedOut: false,
          stdout,
          stderr: stderr || String(err?.message || 'Docker launch failed'),
          durationMs: Date.now() - t0,
        });
      });
      child.on('close', code => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          ok: code === 0,
          exitCode: typeof code === 'number' ? code : -1,
          timedOut: false,
          stdout,
          stderr,
          durationMs: Date.now() - t0,
        });
      });
    });

  const containerNameFor = workspaceId => `aikb-sbx-${normalizeWorkspaceId(workspaceId)}`;

  const stopContainer = async workspaceId => {
    const id = normalizeWorkspaceId(workspaceId);
    const name = containerNameFor(id);
    activeContainers.delete(id);
    if (!probedDocker.available) return { ok: true };
    return spawnDockerCommand(['rm', '-f', name], { timeoutMs: 5000 }).catch(() => ({ ok: false }));
  };

  const ensureContainer = async (workspaceId, { allowNetwork = false } = {}) => {
    const ensured = await sandboxRuntime.ensureWorkspace(workspaceId);
    const id = ensured.workspaceId;
    const desiredPolicy = allowNetwork || sandboxRuntime.getWorkspaceNetworkPolicy?.(id) === 'egress_proxy'
      ? 'egress_proxy'
      : 'offline';
    const name = containerNameFor(id);
    const prev = activeContainers.get(id);

    if (prev && prev.networkPolicy === desiredPolicy) {
      return { ensured, containerName: name, networkPolicy: desiredPolicy };
    }
    if (prev && prev.networkPolicy !== desiredPolicy) {
      await stopContainer(id);
    }

    const useEgress = desiredPolicy === 'egress_proxy';
    if (useEgress && typeof sandboxRuntime.ensureWorkspaceUnixEgressBridge === 'function') {
      await sandboxRuntime.ensureWorkspaceUnixEgressBridge(id, ensured.rootDir);
    }

    const mountSrc = workspaceHostBase
      ? `${workspaceHostBase}/${id}`
      : ensured.rootDir;
    const netMountSrc = useEgress
      ? (workspaceHostBase ? `${workspaceHostBase}/${id}/.aikb-net` : path.join(ensured.rootDir, '.aikb-net'))
      : '';

    const runArgs = buildDockerContainerRunArgs({
      containerName: name,
      workspaceId: id,
      mountSrc,
      netMountSrc,
      allowNetwork: useEgress,
      dockerImage: cleanDockerImage,
      runtime: dockerRuntime,
    });

    let runOut = await spawnDockerCommand(runArgs, { timeoutMs: 12_000 });
    if (!runOut.ok && /already in use|Conflict/i.test(runOut.stderr || '')) {
      await spawnDockerCommand(['rm', '-f', name], { timeoutMs: 5000 });
      runOut = await spawnDockerCommand(runArgs, { timeoutMs: 12_000 });
    }
    if (!runOut.ok) {
      throw new Error(runOut.stderr || `Failed to start sandbox container ${name}`);
    }

    activeContainers.set(id, { containerName: name, networkPolicy: desiredPolicy });
    return { ensured, containerName: name, networkPolicy: desiredPolicy };
  };

  const runViaDockerExec = async (workspaceId, language, args = {}) => {
    const cleanLang = normalizeSandboxLanguage(language) || 'python';
    const toolName = cleanLang === 'python' ? 'wasm_run_python' : 'wasm_run_js';
    const checked = validateSandboxArgs(toolName, { ...args, language: cleanLang });
    if (!checked.ok) {
      return sanitizeSandboxResult({ ok: false, error: checked.error, durationMs: 0 }, { toolName, language: cleanLang });
    }

    const allowNetwork = Boolean(args?.allowNetwork);
    const { ensured, containerName, networkPolicy } = await ensureContainer(workspaceId, { allowNetwork });

    for (const [fname, content] of Object.entries(checked.inputFiles || {})) {
      const safeName = sanitizeScratchFilename(fname);
      if (!safeName) continue;
      await sandboxRuntime.writeFile(ensured.workspaceId, safeName, content);
    }

    const beforeList = await sandboxRuntime.listFiles(ensured.workspaceId, '');
    const beforeFiles = new Map((beforeList.files || []).map(f => [f.path, f.mtimeMs]));

    const runnerFilename = `_aikb-sbx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${cleanLang === 'python' ? 'py' : 'cjs'}`;
    const hostRunnerPath = path.join(ensured.rootDir, '.tmp', runnerFilename);
    const containerRunnerPath = `/workspace/.tmp/${runnerFilename}`;
    const useEgress = networkPolicy === 'egress_proxy';
    const scriptText = buildRunnerScriptContent(cleanLang, checked.code, {
      useUdsEgressRelay: useEgress,
    });
    fs.mkdirSync(path.dirname(hostRunnerPath), { recursive: true });
    fs.writeFileSync(hostRunnerPath, scriptText, 'utf8');

    try {
      const bin = cleanLang === 'python' ? 'python3' : 'node';
      const innerArgs = cleanLang === 'python'
        ? ['-I', containerRunnerPath]
        : [containerRunnerPath];
      const execArgs = [
        'exec',
        '-e', 'HOME=/workspace',
        '-e', 'TMPDIR=/tmp',
        '-e', 'PYTHONNOUSERSITE=1',
        '-e', 'PYTHONDONTWRITEBYTECODE=1',
        '-e', 'NODE_NO_WARNINGS=1',
        '-w', '/workspace',
        containerName,
        bin,
        ...innerArgs,
      ];

      const out = await spawnDockerCommand(execArgs, { timeoutMs: checked.timeoutMs });

      let rawStdout = out.stdout || '';
      let returnValue = '';
      if (cleanLang === 'javascript') {
        const markerIdx = rawStdout.lastIndexOf('__AIKB_RET__:');
        if (markerIdx >= 0) {
          returnValue = rawStdout.slice(markerIdx + '__AIKB_RET__:'.length).trim();
          rawStdout = rawStdout.slice(0, markerIdx).trimEnd();
        }
      }
      const { cleanStdout, tableData } = extractTableMarkers(rawStdout);

      const afterList = await sandboxRuntime.listFiles(ensured.workspaceId, '');
      const workspaceFilesCreated = (afterList.files || [])
        .filter(f => !beforeFiles.has(f.path) || beforeFiles.get(f.path) !== f.mtimeMs)
        .map(f => normalizeWorkspaceRelPath(f.path))
        .filter(Boolean);

      const sanitized = sanitizeSandboxResult(
        {
          ok: out.ok,
          language: cleanLang,
          stdout: cleanStdout,
          stderr: out.stderr,
          returnValue,
          tableData,
          filesCreated: workspaceFilesCreated,
          durationMs: out.durationMs,
          ...(out.ok ? {} : { error: out.stderr || `Docker exited with ${out.exitCode}` }),
        },
        { toolName, language: cleanLang }
      );
      return {
        ...sanitized,
        filesCreated: workspaceFilesCreated,
        runtime: 'docker_sandbox',
        isolationTier: 'docker_persistent',
        networkPolicy,
        workspaceId: ensured.workspaceId,
      };
    } finally {
      try {
        if (fs.existsSync(hostRunnerPath)) fs.unlinkSync(hostRunnerPath);
      } catch {}
    }
  };

  const execVmInDocker = async (workspaceId, checked, { allowNetwork = false } = {}) => {
    for (const arg of checked.args) {
      if (isRestrictedBrowserProfileArg(arg)) {
        return { ok: false, error: `Browser profile path access blocked: "${arg.slice(0, 60)}"` };
      }
      if (arg.startsWith('-')) continue;
      if (arg.includes('/') && !arg.startsWith('http')) {
        const cleanArg = normalizeWorkspaceRelPath(arg, { allowEmpty: true });
        if (cleanArg === null) {
          return { ok: false, error: `Unsafe path argument rejected: "${arg.slice(0, 60)}"` };
        }
      }
    }

    const { ensured, containerName, networkPolicy } = await ensureContainer(workspaceId, { allowNetwork });
    const inContainerCwd = checked.cwd ? `/workspace/${checked.cwd}` : '/workspace';
    const execArgs = [
      'exec',
      '-e', 'HOME=/workspace',
      '-e', 'TMPDIR=/tmp',
      '-e', 'PYTHONNOUSERSITE=1',
      '-e', 'PYTHONDONTWRITEBYTECODE=1',
      '-w', inContainerCwd,
      containerName,
      checked.command,
      ...checked.args,
    ];

    const out = await spawnDockerCommand(execArgs, { timeoutMs: checked.timeoutMs });
    return {
      ok: out.ok,
      workspaceId: ensured.workspaceId,
      isolationTier: 'docker_persistent',
      networkPolicy,
      command: checked.command,
      args: checked.args,
      exitCode: out.exitCode,
      stdout: out.stdout.slice(0, 16_000),
      stderr: out.stderr.slice(0, 6_000),
      durationMs: out.durationMs,
      timedOut: out.timedOut,
      ...(out.ok ? {} : { error: out.stderr || `Command exited with code ${out.exitCode}` }),
    };
  };

  const getIsolationStatus = () => {
    const sbxCaps = sandboxRuntime?.getIsolationCapabilities?.() || {};
    const dockerReady = Boolean(cleanDockerImage && probedDocker.available);
    const cleanRuntime = String(dockerRuntime || '').trim().toLowerCase();
    const dockerTier = cleanRuntime === 'runsc' ? 'microvm_gvisor' : 'docker_persistent';
    const isolationTier = dockerReady
      ? dockerTier
      : sbxCaps.bwrapAvailable
        ? 'linux_bwrap'
        : (sbxCaps.isolationTier || 'isolation_blocked');
    return {
      isolationTier,
      dockerAvailable: dockerReady,
      dockerImage: cleanDockerImage,
      dockerRuntime: cleanRuntime,
      dockerReason: probedDocker.reason || '',
      bwrapAvailable: Boolean(sbxCaps.bwrapAvailable),
      bwrapReason: sbxCaps.bwrapReason || '',
      requireIsolation: Boolean(sbxCaps.requireIsolation),
      allowUnisolatedDev: Boolean(sbxCaps.allowUnisolatedDev),
      isProduction: Boolean(sbxCaps.isProduction),
      defaultNetworkPolicy: 'offline',
      snapshotFormat: 'tar.gz',
      activeContainerCount: activeContainers.size,
    };
  };

  return {
    type: 'docker_local',
    isAvailable: () => Boolean(sandboxRuntime),
    getIsolationStatus,
    stopContainer,
    setWorkspaceNetworkPolicy: (workspaceId, policy) => {
      const id = normalizeWorkspaceId(workspaceId);
      const norm = normalizeNetworkPolicy(policy);
      const res = sandboxRuntime.setWorkspaceNetworkPolicy?.(id, norm) || { ok: true, workspaceId: id, networkPolicy: norm };
      const existing = activeContainers.get(id);
      if (existing && existing.networkPolicy !== norm) {
        void stopContainer(id);
      }
      return res;
    },
    runCode: async (workspaceId, language, args = {}) => {
      if (cleanDockerImage && probedDocker.available) {
        try {
          return await runViaDockerExec(workspaceId, language, args);
        } catch (err) {
          if (sandboxRuntime?.getIsolationCapabilities?.().requireIsolation) {
            return sanitizeSandboxResult(
              { ok: false, error: String(err?.message || 'Docker sandbox execution failed'), durationMs: 0 },
              { language: normalizeSandboxLanguage(language) || 'python' }
            );
          }
        }
      }
      return sandboxRuntime.runCode(workspaceId, language, args);
    },
    executeVmTool: async (toolName, args = {}, opts = {}) => {
      const name = String(toolName || '').trim();
      const workspaceId = opts?.workspaceId || 'default';
      if (name === 'vm_exec' && cleanDockerImage && probedDocker.available) {
        const checked = validateVmToolArgs('vm_exec', {
          ...(args && typeof args === 'object' ? args : {}),
          command: args?.command || args?.cmd || '',
        });
        if (!checked.ok) return { ok: false, error: checked.error };
        try {
          return await execVmInDocker(workspaceId, checked, { allowNetwork: Boolean(args?.allowNetwork) });
        } catch (err) {
          if (sandboxRuntime?.getIsolationCapabilities?.().requireIsolation) {
            return { ok: false, workspaceId, error: String(err?.message || 'Docker vm_exec failed') };
          }
        }
      }
      return sandboxRuntime.executeVmTool(toolName, args, opts);
    },
    hibernate: async (workspaceId, opts = {}) => {
      await stopContainer(workspaceId);
      return sandboxRuntime.hibernate(workspaceId, opts);
    },
    snapshot: (workspaceId, opts = {}) => sandboxRuntime.snapshot(workspaceId, opts),
    hydrate: (workspaceId, opts = {}) => sandboxRuntime.hydrate(workspaceId, opts),
    browserSessionRuntime,
  };
}

