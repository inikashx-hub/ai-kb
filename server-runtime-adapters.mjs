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

export const RUNTIME_ADAPTER_TYPES = ['microvm_worker', 'docker_local', 'cloudflare_container', 'companion_node'];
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
 * Resolve which Sandbox & Browser runtime backend should serve a tool call.
 */
export function selectSandboxRuntimeAdapter({
  preferred = '',
  companionNodeStatus = null,
  hasCompanionConnection = false,
  hasMicroVmWorker = false,
  hasCloudflareSandbox = false,
  hasDockerOrLocalServer = true,
  isAutonomous = false,
} = {}) {
  const pref = String(preferred || '').trim().toLowerCase();
  const leaseValid = Boolean(
    hasCompanionConnection &&
    companionNodeStatus?.node &&
    evaluateLocalNodeLease(companionNodeStatus.node).valid
  );

  if (pref === 'companion_node' && leaseValid) {
    return { adapter: 'companion_node', reason: 'explicit_companion_node' };
  }
  if (pref === 'microvm_worker' && hasMicroVmWorker) {
    return { adapter: 'microvm_worker', reason: 'explicit_microvm_worker' };
  }
  if (pref === 'cloudflare_container' && hasCloudflareSandbox) {
    return { adapter: 'cloudflare_container', reason: 'explicit_cloudflare_container' };
  }
  if (pref === 'docker_local' && hasDockerOrLocalServer) {
    return { adapter: 'docker_local', reason: 'explicit_docker_local' };
  }

  // Prefer dedicated MicroVM worker or cloud container runtimes first; Companion Node is strictly optional.
  if (hasMicroVmWorker) {
    return { adapter: 'microvm_worker', reason: 'microvm_worker_api' };
  }
  if (hasCloudflareSandbox) {
    return { adapter: 'cloudflare_container', reason: 'cloudflare_container_binding' };
  }
  if (hasDockerOrLocalServer) {
    return { adapter: 'docker_local', reason: 'express_local_or_docker' };
  }
  // Only fall back to the optional Companion Node tunnel when no container runtime exists.
  if (leaseValid) {
    return {
      adapter: 'companion_node',
      reason: isAutonomous ? 'free_tier_autonomous_companion_tunnel' : 'active_companion_node_lease',
    };
  }
  return { adapter: 'none', reason: 'no_runtime_backend_available' };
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

/**
 * 2. CloudflareContainerRuntime Adapter
 * Wraps Paid Workers `@cloudflare/sandbox` (`env.SANDBOX` Durable/Container binding) or `env.SANDBOX_URL`.
 */
export function createCloudflareContainerAdapter({
  sandboxBinding = null,
  sandboxUrl = '',
  sandboxSecret = '',
  fetchImpl = globalThis.fetch,
} = {}) {
  const isAvailable = () => Boolean((sandboxBinding && typeof sandboxBinding.fetch === 'function') || sandboxUrl);

  const dispatch = async (endpointPath, payload) => {
    const cleanUrl = String(sandboxUrl || 'https://sandbox.internal').replace(/\/+$/, '') + endpointPath;
    const headers = {
      'Content-Type': 'application/json',
      ...(sandboxSecret ? { Authorization: `Bearer ${sandboxSecret}` } : {}),
    };
    const resp = sandboxBinding && typeof sandboxBinding.fetch === 'function'
      ? await sandboxBinding.fetch(cleanUrl, { method: 'POST', headers, body: JSON.stringify(payload) })
      : await fetchImpl(cleanUrl, { method: 'POST', headers, body: JSON.stringify(payload) });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw new Error(`Cloudflare Container Sandbox HTTP ${resp.status}: ${txt.slice(0, 200)}`);
    }
    return resp.json();
  };

  return {
    type: 'cloudflare_container',
    isAvailable,
    runCode: async (workspaceId, language, args = {}) => {
      const cleanLang = normalizeSandboxLanguage(language) || 'python';
      const data = await dispatch('/run', { workspaceId, language: cleanLang, ...args });
      return {
        ...sanitizeSandboxResult(data, { language: cleanLang }),
        runtime: 'cloudflare_container',
        workspaceId,
      };
    },
    executeVmTool: async (toolName, args = {}, { workspaceId = 'default', ...extra } = {}) => {
      const checked = validateVmToolArgs(toolName, args);
      if (!checked.ok) return { ok: false, error: checked.error };
      return dispatch('/vm-tool', { workspaceId, toolName, args, ...extra });
    },
  };
}

