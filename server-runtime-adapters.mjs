/**
 * Unified SandboxRuntime & BrowserSessionRuntime Adapters (3 Backends):
 * 1. DockerSandboxRuntime (local/VPS Express with persistent bind-mounted volumes or Docker CLI)
 * 2. CloudflareContainerRuntime (@cloudflare/sandbox / env.SANDBOX bindings on Paid Workers)
 * 3. CompanionNodeRuntime (outbound WebSocket tunnel authenticated via `local_nodes` lease)
 */

import {
  evaluateLocalNodeLease,
  validateLocalNodeCommand,
} from './web/lib/duet-core.mjs';
import {
  normalizeSandboxLanguage,
  sanitizeSandboxResult,
  validateVmToolArgs,
} from './web/lib/sandbox-core.mjs';

export const RUNTIME_ADAPTER_TYPES = ['docker_local', 'cloudflare_container', 'companion_node'];

/**
 * Resolve which Sandbox & Browser runtime backend should serve a tool call.
 */
export function selectSandboxRuntimeAdapter({
  preferred = '',
  companionNodeStatus = null,
  hasCompanionConnection = false,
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
  if (pref === 'cloudflare_container' && hasCloudflareSandbox) {
    return { adapter: 'cloudflare_container', reason: 'explicit_cloudflare_container' };
  }
  if (pref === 'docker_local' && hasDockerOrLocalServer) {
    return { adapter: 'docker_local', reason: 'explicit_docker_local' };
  }

  // Prefer built-in container or cloud container runtimes first; Companion Node is strictly optional.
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
 * Uses persistent host/Docker volumes (`server-sandbox.mjs`) and optionally isolates
 * `runCode` inside a configured Docker container (`AIKB_DOCKER_SANDBOX_IMAGE`).
 */
export function createDockerSandboxAdapter({
  sandboxRuntime,
  browserSessionRuntime = null,
  dockerImage = (typeof process !== 'undefined' && process.env?.AIKB_DOCKER_SANDBOX_IMAGE) || '',
  workspaceHostBase = '',
  spawnImpl = null,
} = {}) {
  const runViaDockerCli = async (workspaceId, language, args = {}) => {
    if (typeof spawnImpl !== 'function') {
      return sandboxRuntime.runCode(workspaceId, language, args);
    }
    const cleanLang = normalizeSandboxLanguage(language) || 'python';
    const ensured = await sandboxRuntime.ensureWorkspace(workspaceId);
    const timeoutMs = Math.max(1000, Math.min(15000, Number(args.timeoutMs) || 8000));
    const bin = cleanLang === 'python' ? 'python3' : 'node';
    const flag = cleanLang === 'python' ? '-c' : '-e';
    const mountSrc = workspaceHostBase
      ? `${workspaceHostBase}/${ensured.workspaceId}`
      : ensured.rootDir;

    return new Promise(resolve => {
      const t0 = Date.now();
      let stdout = '';
      let stderr = '';
      let settled = false;
      const child = spawnImpl(
        'docker',
        [
          'run',
          '--rm',
          '--network=none',
          '--memory=512m',
          '--cpus=1',
          '-v',
          `${mountSrc}:/workspace:rw`,
          '-w',
          '/workspace',
          dockerImage,
          bin,
          flag,
          String(args.code || ''),
        ],
        { shell: false, stdio: ['ignore', 'pipe', 'pipe'] }
      );
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { child.kill('SIGKILL'); } catch {}
          resolve(
            sanitizeSandboxResult(
              { ok: false, error: `Docker sandbox timed out after ${timeoutMs}ms`, stdout, stderr, durationMs: Date.now() - t0 },
              { language: cleanLang }
            )
          );
        }
      }, timeoutMs);
      child.stdout?.on('data', d => { stdout += d.toString('utf8').slice(0, 16000 - stdout.length); });
      child.stderr?.on('data', d => { stderr += d.toString('utf8').slice(0, 6000 - stderr.length); });
      child.on('error', err => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(sanitizeSandboxResult({ ok: false, error: err.message, stdout, stderr, durationMs: Date.now() - t0 }, { language: cleanLang }));
      });
      child.on('close', code => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(sanitizeSandboxResult({
          ok: code === 0,
          stdout,
          stderr,
          durationMs: Date.now() - t0,
          ...(code === 0 ? {} : { error: stderr || `Docker exited with ${code}` }),
        }, { language: cleanLang }));
      });
    });
  };

  return {
    type: 'docker_local',
    isAvailable: () => Boolean(sandboxRuntime),
    runCode: async (workspaceId, language, args) => {
      if (dockerImage) {
        const res = await runViaDockerCli(workspaceId, language, args);
        return { ...res, runtime: 'docker_sandbox' };
      }
      return sandboxRuntime.runCode(workspaceId, language, args);
    },
    executeVmTool: (toolName, args, opts) => sandboxRuntime.executeVmTool(toolName, args, opts),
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
    executeVmTool: async (toolName, args = {}, { workspaceId = 'default' } = {}) => {
      const checked = validateVmToolArgs(toolName, args);
      if (!checked.ok) return { ok: false, error: checked.error };
      return dispatch('/vm-tool', { workspaceId, toolName, args });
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
