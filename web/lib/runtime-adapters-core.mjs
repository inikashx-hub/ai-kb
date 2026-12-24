/**
 * Pure shared Sandbox & Browser runtime adapter helpers.
 * Zero node:* imports — shared across Express server, Cloudflare Workers, and tests.
 */

import {
  evaluateLocalNodeLease,
  validateLocalNodeCommand,
} from './duet-core.mjs';

export const RUNTIME_ADAPTER_TYPES = {
  DOCKER_LOCAL: 'docker_local',
  MICROVM_WORKER: 'microvm_worker',
  CLOUDFLARE_CONTAINER: 'cloudflare_container',
  COMPANION_NODE: 'companion_node',
  BUILTIN_WASM: 'builtin_wasm',
};

function hasValidCompanionLease(companionNodeStatus = null, nowMs = Date.now()) {
  const node = companionNodeStatus?.node || companionNodeStatus || null;
  if (!node || typeof node !== 'object') return false;
  if (String(node.status || '').toLowerCase() === 'revoked') return false;
  try {
    const evalRes = evaluateLocalNodeLease(node, nowMs);
    return Boolean(evalRes?.ok ?? evalRes?.active ?? evalRes?.valid ?? false);
  } catch {
    return false;
  }
}

export function selectSandboxRuntimeAdapter({
  preferred = '',
  companionNodeStatus = null,
  hasCompanionConnection = false,
  hasMicroVmWorker = false,
  hasCloudflareSandbox = false,
  hasDockerOrLocalServer = false,
  isAutonomous = false,
  nowMs = Date.now(),
} = {}) {
  const pref = String(preferred || '').trim().toLowerCase();
  const companionReady = Boolean(hasCompanionConnection) && hasValidCompanionLease(companionNodeStatus, nowMs);

  if (pref === RUNTIME_ADAPTER_TYPES.COMPANION_NODE && companionReady) {
    return { adapter: RUNTIME_ADAPTER_TYPES.COMPANION_NODE, reason: 'explicit_companion_preference' };
  }
  if (pref === RUNTIME_ADAPTER_TYPES.MICROVM_WORKER && hasMicroVmWorker) {
    return { adapter: RUNTIME_ADAPTER_TYPES.MICROVM_WORKER, reason: 'explicit_microvm_preference' };
  }
  if (pref === RUNTIME_ADAPTER_TYPES.CLOUDFLARE_CONTAINER && hasCloudflareSandbox) {
    return { adapter: RUNTIME_ADAPTER_TYPES.CLOUDFLARE_CONTAINER, reason: 'explicit_container_preference' };
  }
  if (pref === RUNTIME_ADAPTER_TYPES.DOCKER_LOCAL && hasDockerOrLocalServer) {
    return { adapter: RUNTIME_ADAPTER_TYPES.DOCKER_LOCAL, reason: 'explicit_docker_preference' };
  }

  if (hasMicroVmWorker) {
    return { adapter: RUNTIME_ADAPTER_TYPES.MICROVM_WORKER, reason: 'microvm_worker_available' };
  }
  if (hasCloudflareSandbox) {
    return { adapter: RUNTIME_ADAPTER_TYPES.CLOUDFLARE_CONTAINER, reason: 'cloudflare_container_available' };
  }
  if (hasDockerOrLocalServer) {
    return { adapter: RUNTIME_ADAPTER_TYPES.DOCKER_LOCAL, reason: 'docker_local_available' };
  }
  if (companionReady) {
    return {
      adapter: RUNTIME_ADAPTER_TYPES.COMPANION_NODE,
      reason: isAutonomous ? 'free_tier_autonomous_companion_tunnel' : 'companion_node_tunnel',
    };
  }
  return { adapter: RUNTIME_ADAPTER_TYPES.BUILTIN_WASM, reason: 'fallback_builtin_wasm' };
}

export function createCloudflareContainerAdapter({
  sandboxBinding = null,
  sandboxUrl = '',
  sandboxSecret = '',
  fetchImpl = null,
} = {}) {
  const cleanUrl = String(sandboxUrl || '').trim().replace(/\/+$/, '');
  const cleanSecret = String(sandboxSecret || '').trim();
  const isAvailable = () => Boolean(sandboxBinding || cleanUrl);

  const callContainer = async (pathSuffix, payload = {}) => {
    const headers = { 'Content-Type': 'application/json' };
    if (cleanSecret) headers.Authorization = `Bearer ${cleanSecret}`;
    const body = JSON.stringify(payload);
    let resp;
    if (sandboxBinding && typeof sandboxBinding.fetch === 'function') {
      resp = await sandboxBinding.fetch(`https://sandbox.internal${pathSuffix}`, {
        method: 'POST',
        headers,
        body,
      });
    } else if (cleanUrl) {
      const f = fetchImpl || globalThis.fetch;
      resp = await f(`${cleanUrl}${pathSuffix}`, {
        method: 'POST',
        headers,
        body,
      });
    } else {
      throw new Error('Cloudflare sandbox binding or URL is not configured.');
    }
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(String(data?.error || `Sandbox request failed (${resp.status})`));
    }
    return {
      ...data,
      runtime: RUNTIME_ADAPTER_TYPES.CLOUDFLARE_CONTAINER,
    };
  };

  return {
    type: RUNTIME_ADAPTER_TYPES.CLOUDFLARE_CONTAINER,
    isAvailable,
    async runCode(workspaceId = 'default', language = 'python', args = {}) {
      return callContainer('/run', { workspaceId, language, ...args });
    },
    async executeVmTool(toolName = '', args = {}, ctx = {}) {
      return callContainer('/vm', {
        toolName,
        args,
        workspaceId: ctx?.workspaceId || 'default',
      });
    },
    async hibernate(workspaceId = 'default') {
      return callContainer('/hibernate', { workspaceId });
    },
  };
}