/**
 * 3. CompanionNodeRuntime Adapter
 * Routes SandboxRuntime (`runCode`, `executeVmTool`) and BrowserSessionRuntime
 * calls over an active WebSocket tunnel authenticated via an active `local_nodes` lease.
 */
export function createCompanionNodeManager({
  getLocalNodeStatus = null,
  recordHeartbeat = null,
  defaultRpcTimeoutMs = 20_000,
} = {}) {
  const activeSockets = new Map(); // nodeId -> { ws, nodeId, nodeName, capabilities, connectedAt, lastPingAt }
  const pendingRpc = new Map(); // rpcId -> { resolve, reject, timer, nodeId }

  const validateActiveLease = (nodeId = '') => {
    if (typeof getLocalNodeStatus !== 'function') {
      return { valid: true, nodeId: nodeId || 'companion-local', reason: '' };
    }
    const status = getLocalNodeStatus();
    if (!status?.node) {
      return { valid: false, reason: 'No companion node paired.' };
    }
    if (nodeId && status.node.nodeId !== nodeId) {
      return { valid: false, reason: 'Connected nodeId does not match active paired lease.' };
    }
    const evalRes = evaluateLocalNodeLease(status.node);
    if (!evalRes.valid) {
      return { valid: false, reason: evalRes.reason || `Lease state: ${evalRes.status}` };
    }
    return { valid: true, nodeId: status.node.nodeId, node: status.node };
  };

  const registerConnection = (ws, hello = {}) => {
    const requestedId = String(hello.nodeId || '').trim();
    const lease = validateActiveLease(requestedId);
    if (!lease.valid) {
      return { ok: false, error: lease.reason };
    }
    const nodeId = lease.nodeId;
    const prev = activeSockets.get(nodeId);
    if (prev && prev.ws !== ws) {
      try { prev.ws.close?.(4001, 'Replaced by newer companion connection'); } catch {}
    }
    const entry = {
      ws,
      nodeId,
      nodeName: String(hello.nodeName || lease.node?.nodeName || 'Companion Node').slice(0, 64),
      platform: String(hello.platform || lease.node?.platform || 'node').slice(0, 32),
      capabilities: Array.isArray(hello.capabilities) ? hello.capabilities.slice(0, 16) : ['python', 'bash', 'browser'],
      connectedAt: new Date().toISOString(),
      lastHeartbeatAt: new Date().toISOString(),
    };
    activeSockets.set(nodeId, entry);
    if (typeof recordHeartbeat === 'function') {
      try { recordHeartbeat(nodeId); } catch {}
    }
    return { ok: true, nodeId, entry };
  };

  const unregisterSocket = ws => {
    for (const [nodeId, entry] of activeSockets.entries()) {
      if (entry.ws === ws) {
        activeSockets.delete(nodeId);
        for (const [rpcId, req] of pendingRpc.entries()) {
          if (req.nodeId === nodeId) {
            clearTimeout(req.timer);
            pendingRpc.delete(rpcId);
            req.reject(new Error('Companion node WebSocket disconnected during RPC.'));
          }
        }
      }
    }
  };

  const handleIncomingMessage = (ws, msg) => {
    if (!msg || typeof msg !== 'object') return false;
    if (msg.type === 'node_hello') {
      const reg = registerConnection(ws, msg);
      try {
        ws.send(JSON.stringify({
          type: 'node_hello_ack',
          ok: reg.ok,
          ...(reg.ok ? { nodeId: reg.nodeId } : { error: reg.error }),
        }));
      } catch {}
      return true;
    }
    if (msg.type === 'node_heartbeat') {
      const entry = Array.from(activeSockets.values()).find(e => e.ws === ws);
      if (entry) {
        entry.lastHeartbeatAt = new Date().toISOString();
        if (typeof recordHeartbeat === 'function') {
          try { recordHeartbeat(entry.nodeId); } catch {}
        }
      }
      try {
        ws.send(JSON.stringify({ type: 'node_heartbeat_ack', ts: Date.now() }));
      } catch {}
      return true;
    }
    if (msg.type === 'node_rpc_response' && msg.rpcId) {
      const p = pendingRpc.get(String(msg.rpcId));
      if (!p) return true;
      pendingRpc.delete(String(msg.rpcId));
      clearTimeout(p.timer);
      if (msg.ok === false || msg.error) {
        p.reject(new Error(String(msg.error || 'Companion node RPC failed')));
      } else {
        p.resolve(msg.result);
      }
      return true;
    }
    return false;
  };

  const pickConnectedEntry = () => {
    for (const [nodeId, entry] of activeSockets.entries()) {
      const lease = validateActiveLease(nodeId);
      if (!lease.valid) {
        try { entry.ws.close?.(4003, lease.reason || 'Lease invalid'); } catch {}
        activeSockets.delete(nodeId);
        continue;
      }
      return entry;
    }
    return null;
  };

  const invokeRpc = (method, params = {}, { timeoutMs = defaultRpcTimeoutMs } = {}) => {
    const entry = pickConnectedEntry();
    if (!entry) {
      return Promise.reject(new Error('No active authenticated Companion Node WebSocket tunnel connected.'));
    }
    if (method === 'vm_exec' && params?.command) {
      const fullCmd = [params.command, ...(Array.isArray(params.args) ? params.args : [])].join(' ');
      const cmdCheck = validateLocalNodeCommand(fullCmd);
      if (!cmdCheck.safe && !cmdCheck.allowed) {
        return Promise.reject(new Error(cmdCheck.reason || 'Command rejected by local_nodes policy.'));
      }
    }

    const rpcId = `rpc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingRpc.delete(rpcId);
        reject(new Error(`Companion node RPC timed out (${method}).`));
      }, Math.max(1000, Number(timeoutMs) || defaultRpcTimeoutMs));
      pendingRpc.set(rpcId, { resolve, reject, timer, nodeId: entry.nodeId });
      try {
        entry.ws.send(JSON.stringify({
          type: 'node_rpc_request',
          rpcId,
          method,
          params,
        }));
      } catch (err) {
        clearTimeout(timer);
        pendingRpc.delete(rpcId);
        reject(err);
      }
    });
  };

  return {
    type: 'companion_node',
    isAvailable: () => Boolean(pickConnectedEntry()),
    listConnectedNodes: () =>
      Array.from(activeSockets.values()).map(e => ({
        nodeId: e.nodeId,
        nodeName: e.nodeName,
        platform: e.platform,
        capabilities: e.capabilities,
        connectedAt: e.connectedAt,
        lastHeartbeatAt: e.lastHeartbeatAt,
      })),
    registerConnection,
    unregisterSocket,
    handleIncomingMessage,
    invokeRpc,
    runCode: async (workspaceId, language, args = {}) => {
      const cleanLang = normalizeSandboxLanguage(language) || 'python';
      const raw = await invokeRpc('sandbox_run', { workspaceId, language: cleanLang, args }, {
        timeoutMs: Math.max(5000, (Number(args?.timeoutMs) || 8000) + 4000),
      });
      return {
        ...sanitizeSandboxResult(raw || {}, { language: cleanLang }),
        runtime: 'companion_node',
        workspaceId,
      };
    },
    executeVmTool: async (toolName, args = {}, { workspaceId = 'default' } = {}) => {
      const checked = validateVmToolArgs(toolName, args);
      if (!checked.ok) return { ok: false, error: checked.error };
      return invokeRpc('vm_tool', { workspaceId, toolName, args });
    },
    runBrowserExtract: params => invokeRpc('browser_extract', params),
    runBrowserStep: params => invokeRpc('browser_step', params),
    runBrowserTakeoverAction: params => invokeRpc('browser_takeover', params),
    runCredentialInjection: params => invokeRpc('browser_credential_inject', params),
  };
}
