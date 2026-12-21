import WebSocket from 'ws';
import { normalizeWorkspaceId } from './server-sandbox.mjs';
import {
  classifySandboxOperationSemantics,
  createOverlappedSyncScheduler,
  selectMicroVmSyncMode,
} from './web/lib/checkpoint-elision-core.mjs';

export function createMicroVmWorkerAdapter({
  workerUrl = '',
  workerSecret = '',
  sandboxRuntimeFallback = null,
  fetchImpl = globalThis.fetch,
  reprobeBaseMs = 5_000,
  reprobeMaxMs = 60_000,
  failureThreshold = 2,
  nowFn = Date.now,
} = {}) {
  const cleanUrl = String(workerUrl || '').trim().replace(/\/+$/, '');
  const cleanSecret = String(workerSecret || '').trim();
  const safeBaseMs = Math.max(250, Number(reprobeBaseMs) || 5_000);
  const safeMaxMs = Math.max(safeBaseMs, Number(reprobeMaxMs) || 60_000);
  const safeThreshold = Math.max(1, Math.trunc(Number(failureThreshold) || 2));

  let lastHealth = null;
  let lastProbeError = '';
  let lastProbeAtMs = 0;
  let healthy = Boolean(cleanUrl);
  let consecutiveFailures = 0;
  let nextProbeAtMs = 0;
  let circuitState = cleanUrl ? 'closed' : 'open';
  let inflightProbe = null;

  const workerSyncEpochs = new Map(); // workspaceId -> { lastSyncedHostEpoch, lastSyncedHostHash, lastSyncedWorkerEpoch, lastSyncedWorkerHash }
  const syncScheduler = createOverlappedSyncScheduler();
  const syncStats = {
    totalCalls: 0,
    outboundElided: 0,
    outboundDeltas: 0,
    outboundFullSnapshots: 0,
    inboundElided: 0,
    inboundDeltas: 0,
    inboundFullSnapshots: 0,
    syncErrors: 0,
    bytesSent: 0,
    bytesReceived: 0,
  };

  const isConfigured = () => Boolean(cleanUrl);

  const recordWorkerSuccess = () => {
    healthy = true;
    consecutiveFailures = 0;
    nextProbeAtMs = 0;
    circuitState = 'closed';
    lastProbeError = '';
  };

  const recordWorkerFailure = (reason = 'worker unavailable', { forceOpen = false } = {}) => {
    consecutiveFailures += 1;
    lastProbeError = String(reason || 'worker unavailable').slice(0, 240);
    if (forceOpen || consecutiveFailures >= safeThreshold) {
      healthy = false;
      circuitState = 'open';
      const exp = Math.min(8, Math.max(0, consecutiveFailures - 1));
      const backoffMs = Math.min(safeMaxMs, safeBaseMs * (2 ** exp));
      nextProbeAtMs = nowFn() + backoffMs;
    }
  };

  const isAvailable = () => Boolean(cleanUrl && healthy && circuitState !== 'open');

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
        if (res.status === 502 || res.status === 503 || res.status === 504) {
          recordWorkerFailure(data?.error || `HTTP ${res.status}`, { forceOpen: res.status === 503 });
        }
        return { ok: false, status: res.status, ...data, error: data?.error || `MicroVM worker error (${res.status})` };
      }
      recordWorkerSuccess();
      return data;
    } catch (err) {
      recordWorkerFailure(err?.message || 'MicroVM worker transport error');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  };

  const probeHealth = async () => {
    if (!cleanUrl) {
      healthy = false;
      circuitState = 'open';
      return { ok: false, microVmWorkerAvailable: false, reason: 'SANDBOX_WORKER_URL unset' };
    }
    if (inflightProbe) return inflightProbe;
    lastProbeAtMs = nowFn();
    if (circuitState === 'open') circuitState = 'half_open';

    inflightProbe = (async () => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      try {
        const res = await fetchImpl(`${cleanUrl}/healthz`, {
          method: 'GET',
          headers: authHeaders(),
          signal: ctrl.signal,
        });
        const json = await res.json().catch(() => ({}));
        lastHealth = json;
        if (res.ok && json?.ok !== false) {
          recordWorkerSuccess();
          return { ok: true, ...json };
        }
        recordWorkerFailure(json?.error || json?.isolationError || `HTTP ${res.status}`, { forceOpen: true });
        return { ok: false, ...json, error: lastProbeError };
      } catch (err) {
        recordWorkerFailure(err?.message || 'probe failed', { forceOpen: true });
        return { ok: false, error: lastProbeError };
      } finally {
        clearTimeout(timer);
        inflightProbe = null;
      }
    })();
    return inflightProbe;
  };

  const maybeAutoRecover = () => {
    if (!cleanUrl || isAvailable() || inflightProbe) return null;
    if (nowFn() < nextProbeAtMs) return null;
    return probeHealth();
  };

  const getIsolationStatus = () => {
    const avail = isAvailable();
    if (!avail && cleanUrl && nowFn() >= nextProbeAtMs && !inflightProbe) {
      void maybeAutoRecover()?.catch(() => {});
    }
    return {
      adapter: 'microvm_worker',
      configured: Boolean(cleanUrl),
      microVmWorkerAvailable: avail,
      microVmDriver: avail ? String(lastHealth?.driver || 'microvm_worker') : 'none',
      isolationTier: avail ? String(lastHealth?.isolationTier || 'microvm_gvisor') : 'none',
      circuitState,
      consecutiveFailures,
      lastProbeAtMs,
      nextProbeAtMs,
      defaultNetworkPolicy: 'offline',
      snapshotFormat: 'tar.gz',
      deltaSyncProtocol: 'crab_delta_v1',
      workerUrl: cleanUrl || '',
      ...(lastProbeError ? { probeError: lastProbeError } : {}),
    };
  };

  const buildOutboundSyncPayload = async workspaceId => {
    if (!sandboxRuntimeFallback) return { mode: 'none', payload: {} };
    await syncScheduler.flush(workspaceId);
    const known = workerSyncEpochs.get(workspaceId) || null;
    const hostState = sandboxRuntimeFallback.getWorkspaceStateEpoch?.(workspaceId);
    if (!hostState) {
      // Fallback if runtime lacks epoch API
      try {
        await sandboxRuntimeFallback.snapshot(workspaceId);
        const bytes = sandboxRuntimeFallback.getSnapshotArchiveBytes(workspaceId);
        const b64 = bytes ? bytes.toString('base64') : '';
        if (b64) {
          syncStats.outboundFullSnapshots += 1;
          syncStats.bytesSent += b64.length;
          return { mode: 'full', payload: { workspaceSnapshotB64: b64 } };
        }
      } catch (err) {
        syncStats.syncErrors += 1;
        console.warn('[microvm-worker] fallback snapshot failed:', err?.message || err);
      }
      syncStats.outboundElided += 1;
      return { mode: 'none', payload: {} };
    }

    // Empty brand-new workspace with no taint needs zero archive bytes on initial sync
    const taintInfo = sandboxRuntimeFallback.getWorkspaceTaintStatus?.(workspaceId);
    if (!known && hostState.fileCount === 0 && !taintInfo?.workspaceTainted) {
      syncStats.outboundElided += 1;
      return { mode: 'none', hostEpoch: hostState.stateEpoch, hostHash: hostState.manifestHash, payload: {} };
    }

    const deltaAttempt =
      known && typeof sandboxRuntimeFallback.computeWorkspaceDelta === 'function'
        ? sandboxRuntimeFallback.computeWorkspaceDelta(workspaceId, {
            sinceEpoch: known.lastSyncedHostEpoch,
            sinceHash: known.lastSyncedHostHash,
          })
        : null;

    const chosenMode = selectMicroVmSyncMode({
      hostEpoch: hostState.stateEpoch,
      workerKnownEpoch: known ? known.lastSyncedHostEpoch : -1,
      hostManifestHash: hostState.manifestHash,
      workerKnownHash: known ? known.lastSyncedHostHash : '',
      deltaAvailable: deltaAttempt?.mode === 'delta',
      deltaBytes: deltaAttempt?.totalDeltaBytes || 0,
    });

    if (chosenMode === 'none') {
      syncStats.outboundElided += 1;
      return {
        mode: 'none',
        hostEpoch: hostState.stateEpoch,
        hostHash: hostState.manifestHash,
        payload: {},
      };
    }

    if (chosenMode === 'delta' && deltaAttempt?.mode === 'delta') {
      syncStats.outboundDeltas += 1;
      const serializedSize = JSON.stringify(deltaAttempt).length;
      syncStats.bytesSent += serializedSize;
      return {
        mode: 'delta',
        hostEpoch: hostState.stateEpoch,
        hostHash: hostState.manifestHash,
        payload: { workspaceDelta: deltaAttempt },
      };
    }

    try {
      await sandboxRuntimeFallback.snapshot(workspaceId);
      const bytes = sandboxRuntimeFallback.getSnapshotArchiveBytes(workspaceId);
      const b64 = bytes ? bytes.toString('base64') : '';
      if (b64) {
        syncStats.outboundFullSnapshots += 1;
        syncStats.bytesSent += b64.length;
        return {
          mode: 'full',
          hostEpoch: hostState.stateEpoch,
          hostHash: hostState.manifestHash,
          payload: { workspaceSnapshotB64: b64 },
        };
      }
    } catch (err) {
      syncStats.syncErrors += 1;
      console.warn('[microvm-worker] outbound full snapshot failed:', err?.message || err);
    }
    syncStats.outboundElided += 1;
    return { mode: 'none', hostEpoch: hostState.stateEpoch, hostHash: hostState.manifestHash, payload: {} };
  };

  const applyInboundSyncFromWorker = async (workspaceId, out, { overlapHostSync = false } = {}) => {
    let syncApplyError = '';
    const applyTask = async () => {
      let applyOk = true;
      if (out?.delta && sandboxRuntimeFallback?.applyWorkspaceDelta) {
        syncStats.inboundDeltas += 1;
        syncStats.bytesReceived += JSON.stringify(out.delta).length;
        try {
          await sandboxRuntimeFallback.applyWorkspaceDelta(workspaceId, out.delta);
        } catch (err) {
          applyOk = false;
          syncStats.syncErrors += 1;
          syncApplyError = String(err?.message || 'delta apply failed').slice(0, 200);
          console.warn('[microvm-worker] inbound delta apply failed:', syncApplyError);
        }
      } else if (out?.archiveB64 && sandboxRuntimeFallback?.restoreFromArchiveBuffer) {
        syncStats.inboundFullSnapshots += 1;
        syncStats.bytesReceived += String(out.archiveB64).length;
        try {
          await sandboxRuntimeFallback.restoreFromArchiveBuffer(
            workspaceId,
            Buffer.from(String(out.archiveB64), 'base64')
          );
        } catch (err) {
          applyOk = false;
          syncStats.syncErrors += 1;
          syncApplyError = String(err?.message || 'archive restore failed').slice(0, 200);
          console.warn('[microvm-worker] inbound archive restore failed:', syncApplyError);
        }
      } else {
        syncStats.inboundElided += 1;
      }

      if (!applyOk) {
        // Invalidate known epoch so the next call forces a clean full resync instead of diverging.
        workerSyncEpochs.delete(workspaceId);
        return;
      }

      const postHostState = sandboxRuntimeFallback?.getWorkspaceStateEpoch?.(workspaceId, { refresh: true });
      workerSyncEpochs.set(workspaceId, {
        lastSyncedHostEpoch: postHostState?.stateEpoch ?? out?.stateEpoch ?? 0,
        lastSyncedHostHash: postHostState?.manifestHash ?? out?.manifestHash ?? '',
        lastSyncedWorkerEpoch: Number.isFinite(out?.stateEpoch) ? Number(out.stateEpoch) : 0,
        lastSyncedWorkerHash: String(out?.manifestHash || ''),
      });
    };

    if (overlapHostSync && (out?.delta || out?.archiveB64)) {
      const p = syncScheduler.schedule(workspaceId, applyTask);
      return { overlapped: true, syncPromise: p, syncApplyError };
    }
    await applyTask();
    return { overlapped: false, syncApplyError };
  };

  const runCode = async (workspaceId = 'default', language = 'python', payload = {}, opts = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    syncStats.totalCalls += 1;
    const outbound = await buildOutboundSyncPayload(cleanWs);
    const out = await postWorkerJson('/run', {
      workspaceId: cleanWs,
      language,
      ...payload,
      ...outbound.payload,
      includeDelta: true,
      elideCleanSnapshot: true,
      includeArchiveB64: Boolean(payload?.forceArchiveB64),
    });
    const syncInfo = await applyInboundSyncFromWorker(cleanWs, out, {
      overlapHostSync: Boolean(opts?.overlapHostSync ?? payload?.overlapHostSync),
    });
    return {
      ...out,
      runtime: 'microvm_worker',
      outboundSyncMode: outbound.mode,
      inboundSyncMode: out?.syncMode || (out?.delta ? 'delta' : out?.archiveB64 ? 'full' : 'none'),
      overlappedHostSync: syncInfo.overlapped,
      ...(syncInfo.syncApplyError ? { syncApplyError: syncInfo.syncApplyError } : {}),
    };
  };

  const executeVmTool = async (toolName, args = {}, { workspaceId = 'default', overlapHostSync = false } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    syncStats.totalCalls += 1;
    const opSem = classifySandboxOperationSemantics(toolName, args);
    const outbound = await buildOutboundSyncPayload(cleanWs);
    const out = await postWorkerJson('/vm-tool', {
      workspaceId: cleanWs,
      toolName,
      args,
      ...outbound.payload,
      includeDelta: true,
      elideCleanSnapshot: true,
      opSemantics: opSem.semantics,
      includeArchiveB64: false,
    });
    const syncInfo = await applyInboundSyncFromWorker(cleanWs, out, { overlapHostSync });
    return {
      ...out,
      runtime: 'microvm_worker',
      outboundSyncMode: outbound.mode,
      inboundSyncMode: out?.syncMode || (out?.delta ? 'delta' : out?.archiveB64 ? 'full' : 'none'),
      overlappedHostSync: syncInfo.overlapped,
      ...(syncInfo.syncApplyError ? { syncApplyError: syncInfo.syncApplyError } : {}),
    };
  };

  const hibernate = async (workspaceId = 'default') => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    await syncScheduler.flush(cleanWs);
    const out = await postWorkerJson('/hibernate', { workspaceId: cleanWs });
    if (out?.archiveB64 && sandboxRuntimeFallback?.restoreFromArchiveBuffer) {
      await applyInboundSyncFromWorker(cleanWs, out, { overlapHostSync: false });
    }
    workerSyncEpochs.delete(cleanWs);
    return out;
  };

  const flushPendingSync = async (workspaceId = '') => {
    return syncScheduler.flush(workspaceId ? normalizeWorkspaceId(workspaceId) : undefined);
  };

  const getSyncStats = () => ({
    ...syncStats,
    scheduler: syncScheduler.getStats(),
  });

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
    const rejectAllInflight = reason => {
      const err = reason instanceof Error ? reason : new Error(String(reason || 'Remote MicroVM CDP socket closed'));
      for (const [id, entry] of inflight.entries()) {
        inflight.delete(id);
        entry.reject(err);
      }
    };
    ws.once('close', () => rejectAllInflight('Remote MicroVM CDP socket closed'));
    ws.once('error', err => rejectAllInflight(err?.message || 'Remote MicroVM CDP socket error'));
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
        rejectAllInflight('Remote MicroVM CDP socket closed by caller');
        try { ws.close(); } catch {}
      },
    };
  };

  return {
    isConfigured,
    isAvailable,
    probeHealth,
    maybeAutoRecover,
    getIsolationStatus,
    runCode,
    executeVmTool,
    hibernate,
    flushPendingSync,
    getSyncStats,
    setWorkspaceNetworkPolicy,
    openTenantBrowserCdp,
  };
}
