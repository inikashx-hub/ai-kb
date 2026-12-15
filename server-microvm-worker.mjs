import WebSocket from 'ws';
import { normalizeWorkspaceId } from './server-sandbox.mjs';

export function createMicroVmWorkerAdapter({
  workerUrl = '',
  workerSecret = '',
  sandboxRuntimeFallback = null,
  fetchImpl = globalThis.fetch,
} = {}) {
  const cleanUrl = String(workerUrl || '').trim().replace(/\/+$/, '');
  const cleanSecret = String(workerSecret || '').trim();
  let lastHealth = null;
  let lastProbeError = '';
  let healthy = Boolean(cleanUrl);

  const isAvailable = () => Boolean(cleanUrl && healthy);

  const authHeaders = () => ({
    'Content-Type': 'application/json',
    ...(cleanSecret ? { Authorization: `Bearer ${cleanSecret}` } : {}),
  });

  const postWorkerJson = async (pathname, payload = {}, timeoutMs = 45_000) => {
    if (!cleanUrl) {
      throw new Error('SANDBOX_WORKER_URL is not configured.');
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error(`MicroVM worker request timed out after ${timeoutMs}ms`)), timeoutMs);
    try {
      const res = await fetchImpl(`${cleanUrl}${pathname}`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(payload || {}),
        signal: ctrl.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, status: res.status, ...data, error: data?.error || `MicroVM worker error (${res.status})` };
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  };

  const probeHealth = async () => {
    if (!cleanUrl) {
      healthy = false;
      return { ok: false, microVmWorkerAvailable: false, reason: 'SANDBOX_WORKER_URL unset' };
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetchImpl(`${cleanUrl}/healthz`, {
        method: 'GET',
        headers: authHeaders(),
        signal: ctrl.signal,
      });
      const json = await res.json().catch(() => ({}));
      healthy = Boolean(res.ok && json?.ok !== false);
      lastHealth = json;
      lastProbeError = healthy ? '' : String(json?.error || `HTTP ${res.status}`);
      return { ok: healthy, ...json };
    } catch (err) {
      healthy = false;
      lastProbeError = String(err?.message || 'probe failed');
      return { ok: false, error: lastProbeError };
    } finally {
      clearTimeout(timer);
    }
  };

  const getIsolationStatus = () => {
    const avail = isAvailable();
    return {
      adapter: 'microvm_worker',
      microVmWorkerAvailable: avail,
      microVmDriver: avail ? String(lastHealth?.driver || 'microvm_worker') : 'none',
      isolationTier: avail ? String(lastHealth?.isolationTier || 'microvm_gvisor') : 'none',
      defaultNetworkPolicy: 'offline',
      snapshotFormat: 'tar.gz',
      workerUrl: cleanUrl || '',
      ...(lastProbeError ? { probeError: lastProbeError } : {}),
    };
  };

  const hydrateArchiveIfNeeded = async (workspaceId, out) => {
    if (out?.archiveB64 && sandboxRuntimeFallback?.restoreFromArchiveBuffer) {
      try {
        await sandboxRuntimeFallback.restoreFromArchiveBuffer(
          workspaceId,
          Buffer.from(String(out.archiveB64), 'base64')
        );
      } catch {}
    }
  };

  const buildArchiveIfAvailable = async workspaceId => {
    if (!sandboxRuntimeFallback) return '';
    try {
      await sandboxRuntimeFallback.snapshot(workspaceId);
      const bytes = sandboxRuntimeFallback.getSnapshotArchiveBytes(workspaceId);
      return bytes ? bytes.toString('base64') : '';
    } catch {
      return '';
    }
  };

  const runCode = async (workspaceId = 'default', language = 'python', payload = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    const workspaceSnapshotB64 = await buildArchiveIfAvailable(cleanWs);
    const out = await postWorkerJson('/run', {
      workspaceId: cleanWs,
      language,
      ...payload,
      ...(workspaceSnapshotB64 ? { workspaceSnapshotB64 } : {}),
      includeArchiveB64: true,
    });
    await hydrateArchiveIfNeeded(cleanWs, out);
    return { ...out, runtime: 'microvm_worker' };
  };

  const executeVmTool = async (toolName, args = {}, { workspaceId = 'default' } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    const workspaceSnapshotB64 = await buildArchiveIfAvailable(cleanWs);
    const out = await postWorkerJson('/vm-tool', {
      workspaceId: cleanWs,
      toolName,
      args,
      ...(workspaceSnapshotB64 ? { workspaceSnapshotB64 } : {}),
      includeArchiveB64: true,
    });
    await hydrateArchiveIfNeeded(cleanWs, out);
    return { ...out, runtime: 'microvm_worker' };
  };

  const hibernate = async (workspaceId = 'default') => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    const out = await postWorkerJson('/hibernate', { workspaceId: cleanWs });
    await hydrateArchiveIfNeeded(cleanWs, out);
    return out;
  };

  const setWorkspaceNetworkPolicy = async (workspaceId = 'default', networkPolicy = 'offline') => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    sandboxRuntimeFallback?.setWorkspaceNetworkPolicy?.(cleanWs, networkPolicy);
    return await postWorkerJson('/network-policy', { workspaceId: cleanWs, networkPolicy });
  };

  const openTenantBrowserCdp = async ({
    workspaceId = 'default',
    sessionId = '',
    allowLoopbackForTest = false,
    downloadsDir = '',
  } = {}) => {
    if (!isAvailable()) return null;
    const cleanWs = normalizeWorkspaceId(workspaceId);
    const res = await postWorkerJson('/browser/cdp', {
      workspaceId: cleanWs,
      sessionId,
      allowLoopbackForTest,
      downloadsDir,
    }, 15_000);
    const wsEndpoint = String(res?.wsUrl || res?.webSocketDebuggerUrl || '').trim();
    if (!res?.ok || !wsEndpoint) {
      throw new Error(res?.error || 'MicroVM worker failed to allocate tenant Chromium CDP socket.');
    }
    const ws = new WebSocket(wsEndpoint, {
      headers: cleanSecret ? { Authorization: `Bearer ${cleanSecret}` } : {},
    });
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    let nextId = 1;
    const inflight = new Map();
    const listeners = new Map();
    ws.on('message', raw => {
      let msg;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      if (msg.id && inflight.has(msg.id)) {
        const entry = inflight.get(msg.id);
        inflight.delete(msg.id);
        if (msg.error) entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else entry.resolve(msg.result);
      } else if (msg.method && listeners.has(msg.method)) {
        for (const fn of listeners.get(msg.method)) {
          try { fn(msg.params, msg.sessionId); } catch {}
        }
      }
    });
    return {
      isAlive: () => ws.readyState === WebSocket.OPEN,
      send: (method, params = {}, sessionIdParam = '') =>
        new Promise((resolve, reject) => {
          if (ws.readyState !== WebSocket.OPEN) {
            reject(new Error('Remote MicroVM CDP socket closed'));
            return;
          }
          const id = nextId++;
          inflight.set(id, { resolve, reject });
          ws.send(JSON.stringify({ id, method, params, ...(sessionIdParam ? { sessionId: sessionIdParam } : {}) }));
        }),
      on: (method, fn) => {
        if (!listeners.has(method)) listeners.set(method, new Set());
        listeners.get(method).add(fn);
        return () => listeners.get(method)?.delete(fn);
      },
      off: (method, fn) => {
        listeners.get(method)?.delete(fn);
      },
      close: async () => {
        try { ws.close(); } catch {}
      },
    };
  };

  return {
    isAvailable,
    probeHealth,
    getIsolationStatus,
    runCode,
    executeVmTool,
    hibernate,
    setWorkspaceNetworkPolicy,
    openTenantBrowserCdp,
  };
}
