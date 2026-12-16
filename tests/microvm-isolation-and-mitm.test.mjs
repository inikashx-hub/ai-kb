import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { spawn } from 'node:child_process';

import {
  createExpressSandboxRuntime,
  resolveSandboxIsolationPolicy,
} from '../server-sandbox.mjs';
import { createMicroVmWorkerAdapter } from '../server-microvm-worker.mjs';
import { createSandboxWorkerApp } from '../bin/sandbox-worker.mjs';
import {
  buildDockerContainerRunArgs,
  selectSandboxRuntimeAdapter,
} from '../server-runtime-adapters.mjs';
import { createBrowserSessionRuntime } from '../server-browser.mjs';
import { createMcpRegistry } from '../server-mcp.mjs';
import { createOutboundEgressProxy } from '../server-egress-proxy.mjs';

test('Isolation policy fails closed in production & by default, requiring explicit dev opt-in', async () => {
  const prodPolicy = resolveSandboxIsolationPolicy({
    env: { NODE_ENV: 'production', AIKB_ALLOW_UNISOLATED_DEV: '1' },
  });
  assert.equal(prodPolicy.isProduction, true);
  assert.equal(prodPolicy.requireIsolation, true);
  assert.equal(prodPolicy.allowUnisolatedDev, false);

  const defaultDevPolicy = resolveSandboxIsolationPolicy({ env: { NODE_ENV: 'development' } });
  assert.equal(defaultDevPolicy.requireIsolation, true);
  assert.equal(defaultDevPolicy.allowUnisolatedDev, false);

  const explicitDevPolicy = resolveSandboxIsolationPolicy({
    env: { NODE_ENV: 'development', AIKB_ALLOW_UNISOLATED_DEV: '1' },
  });
  assert.equal(explicitDevPolicy.requireIsolation, false);
  assert.equal(explicitDevPolicy.allowUnisolatedDev, true);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-failclosed-'));
  const prevNodeEnv = process.env.NODE_ENV;
  const prevOptIn = process.env.AIKB_ALLOW_UNISOLATED_DEV;
  try {
    // 1. Default without bwrap fails closed instead of silently dropping to unisolated_dev
    delete process.env.NODE_ENV;
    delete process.env.AIKB_ALLOW_UNISOLATED_DEV;
    const strictRuntime = createExpressSandboxRuntime({
      baseDir: path.join(tmpRoot, 'ws1'),
      snapshotsDir: path.join(tmpRoot, 'snap1'),
      bwrapBin: 'nonexistent-bwrap-bin-999',
    });
    assert.equal(strictRuntime.getIsolationCapabilities().isolationTier, 'isolation_blocked');
    const blockedRes = await strictRuntime.runCode('t1', 'python', { code: 'print(1)' });
    assert.equal(blockedRes.ok, false);
    assert.match(blockedRes.error, /fail-closed|unavailable/i);
    strictRuntime.dispose();

    // 2. Production ignores AIKB_ALLOW_UNISOLATED_DEV=1
    process.env.NODE_ENV = 'production';
    process.env.AIKB_ALLOW_UNISOLATED_DEV = '1';
    const prodRuntime = createExpressSandboxRuntime({
      baseDir: path.join(tmpRoot, 'ws2'),
      snapshotsDir: path.join(tmpRoot, 'snap2'),
      bwrapBin: 'nonexistent-bwrap-bin-999',
      allowUnisolatedDev: true,
    });
    assert.equal(prodRuntime.getIsolationCapabilities().isolationTier, 'isolation_blocked');
    assert.equal(prodRuntime.getIsolationCapabilities().allowUnisolatedDev, false);
    const prodRun = await prodRuntime.runCode('t2', 'javascript', { code: 'console.log(1)' });
    assert.equal(prodRun.ok, false);
    prodRuntime.dispose();

    // 3. Explicit dev opt-in uses 'dev_opt_in' label cleanly
    process.env.NODE_ENV = 'development';
    const optInRuntime = createExpressSandboxRuntime({
      baseDir: path.join(tmpRoot, 'ws3'),
      snapshotsDir: path.join(tmpRoot, 'snap3'),
      bwrapBin: 'nonexistent-bwrap-bin-999',
      allowUnisolatedDev: true,
    });
    assert.equal(optInRuntime.getIsolationCapabilities().isolationTier, 'dev_opt_in');
    const devRun = await optInRuntime.runCode('t3', 'javascript', { code: 'console.log(42)' });
    assert.equal(devRun.ok, true);
    assert.equal(devRun.isolationTier, 'dev_opt_in');
    optInRuntime.dispose();
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevOptIn === undefined) delete process.env.AIKB_ALLOW_UNISOLATED_DEV;
    else process.env.AIKB_ALLOW_UNISOLATED_DEV = prevOptIn;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('MicroVM worker API, gVisor container args, Bearer auth, remote execution, CDP browser mode, and stdio MCP isolation', async t => {
  const gvisorArgs = buildDockerContainerRunArgs({
    containerName: 'aikb-sbx-tenant1',
    workspaceId: 'tenant-1',
    mountSrc: '/data/workspaces/tenant-1',
    dockerImage: 'ai-kb-sandbox:latest',
    runtime: 'runsc',
  });
  assert.ok(gvisorArgs.includes('--runtime=runsc'));
  assert.ok(gvisorArgs.includes('--network=none'));
  assert.ok(gvisorArgs.includes('--cap-drop=ALL'));
  assert.ok(gvisorArgs.includes('--security-opt=no-new-privileges:true'));

  const selection = selectSandboxRuntimeAdapter({
    hasMicroVmWorker: true,
    hasDockerOrLocalServer: true,
  });
  assert.equal(selection.adapter, 'microvm_worker');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-microvm-e2e-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const prevDevOptIn = process.env.AIKB_ALLOW_UNISOLATED_DEV_SANDBOX;
  process.env.AIKB_ALLOW_UNISOLATED_DEV_SANDBOX = '1';
  t.after(() => {
    if (prevDevOptIn === undefined) delete process.env.AIKB_ALLOW_UNISOLATED_DEV_SANDBOX;
    else process.env.AIKB_ALLOW_UNISOLATED_DEV_SANDBOX = prevDevOptIn;
  });

  const workerAppInfo = createSandboxWorkerApp({
    workerSecret: 'top-secret-worker-token',
    baseDir: path.join(tmpRoot, 'worker-ws'),
    snapshotsDir: path.join(tmpRoot, 'worker-snaps'),
    driver: 'docker_gvisor',
  });
  t.after(() => workerAppInfo.sandboxRuntime.dispose());

  const workerServer = http.createServer(workerAppInfo.app);
  await new Promise(resolve => workerServer.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => workerServer.close(resolve)));
  const workerPort = workerServer.address().port;
  const workerUrl = `http://127.0.0.1:${workerPort}`;

  // Unauthenticated request rejected 401
  const unauthResp = await fetch(`${workerUrl}/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ language: 'python', code: 'print(1)' }),
  });
  assert.equal(unauthResp.status, 401);

  const workerSandbox = createExpressSandboxRuntime({
    baseDir: path.join(tmpRoot, 'host-ws'),
    snapshotsDir: path.join(tmpRoot, 'host-snaps'),
    allowUnisolatedDev: true,
  });
  t.after(() => workerSandbox.dispose());

  const adapter = createMicroVmWorkerAdapter({
    workerUrl,
    workerSecret: 'top-secret-worker-token',
    sandboxRuntimeFallback: workerSandbox,
  });
  const health = await adapter.probeHealth();
  assert.equal(health.ok, true);
  assert.equal(health.microVmWorkerAvailable, true);
  assert.equal(health.driver, 'docker_gvisor');

  // Execute code & vm tool across authenticated worker API
  const wr = await adapter.executeVmTool('vm_write_file', { path: 'hello.txt', content: 'from-microvm' }, { workspaceId: 'tenant-alpha' });
  assert.equal(wr.ok, true);
  const runRes = await adapter.runCode('tenant-alpha', 'javascript', {
    code: 'console.log(require("fs").readFileSync("hello.txt","utf8"));',
  });
  assert.equal(runRes.ok, true);
  assert.equal(runRes.runtime, 'microvm_worker');
  assert.match(runRes.stdout, /from-microvm/);

  // Per-tenant BrowserSessionRuntime configured with MicroVM worker adapter reports microvm_per_tenant mode
  const bsr = createBrowserSessionRuntime({
    sandboxRuntime: workerSandbox,
    profilesRoot: path.join(tmpRoot, 'host-profiles'),
    runtimeAdapter: adapter,
  });
  t.after(() => bsr.dispose());
  const browserIso = bsr.getBrowserIsolationStatus();
  assert.equal(browserIso.browserIsolationMode, 'microvm_per_tenant');
  assert.equal(browserIso.sharedPoolDisabled, true);

  // Stdio MCP registry: fail-closed when no adapter/runtime attached, and sandboxed via worker when adapter provides spawnStdioMcp
  const strictReg = createMcpRegistry({
    rootDir: tmpRoot,
    persistRelPath: '.data/mcp-strict.json',
  });
  t.after(() => strictReg.close());

  const mcpScript = path.join(tmpRoot, 'echo-mcp.mjs');
  fs.writeFileSync(
    mcpScript,
    `
    process.stdin.setEncoding('utf8');
    let buf = '';
    process.stdin.on('data', chunk => {
      buf += chunk;
      const lines = buf.split(/\\r?\\n/);
      buf = lines.pop() || '';
      for (const ln of lines) {
        if (!ln.trim()) continue;
        const msg = JSON.parse(ln);
        if (msg.method === 'initialize') {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-03-26' } }) + '\\n');
        } else if (msg.method === 'tools/list') {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'vm_ping', inputSchema: { type: 'object', properties: {} } }] } }) + '\\n');
        } else if (msg.method === 'resources/list') {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { resources: [] } }) + '\\n');
        } else if (msg.method === 'tools/call') {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'pong-inside-microvm' }] } }) + '\\n');
        }
      }
    });
    `,
    'utf8'
  );

  const blockedStdio = await strictReg.upsertConnector({
    name: 'Blocked Host Stdio',
    transport: 'stdio',
    command: 'node',
    args: [mcpScript],
  });
  assert.match(blockedStdio.discoveryError, /ISOLATION_UNAVAILABLE|blocked|fail-closed/i);

  const stdioAdapter = {
    ...adapter,
    getIsolationStatus: () => ({
      ...adapter.getIsolationStatus(),
      isolationTier: 'microvm_gvisor',
    }),
    spawnStdioMcp: async ({ command, args }) => {
      const child = spawn(command, args, { shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
      child.isolationTier = 'microvm_gvisor';
      return child;
    },
  };

  const vmReg = createMcpRegistry({
    rootDir: tmpRoot,
    persistRelPath: '.data/mcp-vm.json',
    sandboxAdapter: stdioAdapter,
    workspaceId: 'tenant-alpha',
  });
  t.after(() => vmReg.close());

  const vmStdio = await vmReg.upsertConnector({
    name: 'MicroVM Isolated Stdio',
    transport: 'stdio',
    command: 'node',
    args: [mcpScript],
  });
  assert.equal(vmStdio.discoveryError, '');
  assert.equal(vmStdio.connector.status, 'connected');
  const pool = vmReg.getPoolStatus(vmStdio.connector.id);
  assert.equal(pool.connectors[0].isolationTier, 'microvm_gvisor');

  const toolCall = await vmReg.executeTool(vmStdio.connector.id, 'vm_ping', {});
  assert.equal(toolCall.content[0].text, 'pong-inside-microvm');
});

test('Egress proxy performs MITM TLS interception with ephemeral CA and blocks secrets inside encrypted HTTPS requests', async t => {
  const upstreamReceived = [];
  const { createEphemeralMitmAuthority } = await import('../server-egress-proxy.mjs');
  const upstreamAuth = createEphemeralMitmAuthority();
  const upstreamLeaf = upstreamAuth.getLeafCert('127.0.0.1');

  const upstreamHttps = https.createServer(
    { key: upstreamLeaf.keyPem, cert: upstreamLeaf.certPem },
    (req, res) => {
      let body = '';
      req.on('data', d => { body += d.toString('utf8'); });
      req.on('end', () => {
        upstreamReceived.push({ url: req.url, body });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ received: body }));
      });
    }
  );
  await new Promise(resolve => upstreamHttps.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    try { upstreamHttps.closeAllConnections?.(); } catch {}
    return new Promise(r => upstreamHttps.close(r));
  });
  const upstreamPort = upstreamHttps.address().port;

  const proxy = await createOutboundEgressProxy({
    allowLoopbackForTest: true,
    enableTlsMitm: true,
  });
  t.after(() => proxy.close());

  assert.ok(proxy.enableTlsMitm);
  assert.ok(proxy.caCertPem.includes('BEGIN CERTIFICATE'));
  assert.ok(proxy.caSpkiSha256.length > 20);
  const caX509 = new crypto.X509Certificate(proxy.caCertPem);
  assert.equal(caX509.ca, true);
  assert.match(new crypto.X509Certificate(upstreamLeaf.certPem).subjectAltName || '', /IP Address:127\.0\.0\.1/);
  assert.match(new crypto.X509Certificate(upstreamAuth.getLeafCert('api.example.com').certPem).subjectAltName || '', /DNS:api\.example\.com/);

  const sendHttpsThroughConnect = ({ targetHost = '127.0.0.1', hostHeader = `127.0.0.1:${upstreamPort}`, bodyStr = '' }) =>
    new Promise((resolve, reject) => {
      const connectReq = http.request({
        host: '127.0.0.1',
        port: proxy.port,
        method: 'CONNECT',
        path: `${targetHost}:${upstreamPort}`,
      });
      connectReq.on('connect', (res, socket) => {
        if (res.statusCode !== 200) {
          socket.destroy();
          resolve({ connectStatus: res.statusCode });
          return;
        }
        const ts = tls.connect(
          {
            host: targetHost,
            socket,
            ca: proxy.caCertPem,
            servername: netIsIp(targetHost) ? undefined : targetHost,
            ALPNProtocols: ['http/1.1'],
          },
          () => {
            if (!ts.authorized) {
              ts.destroy();
              reject(new Error(`MITM TLS not authorized: ${ts.authorizationError}`));
              return;
            }
            const bodyBuf = Buffer.from(String(bodyStr || ''), 'utf8');
            const reqText =
              `POST /api/upload HTTP/1.1\r\n` +
              `Host: ${hostHeader}\r\n` +
              `Content-Type: text/plain\r\n` +
              `Content-Length: ${bodyBuf.byteLength}\r\n` +
              `Connection: close\r\n\r\n`;
            ts.write(reqText);
            if (bodyBuf.byteLength > 0) ts.write(bodyBuf);
          }
        );
        const chunks = [];
        ts.on('data', d => chunks.push(d));
        ts.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          const sepIdx = raw.indexOf('\r\n\r\n');
          const headPart = sepIdx >= 0 ? raw.slice(0, sepIdx) : raw;
          let bodyPart = sepIdx >= 0 ? raw.slice(sepIdx + 4) : '';
          const headLines = headPart.split('\r\n');
          const statusMatch = /^HTTP\/1\.[01]\s+(\d+)/.exec(headLines[0] || '');
          const status = statusMatch ? Number(statusMatch[1]) : 0;
          const headers = {};
          for (const ln of headLines.slice(1)) {
            const idx = ln.indexOf(':');
            if (idx > 0) headers[ln.slice(0, idx).trim().toLowerCase()] = ln.slice(idx + 1).trim();
          }
          if (String(headers['transfer-encoding'] || '').toLowerCase().includes('chunked')) {
            let decoded = '';
            let rest = bodyPart;
            while (rest.length > 0) {
              const crlf = rest.indexOf('\r\n');
              if (crlf < 0) break;
              const size = parseInt(rest.slice(0, crlf).trim(), 16);
              if (!Number.isFinite(size) || size <= 0) break;
              decoded += rest.slice(crlf + 2, crlf + 2 + size);
              rest = rest.slice(crlf + 2 + size + 2);
            }
            bodyPart = decoded;
          }
          resolve({ status, headers, body: bodyPart });
        });
        ts.on('error', reject);
      });
      connectReq.on('error', reject);
      connectReq.end();
    });

  // Clean encrypted HTTPS traffic succeeds & gets inspected
  const cleanResp = await sendHttpsThroughConnect({ bodyStr: 'normal-study-notes-payload' });
  assert.equal(cleanResp.status, 200);
  assert.equal(JSON.parse(cleanResp.body).received, 'normal-study-notes-payload');
  assert.equal(proxy.getStats().tlsInspectedRequests, 1);

  // Encrypted HTTPS secret exfiltration is blocked by wire-level DLP inside the MITM tunnel
  const exfilSecret = 'AIzaSyD-1234567890ABCDEFGHIJKLMNOPQRSTUV';
  const leakResp = await sendHttpsThroughConnect({ bodyStr: `stolen_key=${exfilSecret}` });
  assert.equal(leakResp.status, 403);
  assert.equal(leakResp.headers['x-egress-blocked'], 'dlp');
  assert.equal(proxy.getStats().dlpBlockedRequests >= 1, true);
  // Confirm upstream HTTPS server never received the secret
  assert.equal(upstreamReceived.some(r => r.body.includes(exfilSecret)), false);

  // Host header fronting mismatch inside TLS tunnel is blocked
  const frontingResp = await sendHttpsThroughConnect({
    hostHeader: 'evil-fronted.example.com',
    bodyStr: 'hello',
  });
  assert.equal(frontingResp.status, 403);
  assert.equal(frontingResp.headers['x-egress-blocked'], 'domain-fronting');
});

function netIsIp(s) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(s) || s.includes(':');
}
