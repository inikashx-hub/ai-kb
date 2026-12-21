#!/usr/bin/env node
/**
 * bin/sandbox-worker.mjs
 *
 * Dedicated Isolated Sandbox & Per-Tenant Chromium Worker Microservice.
 * Exposes Bearer-authenticated `/healthz`, `/run`, `/vm-tool`, `/hibernate`,
 * `/network-policy`, `/browser/cdp`, and WebSocket CDP proxy routes consumed by
 * `server-microvm-worker.mjs`.
 */

import http from 'node:http';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  createExpressSandboxRuntime,
  normalizeNetworkPolicy,
  normalizeWorkspaceId,
} from '../server-sandbox.mjs';
import { createDockerSandboxAdapter } from '../server-runtime-adapters.mjs';
import { detectBrowserCapability } from '../server-browser.mjs';

function timingSafeBearerCheck(authHeader = '', expectedSecret = '') {
  const cleanSecret = String(expectedSecret || '').trim();
  if (!cleanSecret) return false;
  const m = String(authHeader || '').match(/^Bearer\s+(.+)$/i);
  if (!m) return false;
  const a = Buffer.from(m[1].trim(), 'utf8');
  const b = Buffer.from(cleanSecret, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function resolveSandboxWorkerAllowUnisolatedDev(env = process.env) {
  if (String(env.NODE_ENV || '').toLowerCase() === 'production') return false;
  if (String(env.AIKB_STRICT_SANDBOX || '').trim() === '1') return false;
  const specific = String(env.AIKB_ALLOW_UNISOLATED_DEV_SANDBOX ?? '').trim();
  if (specific === '1') return true;
  if (specific === '0') return false;
  return String(env.AIKB_ALLOW_UNISOLATED_DEV ?? '').trim() === '1';
}

export function createSandboxWorkerApp({
  workerSecret = process.env.SANDBOX_WORKER_SECRET || '',
  baseDir = process.env.SANDBOX_WORKER_DATA_DIR
    ? path.join(process.env.SANDBOX_WORKER_DATA_DIR, 'workspaces')
    : (process.env.AIKB_SANDBOX_WORKSPACES_DIR
      || (process.env.AIKB_DATA_DIR ? path.join(process.env.AIKB_DATA_DIR, 'workspaces') : path.join(process.cwd(), '.data', 'worker-workspaces'))),
  snapshotsDir = process.env.SANDBOX_WORKER_DATA_DIR
    ? path.join(process.env.SANDBOX_WORKER_DATA_DIR, 'snapshots')
    : (process.env.AIKB_SANDBOX_SNAPSHOTS_DIR
      || (process.env.AIKB_DATA_DIR ? path.join(process.env.AIKB_DATA_DIR, 'workspace-snapshots') : path.join(process.cwd(), '.data', 'worker-snapshots'))),
  driver = String(process.env.SANDBOX_WORKER_DRIVER || process.env.AIKB_MICROVM_DRIVER || 'docker_gvisor').trim(),
  allowUnisolatedDev = resolveSandboxWorkerAllowUnisolatedDev(process.env),
} = {}) {
  const sandboxRuntime = createExpressSandboxRuntime({
    baseDir,
    snapshotsDir,
    allowUnisolatedDev,
  });
  const dockerAdapter = createDockerSandboxAdapter({ sandboxRuntime });
  const cdpTargets = new Map(); // token -> { wsUrl, childProc }
  const isProd = process.env.NODE_ENV === 'production';
  const authConfigured = Boolean(String(workerSecret || '').trim());

  const app = express();
  app.use(express.json({ limit: '32mb' }));

  const requireWorkerAuth = (req, res, next) => {
    if (authConfigured) {
      if (!timingSafeBearerCheck(req.get('authorization') || '', workerSecret)) {
        return res.status(401).json({ ok: false, error: 'Unauthorized sandbox worker request' });
      }
    } else if (isProd) {
      return res.status(503).json({ ok: false, error: 'SANDBOX_WORKER_SECRET is required in production' });
    }
    return next();
  };

  app.get('/healthz', (req, res) => {
    const iso = sandboxRuntime.getIsolationCapabilities();
    const browserCap = detectBrowserCapability();
    const authReady = authConfigured || !isProd;
    const isolationReady = iso.isolationTier !== 'isolation_blocked';
    const healthy = authReady && isolationReady;
    const statusCode = healthy ? 200 : 503;
    return res.status(statusCode).json({
      ok: healthy,
      driver,
      authConfigured,
      authReady,
      isolationTier: iso.isolationTier,
      bwrapAvailable: iso.bwrapAvailable,
      chromiumAvailable: browserCap.browserRunner === 'playwright',
      microVmWorkerAvailable: healthy,
      ...(authReady ? {} : { error: 'SANDBOX_WORKER_SECRET is required in production' }),
      ...(isolationReady ? {} : { isolationError: iso.isolationReason || 'Sandbox isolation unavailable' }),
    });
  });

  app.use(requireWorkerAuth);

  const maybeHydrateInboundState = async (workspaceId, body = {}) => {
    if (body?.workspaceDelta && typeof sandboxRuntime.applyWorkspaceDelta === 'function') {
      await sandboxRuntime.applyWorkspaceDelta(workspaceId, body.workspaceDelta);
      return 'delta';
    }
    if (body?.workspaceSnapshotB64) {
      await sandboxRuntime.restoreFromArchiveBuffer(workspaceId, Buffer.from(String(body.workspaceSnapshotB64), 'base64'));
      return 'full';
    }
    return 'none';
  };

  const maybeAttachOutboundSync = async (workspaceId, body = {}, preState = null, execOut = null) => {
    const postState = sandboxRuntime.getWorkspaceStateEpoch?.(workspaceId) || null;
    const preEpoch = Number(preState?.stateEpoch ?? -1);
    const postEpoch = Number(postState?.stateEpoch ?? -1);
    const mutated =
      Boolean(execOut?.mutated) ||
      (preState && postState ? (postEpoch !== preEpoch || postState.manifestHash !== preState.manifestHash) : true);

    if (!execOut?.ok) {
      return {
        checkpointElided: true,
        syncMode: 'none',
        ...(postState ? { stateEpoch: postState.stateEpoch, manifestHash: postState.manifestHash } : {}),
      };
    }

    if (body?.elideCleanSnapshot && !mutated) {
      return {
        checkpointElided: true,
        syncMode: 'none',
        stateEpoch: postEpoch >= 0 ? postEpoch : 0,
        manifestHash: postState?.manifestHash || '',
      };
    }

    if (body?.includeDelta && typeof sandboxRuntime.computeWorkspaceDelta === 'function' && preEpoch >= 0) {
      const delta = sandboxRuntime.computeWorkspaceDelta(workspaceId, {
        sinceEpoch: preEpoch,
        sinceHash: preState?.manifestHash || '',
      });
      if (delta?.mode === 'none') {
        return {
          checkpointElided: true,
          syncMode: 'none',
          stateEpoch: delta.targetEpoch,
          manifestHash: delta.targetManifestHash,
        };
      }
      if (delta?.mode === 'delta') {
        return {
          checkpointElided: false,
          syncMode: 'delta',
          delta,
          stateEpoch: delta.targetEpoch,
          manifestHash: delta.targetManifestHash,
        };
      }
    }

    if (!body?.includeArchiveB64 && !body?.includeDelta) {
      return {
        checkpointElided: !mutated,
        syncMode: 'none',
        ...(postState ? { stateEpoch: postState.stateEpoch, manifestHash: postState.manifestHash } : {}),
      };
    }

    try {
      await sandboxRuntime.snapshot(workspaceId);
      const bytes = sandboxRuntime.getSnapshotArchiveBytes(workspaceId);
      return {
        checkpointElided: false,
        syncMode: 'full',
        ...(postState ? { stateEpoch: postState.stateEpoch, manifestHash: postState.manifestHash } : {}),
        ...(bytes ? { archiveB64: bytes.toString('base64') } : {}),
      };
    } catch (err) {
      return {
        checkpointElided: false,
        syncMode: 'error',
        syncError: String(err?.message || 'snapshot failed').slice(0, 200),
      };
    }
  };

  app.post('/run', async (req, res) => {
    const body = req.body || {};
    const wsId = normalizeWorkspaceId(body.workspaceId || 'default');
    try {
      await maybeHydrateInboundState(wsId, body);
      const preState = sandboxRuntime.getWorkspaceStateEpoch?.(wsId) || null;
      const out = await dockerAdapter.runCode(wsId, body.language || 'python', body);
      const arch = await maybeAttachOutboundSync(wsId, body, preState, out);
      return res.json({ ...out, ...arch });
    } catch (err) {
      return res.status(400).json({ ok: false, error: String(err?.message || 'Worker run failed') });
    }
  });

  app.post('/vm-tool', async (req, res) => {
    const body = req.body || {};
    const wsId = normalizeWorkspaceId(body.workspaceId || 'default');
    try {
      await maybeHydrateInboundState(wsId, body);
      const preState = sandboxRuntime.getWorkspaceStateEpoch?.(wsId) || null;
      const out = await dockerAdapter.executeVmTool(body.toolName, body.args || {}, { workspaceId: wsId });
      const arch = await maybeAttachOutboundSync(wsId, body, preState, out);
      return res.json({ ...out, ...arch });
    } catch (err) {
      return res.status(400).json({ ok: false, error: String(err?.message || 'Worker vm-tool failed') });
    }
  });

  app.post('/hibernate', async (req, res) => {
    const wsId = normalizeWorkspaceId(req.body?.workspaceId || 'default');
    try {
      const snapRes = await sandboxRuntime.hibernate(wsId);
      const bytes = sandboxRuntime.getSnapshotArchiveBytes(wsId);
      return res.json({
        ...snapRes,
        ...(bytes ? { archiveB64: bytes.toString('base64') } : {}),
      });
    } catch (err) {
      return res.status(400).json({ ok: false, error: String(err?.message || 'Worker hibernate failed') });
    }
  });

  app.post('/network-policy', (req, res) => {
    const wsId = normalizeWorkspaceId(req.body?.workspaceId || 'default');
    const policy = normalizeNetworkPolicy(req.body?.networkPolicy || 'offline');
    const out = sandboxRuntime.setWorkspaceNetworkPolicy(wsId, policy);
    return res.json(out);
  });

  app.post('/browser/cdp', async (req, res) => {
    const cap = detectBrowserCapability();
    if (cap.browserRunner !== 'playwright' || !cap.executablePath) {
      return res.status(503).json({ ok: false, error: cap.reason || 'Chromium unavailable on sandbox worker' });
    }
    const body = req.body || {};
    const wsId = normalizeWorkspaceId(body.workspaceId || 'default');
    const token = `cdp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    try {
      const { spawn } = await import('node:child_process');
      const profileDir = path.join(baseDir, wsId, '.browser-profile');
      const child = spawn(
        cap.executablePath,
        [
          '--headless=new',
          '--no-sandbox',
          '--disable-dev-shm-usage',
          '--remote-debugging-port=0',
          `--user-data-dir=${profileDir}`,
          'about:blank',
        ],
        { stdio: ['ignore', 'ignore', 'pipe'] }
      );
      const wsUrl = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for Chromium CDP endpoint')), 10_000);
        let stderr = '';
        child.stderr.on('data', d => {
          stderr += d.toString('utf8');
          const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/i);
          if (m) {
            clearTimeout(timer);
            resolve(m[1].trim());
          }
        });
        child.once('exit', code => {
          clearTimeout(timer);
          reject(new Error(`Chromium exited (${code}) before DevTools started`));
        });
      });
      cdpTargets.set(token, { wsUrl, child });
      const hostHdr = req.get('host') || `127.0.0.1:${process.env.SANDBOX_WORKER_PORT || 4100}`;
      const proto = req.protocol === 'https' ? 'wss' : 'ws';
      return res.json({
        ok: true,
        token,
        wsUrl: `${proto}://${hostHdr}/browser/cdp/ws/${token}`,
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: String(err?.message || 'Failed to spawn tenant Chromium') });
    }
  });

  return { app, sandboxRuntime, cdpTargets, workerSecret, authConfigured, isProd };
}