export function createCompanionNodeManager({
  getLocalNodeStatus = () => ({ node: null }),
  recordHeartbeat = () => {},
  defaultRpcTimeoutMs = 20_000,
} = {}) {
  let activeSocket = null;
  let activeNodeId = '';
  let rpcSeq = 0;
  const pendingRpcs = new Map();

  const rejectAllPending = (reason = 'Companion node disconnected.') => {
    for (const [id, entry] of pendingRpcs.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      pendingRpcs.delete(id);
    }
  };

  const disconnect = (reason = 'Companion node disconnected.') => {
    if (activeSocket) {
      try { activeSocket.close?.(); } catch {}
    }
    activeSocket = null;
    activeNodeId = '';
    rejectAllPending(reason);
  };

  const isAvailable = () => {
    if (!activeSocket) return false;
    const status = getLocalNodeStatus();
    if (!hasValidCompanionLease(status)) {
      disconnect('Companion node lease expired or revoked.');
      return false;
    }
    return true;
  };

  const safeSend = (ws, payload) => {
    if (!ws || typeof ws.send !== 'function') return;
    ws.send(JSON.stringify(payload));
  };

  const handleIncomingMessage = (ws, msg) => {
    if (!msg || typeof msg !== 'object') return false;
    if (msg.type === 'node_hello') {
      const status = getLocalNodeStatus();
      const node = status?.node || null;
      const requestedId = String(msg.nodeId || '').trim();
      if (!node || !hasValidCompanionLease(status) || !requestedId || requestedId !== String(node.nodeId || '')) {
        safeSend(ws, { type: 'node_hello_ack', ok: false, error: 'Invalid or revoked companion node lease.' });
        return true;
      }
      activeSocket = ws;
      activeNodeId = requestedId;
      try { recordHeartbeat(requestedId); } catch {}
      safeSend(ws, { type: 'node_hello_ack', ok: true, nodeId: requestedId });
      return true;
    }
    if (msg.type === 'node_heartbeat') {
      if (ws === activeSocket && activeNodeId) {
        try { recordHeartbeat(activeNodeId); } catch {}
      }
      return true;
    }
    if (msg.type === 'node_rpc_response') {
      const rpcId = String(msg.rpcId || '').trim();
      const entry = pendingRpcs.get(rpcId);
      if (!entry) return true;
      pendingRpcs.delete(rpcId);
      clearTimeout(entry.timer);
      if (msg.ok === false) {
        entry.reject(new Error(String(msg.error || 'Companion node RPC failed.')));
      } else {
        entry.resolve(msg.result);
      }
      return true;
    }
    return false;
  };

  const unregisterSocket = (ws) => {
    if (ws && ws === activeSocket) {
      activeSocket = null;
      activeNodeId = '';
      rejectAllPending('Companion node socket closed.');
    }
  };

  const invokeRpc = async (method, params = {}, timeoutMs = defaultRpcTimeoutMs) => {
    if (!isAvailable()) {
      throw new Error('No active companion node tunnel connected.');
    }
    if (method === 'vm_exec' || (method === 'vm_tool' && params?.toolName === 'vm_exec')) {
      const cmdArgs = method === 'vm_exec' ? params : (params?.args || {});
      const cmd = String(cmdArgs?.command || '').trim();
      const argv = Array.isArray(cmdArgs?.args) ? cmdArgs.args : [];
      const check = validateLocalNodeCommand(cmd, argv);
      if (!check?.ok) {
        throw new Error(String(check?.error || `Command "${cmd}" is not allowed on companion node.`));
      }
    }
    rpcSeq += 1;
    const rpcId = `rpc_${Date.now()}_${rpcSeq}`;
    const waitMs = Math.max(1_000, Number(timeoutMs) || defaultRpcTimeoutMs);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingRpcs.delete(rpcId);
        reject(new Error(`Companion node RPC timed out after ${waitMs}ms.`));
      }, waitMs);
      timer.unref?.();
      pendingRpcs.set(rpcId, { resolve, reject, timer });
      try {
        safeSend(activeSocket, {
          type: 'node_rpc_request',
          rpcId,
          method,
          params,
        });
      } catch (err) {
        pendingRpcs.delete(rpcId);
        clearTimeout(timer);
        reject(err);
      }
    });
  };

  return {
    type: RUNTIME_ADAPTER_TYPES.COMPANION_NODE,
    isAvailable,
    disconnect,
    handleIncomingMessage,
    unregisterSocket,
    invokeRpc,
    async runCode(workspaceId = 'default', language = 'python', args = {}) {
      const res = await invokeRpc('sandbox_run', { workspaceId, language, ...args });
      return { ...(res || {}), runtime: RUNTIME_ADAPTER_TYPES.COMPANION_NODE };
    },
    async executeVmTool(toolName = '', args = {}, ctx = {}) {
      const res = await invokeRpc('vm_tool', { toolName, args, workspaceId: ctx?.workspaceId || 'default' });
      return { ...(res || {}), runtime: RUNTIME_ADAPTER_TYPES.COMPANION_NODE };
    },
    async runBrowserExtract(payload = {}) {
      return invokeRpc('browser_extract', payload);
    },
    async runBrowserStep(payload = {}) {
      return invokeRpc('browser_step', payload);
    },
    async runCredentialInjection(payload = {}) {
      return invokeRpc('credential_inject', payload);
    },
  };
}
