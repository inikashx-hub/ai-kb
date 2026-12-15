/**
 * Pluggable MicroVM Worker Service & Control-Plane Client Adapter.
 * Replaces host `/var/run/docker.sock` coupling with an authenticated HTTP/WebSocket
 * isolation boundary supporting Firecracker, gVisor (`runsc`), hardened Docker, or `bwrap` drivers.
 *
 * Inside each tenant microVM/sandbox boundary, it hosts:
 * - Code execution (`python3`, `node`) & workspace `vm_*` tools
 * - Dedicated per-tenant headless Chromium + CDP WebSocket bridge
 * - Sandboxed custom `stdio` MCP plugin stream supervisor
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import express from 'express';
import WebSocket, { WebSocketServer } from 'ws';
import {
  normalizeNetworkPolicy,
  normalizeWorkspaceId,
  probeBwrapAvailability,
  resolveSandboxIsolationPolicy,
} from './server-sandbox.mjs';
import { validateStdioCommand, buildSafeSubprocessEnv } from './server-mcp.mjs';

export const MICROVM_DRIVERS = ['firecracker', 'gvisor', 'docker', 'bwrap'];

export function signWorkerRequest({
  method = 'GET',
  requestPath = '/',
  body = '',
  secret = '',
  timestamp = String(Date.now()),
} = {}) {
  const cleanSecret = String(secret || '').trim();
  const ts = String(timestamp || Date.now());
  const bodyHash = crypto.createHash('sha256').update(String(body || ''), 'utf8').digest('hex');
  const payload = `${ts}.${String(method || 'GET').toUpperCase()}.${String(requestPath || '/')}.${bodyHash}`;
  const signature = cleanSecret
    ? crypto.createHmac('sha256', cleanSecret).update(payload, 'utf8').digest('hex')
    : '';
  return { timestamp: ts, signature, bodyHash };
}

export function verifyWorkerRequestSignature({
  method = 'GET',
  requestPath = '/',
  body = '',
  secret = '',
  timestamp = '',
  signature = '',
  maxSkewMs = 5 * 60 * 1000,
} = {}) {
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret) {
    return { ok: false, reason: 'Worker secret is not configured.' };
  }
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() - tsNum) > maxSkewMs) {
    return { ok: false, reason: 'Worker request timestamp expired or invalid.' };
  }
  const expected = signWorkerRequest({ method, requestPath, body, secret: cleanSecret, timestamp: String(timestamp) }).signature;
  const actual = String(signature || '').trim().toLowerCase();
  if (!actual || actual.length !== expected.length) {
    return { ok: false, reason: 'Invalid worker HMAC signature.' };
  }
  try {
    const ok = crypto.timingSafeEqual(Buffer.from(actual, 'utf8'), Buffer.from(expected, 'utf8'));
    return ok ? { ok: true } : { ok: false, reason: 'Worker HMAC signature mismatch.' };
  } catch {
    return { ok: false, reason: 'Worker HMAC verification failed.' };
  }
}

export function buildFirecrackerVmConfig({
  workspaceId = 'default',
  kernelPath = '/var/lib/aikb-fc/vmlinux',
  rootfsPath = '/var/lib/aikb-fc/rootfs.ext4',
  workspaceImagePath = '',
  vcpuCount = 1,
  memSizeMib = 512,
  vsockCid = 3,
  udsPath = '',
} = {}) {
  return {
    'boot-source': {
      kernel_image_path: kernelPath,
      boot_args: 'console=ttyS0 reboot=k panic=1 pci=off init=/sbin/init-aikb',
    },
    drives: [
      {
        drive_id: 'rootfs',
        path_on_host: rootfsPath,
        is_root_device: true,
        is_read_only: true,
      },
      ...(workspaceImagePath
        ? [{
            drive_id: 'workspace',
            path_on_host: workspaceImagePath,
            is_root_device: false,
            is_read_only: false,
          }]
        : []),
    ],
    'machine-config': {
      vcpu_count: Math.max(1, Number(vcpuCount) || 1),
      mem_size_mib: Math.max(256, Number(memSizeMib) || 512),
      smt: false,
    },
    vsock: {
      vsock_id: `vsock-${normalizeWorkspaceId(workspaceId)}`,
      guest_cid: Math.max(3, Number(vsockCid) || 3),
      uds_path: udsPath || `/tmp/aikb-fc-${normalizeWorkspaceId(workspaceId)}.vsock`,
    },
  };
}

export function buildGvisorDockerRunArgs({
  containerName,
  workspaceId,
  mountSrc,
  netMountSrc = '',
  allowNetwork = false,
  dockerImage = 'ai-kb-sandbox:latest',
  runtimeName = 'runsc',
} = {}) {
  const args = [
    'run',
    '-d',
    '--init',
    `--runtime=${runtimeName}`,
    '--name', containerName,
    '--label', 'aikb.sandbox=1',
    '--label', `aikb.driver=gvisor`,
    '--label', `aikb.workspace=${normalizeWorkspaceId(workspaceId)}`,
    '--user', '10001:10001',
    '--read-only',
    '--tmpfs', '/tmp:rw,nosuid,size=256m',
    '--tmpfs', '/dev/shm:rw,nosuid,nodev,size=256m',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges:true',
    '--pids-limit=256',
    '--memory=768m',
    '--cpus=1',
    '--network=none',
    '-e', 'AIKB_MICROVM_GUEST=1',
    '-v', `${mountSrc}:/workspace:rw`,
  ];
  if (allowNetwork && netMountSrc) {
    args.push('-v', `${netMountSrc}:/run/aikb-net:rw`);
  }
  args.push('-w', '/workspace', dockerImage, 'sleep', 'infinity');
  return args;
}

export function probeMicroVmDriver({
  preferredDriver = process.env.AIKB_MICROVM_DRIVER || 'gvisor',
  dockerImage = process.env.AIKB_DOCKER_SANDBOX_IMAGE || '',
  fcKernel = process.env.AIKB_FC_KERNEL || '/var/lib/aikb-fc/vmlinux',
  fcRootfs = process.env.AIKB_FC_ROOTFS || '/var/lib/aikb-fc/rootfs.ext4',
  spawnSyncImpl = spawnSync,
  existsSyncImpl = fs.existsSync,
} = {}) {
  const pref = String(preferredDriver || 'gvisor').trim().toLowerCase();
  const fcBin = spawnSyncImpl('firecracker', ['--version'], { stdio: 'pipe', timeout: 2000, encoding: 'utf8' });
  const kvmAvailable = existsSyncImpl('/dev/kvm');
  const firecrackerAvailable = Boolean(
    !fcBin.error &&
    fcBin.status === 0 &&
    kvmAvailable &&
    existsSyncImpl(fcKernel) &&
    existsSyncImpl(fcRootfs)
  );

  const runscBin = spawnSyncImpl('runsc', ['--version'], { stdio: 'pipe', timeout: 2000, encoding: 'utf8' });
  const runscAvailable = Boolean(!runscBin.error && runscBin.status === 0);

  let dockerAvailable = false;
  let dockerGvisorRuntime = false;
  if (String(dockerImage || '').trim()) {
    const dInfo = spawnSyncImpl('docker', ['info', '--format', '{{json .Runtimes}}'], {
      stdio: 'pipe',
      timeout: 3000,
      encoding: 'utf8',
    });
    if (!dInfo.error && dInfo.status === 0) {
      dockerAvailable = true;
      dockerGvisorRuntime = /"runsc"/i.test(String(dInfo.stdout || ''));
    }
  }

  const bwrap = probeBwrapAvailability({ spawnSyncImpl });

  let activeDriver = 'none';
  let isolationTier = 'isolation_blocked';
  if (pref === 'firecracker' && firecrackerAvailable) {
    activeDriver = 'firecracker';
    isolationTier = 'microvm_firecracker';
  } else if ((pref === 'gvisor' || pref === 'firecracker') && (dockerGvisorRuntime || runscAvailable)) {
    activeDriver = 'gvisor';
    isolationTier = 'microvm_gvisor';
  } else if (firecrackerAvailable) {
    activeDriver = 'firecracker';
    isolationTier = 'microvm_firecracker';
  } else if (dockerGvisorRuntime || runscAvailable) {
    activeDriver = 'gvisor';
    isolationTier = 'microvm_gvisor';
  } else if (dockerAvailable) {
    activeDriver = 'docker';
    isolationTier = 'docker_persistent';
  } else if (bwrap.available) {
    activeDriver = 'bwrap';
    isolationTier = 'linux_bwrap';
  }

  return {
    preferredDriver: pref,
    activeDriver,
    isolationTier,
    firecrackerAvailable,
    kvmAvailable,
    runscAvailable: runscAvailable || dockerGvisorRuntime,
    dockerAvailable,
    dockerGvisorRuntime,
    bwrapAvailable: Boolean(bwrap.available),
    bwrapReason: bwrap.reason || '',
  };
}

/**
 * Dedicated MicroVM Worker HTTP + WebSocket Server.
 * Runs in an isolated worker process/container so the Express API container
 * never mounts `/var/run/docker.sock` or spawns `--no-sandbox` Chromium directly.
 */