export function startSandboxWorkerServer(opts = {}) {
  const { app, sandboxRuntime, cdpTargets, workerSecret, authConfigured, isProd } = createSandboxWorkerApp(opts);
  const port = opts.port !== undefined ? Number(opts.port) : Number(process.env.SANDBOX_WORKER_PORT || 4100);
  const host = String(opts.host || process.env.SANDBOX_WORKER_HOST || '0.0.0.0');
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    let urlObj;
    try { urlObj = new URL(req.url || '/', 'http://127.0.0.1'); } catch {
      socket.destroy();
      return;
    }
    const m = urlObj.pathname.match(/^\/browser\/cdp\/ws\/([a-zA-Z0-9_-]+)$/);
    if (!m) return;
    if (authConfigured) {
      if (!timingSafeBearerCheck(req.headers.authorization || '', workerSecret)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
    } else if (isProd) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
      socket.destroy();
      return;
    }
    const entry = cdpTargets.get(m[1]);
    if (!entry) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, clientWs => {
      const upstream = new WebSocket(entry.wsUrl);
      upstream.on('open', () => {
        clientWs.on('message', data => { if (upstream.readyState === WebSocket.OPEN) upstream.send(data); });
        upstream.on('message', data => { if (clientWs.readyState === WebSocket.OPEN) clientWs.send(data); });
      });
      const cleanup = () => {
        try { clientWs.close(); } catch {}
        try { upstream.close(); } catch {}
        try { entry.child?.kill?.('SIGTERM'); } catch {}
        cdpTargets.delete(m[1]);
      };
      clientWs.once('close', cleanup);
      upstream.once('close', cleanup);
      upstream.once('error', cleanup);
    });
  });

  const hasAuth = Boolean(String(workerSecret || '').trim());
  if (!hasAuth && process.env.NODE_ENV === 'production') {
    console.warn('[ai-kb sandbox-worker] WARNING: SANDBOX_WORKER_SECRET is empty in production; /healthz and authenticated routes will return 503.');
  }

  server.listen(port, host, () => {
    console.log(`[ai-kb sandbox-worker] listening on http://${host}:${port} (driver=${opts.driver || process.env.SANDBOX_WORKER_DRIVER || process.env.AIKB_MICROVM_DRIVER || 'docker_gvisor'})`);
  });

  const close = () => {
    for (const [, entry] of cdpTargets.entries()) {
      try { entry.child?.kill?.('SIGTERM'); } catch {}
    }
    cdpTargets.clear();
    sandboxRuntime.dispose();
    wss.close();
    server.close();
  };

  return {
    server,
    close,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const srv = startSandboxWorkerServer();
  const handleShutdown = () => {
    try { srv.close(); } catch {}
    process.exit(0);
  };
  process.once('SIGTERM', handleShutdown);
  process.once('SIGINT', handleShutdown);
}