export function createMicroVmWorkerServer({
  sandboxRuntime,
  browserSessionRuntime = null,
  egressProxy = null,
  workerSecret = process.env.SANDBOX_WORKER_SECRET || '',
  preferredDriver = process.env.AIKB_MICROVM_DRIVER || 'gvisor',
  dockerImage = process.env.AIKB_DOCKER_SANDBOX_IMAGE || '',
  driverProbe = null,
  openTenantCdpImpl = null,
  spawnImpl = spawn,
  requireAuth = undefined,
} = {}) {
  const policy = resolveSandboxIsolationPolicy();
  const cleanSecret = String(workerSecret || '').trim();
  const enforceAuth = typeof requireAuth === 'boolean' ? requireAuth : Boolean(cleanSecret || policy.isProduction);
  const probe = driverProbe || probeMicroVmDriver({ preferredDriver, dockerImage });
  const caps = sandboxRuntime?.getIsolationCapabilities?.() || {};

  const activeVms = new Map(); // workspaceId -> { workspaceId, vmId, driver, isolationTier, networkPolicy, lastActivityAt }
  const browserTokens = new Map(); // token -> { workspaceId, sessionId, wsUrl, cdpHandle, expiresAtMs }
  const activeStdioChildren = new Set();

  const resolveEffectiveTier = () => {
    if (probe.isolationTier !== 'isolation_blocked') return probe.isolationTier;
    if (caps.bwrapAvailable) return 'linux_bwrap';
    if (caps.allowUnisolatedDev && !caps.requireIsolation) return 'dev_opt_in';
    return 'isolation_blocked';
  };

  const authenticateRequest = (req, rawBody = '') => {
    if (!enforceAuth) return { ok: true };
    if (!cleanSecret) {
      return { ok: false, status: 503, error: 'SANDBOX_WORKER_SECRET is required in production/authenticated mode.' };
    }
    const sig = String(req.headers['x-sandbox-signature'] || '').trim();
    const ts = String(req.headers['x-sandbox-timestamp'] || '').trim();
    if (sig && ts) {
      const hmacCheck = verifyWorkerRequestSignature({
        method: req.method,
        requestPath: req.originalUrl || req.url,
        body: rawBody,
        secret: cleanSecret,
        timestamp: ts,
        signature: sig,
      });
      if (hmacCheck.ok) return { ok: true };
      return { ok: false, status: 401, error: hmacCheck.reason };
    }
    const authHdr = String(req.headers.authorization || '').trim();
    const token = authHdr.toLowerCase().startsWith('bearer ') ? authHdr.slice(7).trim() : '';
    if (token && token.length === cleanSecret.length) {
      try {
        if (crypto.timingSafeEqual(Buffer.from(token, 'utf8'), Buffer.from(cleanSecret, 'utf8'))) {
          return { ok: true };
        }
      } catch {}
    }
    return { ok: false, status: 401, error: 'Unauthorized sandbox worker request.' };
  };

  const app = express();
  app.use(
    express.json({
      limit: '8mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      },
    })
  );

  app.get('/healthz', (_req, res) => {
    const tier = resolveEffectiveTier();
    const isBlocked = tier === 'isolation_blocked';
    res.status(isBlocked && policy.isProduction ? 503 : 200).json({
      ok: !isBlocked || Boolean(caps.allowUnisolatedDev),
      ready: !isBlocked,
      driver: probe.activeDriver,
      preferredDriver: probe.preferredDriver,
      isolationTier: tier,
      kvmAvailable: probe.kvmAvailable,
      runscAvailable: probe.runscAvailable,
      dockerAvailable: probe.dockerAvailable,
      bwrapAvailable: Boolean(probe.bwrapAvailable || caps.bwrapAvailable),
      requireIsolation: Boolean(caps.requireIsolation),
      allowUnisolatedDev: Boolean(caps.allowUnisolatedDev),
      egressTlsMitmEnabled: Boolean(egressProxy?.getCaCertPem?.()),
      activeVms: activeVms.size,
    });
  });

  app.use('/v1', (req, res, next) => {
    const auth = authenticateRequest(req, req.rawBody || '');
    if (!auth.ok) {
      return res.status(auth.status || 401).json({ ok: false, error: auth.error });
    }
    next();
  });

  const touchVm = (workspaceId, extra = {}) => {
    const id = normalizeWorkspaceId(workspaceId);
    const prev = activeVms.get(id) || {};
    const entry = {
      workspaceId: id,
      vmId: prev.vmId || `vm-${id}-${crypto.randomBytes(3).toString('hex')}`,
      driver: probe.activeDriver,
      isolationTier: resolveEffectiveTier(),
      networkPolicy: sandboxRuntime.getWorkspaceNetworkPolicy?.(id) || 'offline',
      lastActivityAt: new Date().toISOString(),
      ...extra,
    };
    activeVms.set(id, entry);
    return entry;
  };

  app.post('/v1/vms/:workspaceId/ensure', async (req, res) => {
    try {
      const ensured = await sandboxRuntime.ensureWorkspace(req.params.workspaceId);
      const vm = touchVm(ensured.workspaceId);
      res.json({ ok: true, ...vm, caCertPem: egressProxy?.getCaCertPem?.() || '' });
    } catch (err) {
      res.status(err?.code === 'ISOLATION_UNAVAILABLE' ? 503 : 500).json({ ok: false, error: err?.message || 'Ensure failed' });
    }
  });

  app.post('/v1/vms/:workspaceId/network-policy', async (req, res) => {
    const out = sandboxRuntime.setWorkspaceNetworkPolicy(req.params.workspaceId, req.body?.policy || 'offline', req.body || {});
    touchVm(req.params.workspaceId, { networkPolicy: out.networkPolicy });
    res.json(out);
  });

  app.post('/v1/vms/:workspaceId/run', async (req, res) => {
    try {
      const wsId = normalizeWorkspaceId(req.params.workspaceId);
      const tier = resolveEffectiveTier();
      if (tier === 'isolation_blocked') {
        return res.status(503).json({
          ok: false,
          code: 'ISOLATION_UNAVAILABLE',
          isolationTier: 'isolation_blocked',
          error: 'MicroVM isolation backend unavailable on worker (fail-closed).',
        });
      }
      const result = await sandboxRuntime.runCode(wsId, req.body?.language || 'python', req.body || {});
      touchVm(wsId);
      const reportedTier = result?.isolationTier && result.isolationTier !== 'dev_opt_in'
        ? result.isolationTier
        : (tier !== 'isolation_blocked' ? tier : result?.isolationTier);
      res.json({
        ...result,
        runtime: 'microvm_worker',
        driver: probe.activeDriver,
        isolationTier: reportedTier,
      });
    } catch (err) {
      res.status(err?.code === 'ISOLATION_UNAVAILABLE' ? 503 : 500).json({ ok: false, error: err?.message || 'Run failed' });
    }
  });

  app.post('/v1/vms/:workspaceId/vm-tool', async (req, res) => {
    try {
      const wsId = normalizeWorkspaceId(req.params.workspaceId);
      const { toolName, args = {}, opts = {} } = req.body || {};
      const result = await sandboxRuntime.executeVmTool(toolName, args, { ...opts, workspaceId: wsId });
      touchVm(wsId);
      res.json({
        ...result,
        runtime: 'microvm_worker',
        driver: probe.activeDriver,
        ...(result?.isolationTier ? {} : { isolationTier: resolveEffectiveTier() }),
      });
    } catch (err) {
      res.status(err?.code === 'ISOLATION_UNAVAILABLE' ? 503 : 500).json({ ok: false, error: err?.message || 'VM tool failed' });
    }
  });

  app.post('/v1/vms/:workspaceId/hibernate', async (req, res) => {
    try {
      const wsId = normalizeWorkspaceId(req.params.workspaceId);
      for (const [tok, rec] of browserTokens.entries()) {
        if (rec.workspaceId === wsId) {
          await rec.cdpHandle?.close?.().catch(() => {});
          browserTokens.delete(tok);
        }
      }
      const out = await sandboxRuntime.hibernate(wsId, req.body || {});
      activeVms.delete(wsId);
      res.json(out);
    } catch (err) {
      res.status(500).json({ ok: false, error: err?.message || 'Hibernate failed' });
    }
  });

  app.post('/v1/vms/:workspaceId/browser/open', async (req, res) => {
    try {
      const wsId = normalizeWorkspaceId(req.params.workspaceId);
      const sessionId = String(req.body?.sessionId || `bsess-${wsId}-${Date.now().toString(36)}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
      const ensured = await sandboxRuntime.ensureWorkspace(wsId);
      const allowLoopbackForTest = Boolean(req.body?.allowLoopbackForTest);
      const downloadsDir = path.join(ensured.rootDir, 'handoff', 'downloads');
      const profileRoot = path.join(ensured.rootDir, '.browser-profile');
      fs.mkdirSync(profileRoot, { recursive: true, mode: 0o700 });

      let cdpHandle = null;
      if (typeof openTenantCdpImpl === 'function') {
        cdpHandle = await openTenantCdpImpl({
          workspaceId: wsId,
          sessionId,
          profileDir: path.join(profileRoot, sessionId),
          downloadsDir,
          allowLoopbackForTest,
          egressProxy,
        });
      } else if (browserSessionRuntime?.acquireAgentCdpSession) {
        const acquired = await browserSessionRuntime.acquireAgentCdpSession({
          sessionId,
          workspaceId: wsId,
          allowLoopbackForTest,
        });
        cdpHandle = acquired.cdp;
      } else {
        return res.status(503).json({ ok: false, error: 'Chromium binary unavailable inside microVM worker.' });
      }

      const token = crypto.randomBytes(24).toString('hex');
      browserTokens.set(token, {
        workspaceId: wsId,
        sessionId,
        cdpHandle,
        expiresAtMs: Date.now() + 30 * 60 * 1000,
      });
      touchVm(wsId);
      res.json({
        ok: true,
        workspaceId: wsId,
        sessionId,
        token,
        cdpWsPath: `/v1/vms/${encodeURIComponent(wsId)}/browser/cdp?token=${encodeURIComponent(token)}`,
        browserIsolationMode: 'microvm_per_tenant',
        isolationTier: resolveEffectiveTier(),
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to open tenant browser in microVM.' });
    }
  });

  app.post('/v1/vms/:workspaceId/browser/close', async (req, res) => {
    const token = String(req.body?.token || '').trim();
    const rec = browserTokens.get(token);
    if (rec) {
      browserTokens.delete(token);
      await rec.cdpHandle?.close?.().catch(() => {});
    }
    res.json({ ok: true });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', async (req, socket, head) => {
    try {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const auth = authenticateRequest(req, '');
      const tokenParam = parsed.searchParams.get('token') || '';

      // Browser CDP WebSocket bridge
      const cdpMatch = parsed.pathname.match(/^\/v1\/vms\/([^/]+)\/browser\/cdp$/);
      if (cdpMatch) {
        if (!auth.ok && !browserTokens.has(tokenParam)) {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
        const rec = browserTokens.get(tokenParam);
        if (!rec || rec.workspaceId !== normalizeWorkspaceId(decodeURIComponent(cdpMatch[1]))) {
          socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
        wss.handleUpgrade(req, socket, head, ws => {
          const handle = rec.cdpHandle;
          const onCdpEvent = msg => {
            if (ws.readyState === WebSocket.OPEN) {
              try { ws.send(JSON.stringify(msg)); } catch {}
            }
          };
          handle.eventListeners?.add?.(onCdpEvent);
          ws.on('message', async raw => {
            let msg;
            try { msg = JSON.parse(String(raw)); } catch { return; }
            try {
              const result = await handle.send(msg.method, msg.params || {}, msg.sessionId);
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ id: msg.id, result }));
              }
            } catch (err) {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ id: msg.id, error: { message: String(err?.message || 'CDP error') } }));
              }
            }
          });
          ws.on('close', () => {
            handle.eventListeners?.delete?.(onCdpEvent);
          });
        });
        return;
      }

      // Sandboxed Stdio MCP WebSocket bridge
      const stdioMatch = parsed.pathname.match(/^\/v1\/vms\/([^/]+)\/mcp\/stdio$/);
      if (stdioMatch) {
        if (!auth.ok) {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
        const wsId = normalizeWorkspaceId(decodeURIComponent(stdioMatch[1]));
        wss.handleUpgrade(req, socket, head, async ws => {
          let child = null;
          const cleanup = () => {
            if (child) {
              activeStdioChildren.delete(child);
              try { child.kill('SIGKILL'); } catch {}
              child = null;
            }
          };
          ws.on('close', cleanup);

          ws.once('message', async rawInit => {
            let initMsg;
            try { initMsg = JSON.parse(String(rawInit)); } catch {
              ws.close(1008, 'Invalid init payload');
              return;
            }
            const cmdCheck = validateStdioCommand(initMsg.command, initMsg.args || []);
            if (!cmdCheck.ok) {
              ws.send(JSON.stringify({ type: 'error', error: cmdCheck.error }));
              ws.close(1008, cmdCheck.error);
              return;
            }
            try {
              const safeExtraEnv = buildSafeSubprocessEnv(initMsg.envVars || {});
              const spec = await sandboxRuntime.prepareCommandExecutionSpec(wsId, {
                command: cmdCheck.command,
                args: cmdCheck.args,
                allowNetwork: Boolean(initMsg.allowNetwork),
                extraEnv: safeExtraEnv,
              });
              child = spawnImpl(spec.spawnCommand, spec.spawnArgs, {
                cwd: spec.cwd,
                env: spec.env,
                shell: false,
                stdio: ['pipe', 'pipe', 'pipe'],
              });
              activeStdioChildren.add(child);
              ws.send(JSON.stringify({
                type: 'ready',
                pid: Number(child.pid || 0),
                isolationTier: spec.isolationTier !== 'dev_opt_in' ? spec.isolationTier : resolveEffectiveTier(),
              }));
              child.stdout?.on('data', chunk => {
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ type: 'stdout', data: chunk.toString('utf8') }));
                }
              });
              child.stderr?.on('data', chunk => {
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ type: 'stderr', data: chunk.toString('utf8') }));
                }
              });
              child.on('error', err => {
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ type: 'error', error: String(err?.message || 'stdio spawn failed') }));
                }
              });
              child.on('close', code => {
                activeStdioChildren.delete(child);
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ type: 'exit', code: typeof code === 'number' ? code : -1 }));
                  ws.close();
                }
              });
              ws.on('message', rawFrame => {
                let frame;
                try { frame = JSON.parse(String(rawFrame)); } catch { return; }
                if (frame.type === 'stdin' && child?.stdin && !child.stdin.destroyed) {
                  child.stdin.write(String(frame.data || ''));
                } else if (frame.type === 'kill') {
                  cleanup();
                }
              });
            } catch (err) {
              ws.send(JSON.stringify({ type: 'error', error: String(err?.message || 'Sandbox isolation unavailable') }));
              ws.close(1011, 'Isolation unavailable');
            }
          });
        });
        return;
      }

      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
    } catch {
      socket.destroy();
    }
  });

  const close = async () => {
    for (const c of activeStdioChildren) {
      try { c.kill('SIGKILL'); } catch {}
    }
    activeStdioChildren.clear();
    for (const rec of browserTokens.values()) {
      await rec.cdpHandle?.close?.().catch(() => {});
    }
    browserTokens.clear();
    for (const client of wss.clients) {
      try { client.terminate(); } catch {}
    }
    try { wss.close(); } catch {}
    try { server.closeAllConnections?.(); } catch {}
    await new Promise(resolve => server.close(() => resolve()));
  };

  return {
    app,
    server,
    probe,
    getEffectiveIsolationTier: resolveEffectiveTier,
    close,
  };
}

/**
 * Express Control-Plane Client Adapter talking to the MicroVM Worker HTTP/WS API.
 */
export function createMicroVmWorkerAdapter({
  workerUrl = process.env.SANDBOX_WORKER_URL || '',
  workerSecret = process.env.SANDBOX_WORKER_SECRET || '',
  fetchImpl = globalThis.fetch,
  WebSocketImpl = WebSocket,
  sandboxRuntimeFallback = null,
} = {}) {
  const cleanUrl = String(workerUrl || '').trim().replace(/\/+$/, '');
  const cleanSecret = String(workerSecret || '').trim();
  let lastHealth = {
    ok: false,
    ready: false,
    driver: 'none',
    isolationTier: cleanUrl ? 'microvm_worker_unprobed' : 'isolation_blocked',
    bwrapAvailable: false,
    kvmAvailable: false,
    runscAvailable: false,
    egressTlsMitmEnabled: false,
  };

  const requestJson = async (method, reqPath, bodyObj = null) => {
    if (!cleanUrl) {
      const err = new Error('SANDBOX_WORKER_URL is not configured.');
      err.code = 'ISOLATION_UNAVAILABLE';
      throw err;
    }
    const bodyStr = bodyObj ? JSON.stringify(bodyObj) : '';
    const sig = signWorkerRequest({
      method,
      requestPath: reqPath,
      body: bodyStr,
      secret: cleanSecret,
    });
    const headers = {
      ...(bodyObj ? { 'Content-Type': 'application/json' } : {}),
      ...(cleanSecret ? { Authorization: `Bearer ${cleanSecret}` } : {}),
      ...(sig.signature ? { 'X-Sandbox-Timestamp': sig.timestamp, 'X-Sandbox-Signature': sig.signature } : {}),
    };
    const resp = await fetchImpl(`${cleanUrl}${reqPath}`, {
      method,
      headers,
      ...(bodyObj ? { body: bodyStr } : {}),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const err = new Error(data?.error || `MicroVM Worker HTTP ${resp.status}`);
      err.status = resp.status;
      err.code = data?.code || (resp.status === 503 ? 'ISOLATION_UNAVAILABLE' : 'WORKER_ERROR');
      throw err;
    }
    return data;
  };

  const probeHealth = async () => {
    if (!cleanUrl) return lastHealth;
    try {
      const resp = await fetchImpl(`${cleanUrl}/healthz`, { method: 'GET' });
      const data = await resp.json().catch(() => ({}));
      if (data && typeof data === 'object') {
        lastHealth = {
          ...lastHealth,
          ...data,
          ok: Boolean(resp.ok && data.ok),
          ready: Boolean(resp.ok && data.ready),
        };
      }
    } catch (err) {
      lastHealth = {
        ...lastHealth,
        ok: false,
        ready: false,
        error: String(err?.message || 'Worker health probe failed'),
      };
    }
    return lastHealth;
  };

  const getIsolationStatus = () => {
    const fallbackCaps = sandboxRuntimeFallback?.getIsolationCapabilities?.() || {};
    return {
      isolationTier: lastHealth.ready
        ? (lastHealth.isolationTier || 'microvm_gvisor')
        : (fallbackCaps.isolationTier || 'isolation_blocked'),
      microVmWorkerAvailable: Boolean(cleanUrl && lastHealth.ready),
      microVmDriver: lastHealth.driver || 'none',
      kvmAvailable: Boolean(lastHealth.kvmAvailable),
      runscAvailable: Boolean(lastHealth.runscAvailable),
      bwrapAvailable: Boolean(lastHealth.bwrapAvailable || fallbackCaps.bwrapAvailable),
      requireIsolation: Boolean(fallbackCaps.requireIsolation ?? true),
      allowUnisolatedDev: Boolean(fallbackCaps.allowUnisolatedDev ?? false),
      defaultNetworkPolicy: 'offline',
      snapshotFormat: 'tar.gz',
      workerUrl: cleanUrl,
    };
  };

  const buildWsHeadersAndUrl = reqPath => {
    const wsBase = cleanUrl.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    const sig = signWorkerRequest({
      method: 'GET',
      requestPath: reqPath,
      body: '',
      secret: cleanSecret,
    });
    return {
      url: `${wsBase}${reqPath}`,
      headers: {
        ...(cleanSecret ? { Authorization: `Bearer ${cleanSecret}` } : {}),
        ...(sig.signature ? { 'X-Sandbox-Timestamp': sig.timestamp, 'X-Sandbox-Signature': sig.signature } : {}),
      },
    };
  };

  const openTenantBrowserCdp = async ({
    workspaceId = 'default',
    sessionId = '',
    allowLoopbackForTest = false,
  } = {}) => {
    const id = normalizeWorkspaceId(workspaceId);
    const opened = await requestJson('POST', `/v1/vms/${encodeURIComponent(id)}/browser/open`, {
      sessionId,
      allowLoopbackForTest: Boolean(allowLoopbackForTest),
    });
    const { url: wsUrl, headers } = buildWsHeadersAndUrl(opened.cdpWsPath);
    const ws = new WebSocketImpl(wsUrl, { headers });
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('MicroVM CDP WebSocket connect timeout')), 8000);
      ws.once('open', () => {
        clearTimeout(t);
        resolve();
      });
      ws.once('error', err => {
        clearTimeout(t);
        reject(err);
      });
    });

    let seq = 0;
    const pending = new Map();
    const eventListeners = new Set();

    const rejectAll = msg => {
      for (const p of pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error(msg));
      }
      pending.clear();
    };
    ws.on('close', () => rejectAll('MicroVM CDP bridge closed'));
    ws.on('message', raw => {
      let msg;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(msg.error.message || 'MicroVM CDP error'));
        else p.resolve(msg.result);
      } else if (msg.method) {
        for (const l of eventListeners) {
          try { l(msg); } catch {}
        }
      }
    });

    const send = (method, params = {}, cdpSessionId = undefined) =>
      new Promise((resolve, reject) => {
        if (ws.readyState !== WebSocketImpl.OPEN) {
          reject(new Error(`MicroVM CDP WebSocket closed calling ${method}`));
          return;
        }
        seq += 1;
        const id = seq;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`MicroVM CDP timeout calling ${method}`));
        }, 15000);
        pending.set(id, { resolve, reject, timer });
        ws.send(JSON.stringify({ id, method, params, ...(cdpSessionId ? { sessionId: cdpSessionId } : {}) }));
      });

    const isAlive = () => ws.readyState === WebSocketImpl.OPEN;
    const close = async () => {
      rejectAll('MicroVM browser closed');
      try { ws.close(); } catch {}
      await requestJson('POST', `/v1/vms/${encodeURIComponent(id)}/browser/close`, { token: opened.token }).catch(() => {});
    };

    return {
      send,
      eventListeners,
      close,
      isAlive,
      userDataDir: `/workspace/.browser-profile/${opened.sessionId}`,
      proxyUrl: 'microvm://egress-proxy',
      isolatedInMicroVm: true,
      isolationTier: opened.isolationTier || lastHealth.isolationTier,
      browserIsolationMode: opened.browserIsolationMode || 'microvm_per_tenant',
      sessionId: opened.sessionId,
    };
  };

  const spawnStdioMcp = async ({
    workspaceId = 'default',
    command,
    args = [],
    envVars = {},
    allowNetwork = false,
  } = {}) => {
    const id = normalizeWorkspaceId(workspaceId);
    const reqPath = `/v1/vms/${encodeURIComponent(id)}/mcp/stdio`;
    const { url: wsUrl, headers } = buildWsHeadersAndUrl(reqPath);
    const ws = new WebSocketImpl(wsUrl, { headers });

    const emitter = new EventEmitter();
    emitter.stdout = new EventEmitter();
    emitter.stderr = new EventEmitter();
    emitter.exitCode = null;
    emitter.killed = false;
    emitter.pid = 0;
    emitter.isolationTier = lastHealth.isolationTier || 'microvm_gvisor';
    emitter.stdin = {
      destroyed: false,
      write(chunk) {
        if (ws.readyState === WebSocketImpl.OPEN) {
          ws.send(JSON.stringify({ type: 'stdin', data: String(chunk || '') }));
        }
        return true;
      },
    };
    emitter.kill = () => {
      emitter.killed = true;
      emitter.stdin.destroyed = true;
      try {
        if (ws.readyState === WebSocketImpl.OPEN) {
          ws.send(JSON.stringify({ type: 'kill' }));
          ws.close();
        }
      } catch {}
    };

    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('MicroVM stdio MCP connect timeout')), 8000);
      ws.once('open', () => {
        ws.send(JSON.stringify({ type: 'spawn', command, args, envVars, allowNetwork }));
      });
      const onMsg = raw => {
        let msg;
        try { msg = JSON.parse(String(raw)); } catch { return; }
        if (msg.type === 'ready') {
          clearTimeout(t);
          emitter.pid = Number(msg.pid || 0);
          emitter.isolationTier = msg.isolationTier || emitter.isolationTier;
          resolve();
        } else if (msg.type === 'stdout') {
          emitter.stdout.emit('data', Buffer.from(String(msg.data || ''), 'utf8'));
        } else if (msg.type === 'stderr') {
          emitter.stderr.emit('data', Buffer.from(String(msg.data || ''), 'utf8'));
        } else if (msg.type === 'error') {
          clearTimeout(t);
          const err = new Error(msg.error || 'MicroVM stdio MCP error');
          emitter.emit('error', err);
          reject(err);
        } else if (msg.type === 'exit') {
          emitter.exitCode = typeof msg.code === 'number' ? msg.code : -1;
          emitter.stdin.destroyed = true;
          emitter.emit('close', emitter.exitCode);
        }
      };
      ws.on('message', onMsg);
      ws.once('error', err => {
        clearTimeout(t);
        emitter.emit('error', err);
        reject(err);
      });
      ws.once('close', () => {
        if (emitter.exitCode === null) {
          emitter.exitCode = -1;
          emitter.stdin.destroyed = true;
          emitter.emit('close', -1);
        }
      });
    });

    return emitter;
  };

  return {
    type: 'microvm_worker',
    isAvailable: () => Boolean(cleanUrl),
    probeHealth,
    getIsolationStatus,
    setWorkspaceNetworkPolicy: (workspaceId, policy) =>
      requestJson('POST', `/v1/vms/${encodeURIComponent(normalizeWorkspaceId(workspaceId))}/network-policy`, {
        policy: normalizeNetworkPolicy(policy),
      }),
    runCode: (workspaceId, language, args = {}) =>
      requestJson('POST', `/v1/vms/${encodeURIComponent(normalizeWorkspaceId(workspaceId))}/run`, {
        language,
        ...args,
      }),
    executeVmTool: (toolName, args = {}, opts = {}) =>
      requestJson('POST', `/v1/vms/${encodeURIComponent(normalizeWorkspaceId(opts?.workspaceId || 'default'))}/vm-tool`, {
        toolName,
        args,
        opts,
      }),
    hibernate: (workspaceId, opts = {}) =>
      requestJson('POST', `/v1/vms/${encodeURIComponent(normalizeWorkspaceId(workspaceId))}/hibernate`, opts),
    openTenantBrowserCdp,
    spawnStdioMcp,
  };
}
