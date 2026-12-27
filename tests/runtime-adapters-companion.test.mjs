import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';

import {
  selectSandboxRuntimeAdapter,
  createDockerSandboxAdapter,
  createCloudflareContainerAdapter,
  createCompanionNodeManager,
} from '../server-runtime-adapters.mjs';
import { createExpressSandboxRuntime } from '../server-sandbox.mjs';
import { createCompanionDaemonRpcHandler } from '../bin/companion-node.mjs';
import { createLocalNodeLease } from '../web/lib/duet-core.mjs';

test('selectSandboxRuntimeAdapter routes Free-tier Workers to CompanionNodeRuntime when leased WS is connected', () => {
  const activeLeaseNode = createLocalNodeLease({
    nodeId: 'node-laptop-1',
    nodeName: 'MacBook',
    platform: 'darwin',
  });

  const freeTierAuto = selectSandboxRuntimeAdapter({
    companionNodeStatus: { node: activeLeaseNode },
    hasCompanionConnection: true,
    hasCloudflareSandbox: false,
    hasDockerOrLocalServer: false,
    isAutonomous: true,
  });
  assert.equal(freeTierAuto.adapter, 'companion_node');
  assert.equal(freeTierAuto.reason, 'free_tier_autonomous_companion_tunnel');

  const paidContainer = selectSandboxRuntimeAdapter({
    companionNodeStatus: { node: activeLeaseNode },
    hasCompanionConnection: true,
    hasCloudflareSandbox: true,
    hasDockerOrLocalServer: false,
    isAutonomous: true,
  });
  assert.equal(paidContainer.adapter, 'cloudflare_container');

  const revokedLeaseNode = { ...activeLeaseNode, status: 'revoked' };
  const expiredFallback = selectSandboxRuntimeAdapter({
    companionNodeStatus: { node: revokedLeaseNode },
    hasCompanionConnection: true,
    hasCloudflareSandbox: false,
    hasDockerOrLocalServer: true,
  });
  assert.equal(expiredFallback.adapter, 'docker_local');

  // Container runtime takes priority over optional Companion Node unless explicitly preferred
  const containerOverCompanion = selectSandboxRuntimeAdapter({
    companionNodeStatus: { node: activeLeaseNode },
    hasCompanionConnection: true,
    hasCloudflareSandbox: false,
    hasDockerOrLocalServer: true,
    isAutonomous: false,
  });
  assert.equal(containerOverCompanion.adapter, 'docker_local');

  const preferredCompanion = selectSandboxRuntimeAdapter({
    preferred: 'companion_node',
    companionNodeStatus: { node: activeLeaseNode },
    hasCompanionConnection: true,
    hasCloudflareSandbox: false,
    hasDockerOrLocalServer: true,
  });
  assert.equal(preferredCompanion.adapter, 'companion_node');
});

test('createDockerSandboxAdapter executes via Docker CLI when image is configured', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-docker-adp-'));
  try {
    const sbx = createExpressSandboxRuntime({
      baseDir: path.join(tmpDir, 'ws'),
      snapshotsDir: path.join(tmpDir, 'snaps'),
    });
    const spawnedCalls = [];
    const spawnImpl = (bin, args) => {
      spawnedCalls.push({ bin, args });
      const ev = new EventEmitter();
      ev.stdout = new EventEmitter();
      ev.stderr = new EventEmitter();
      ev.kill = () => {};
      queueMicrotask(() => {
        ev.stdout.emit('data', Buffer.from('docker-py-ok\n'));
        ev.emit('close', 0);
      });
      return ev;
    };
    const dockerAdapter = createDockerSandboxAdapter({
      sandboxRuntime: sbx,
      dockerImage: 'aikb-sandbox:latest',
      spawnImpl,
    });

    const out = await dockerAdapter.runCode('study1', 'python', { code: 'print("ok")' });
    assert.equal(out.ok, true);
    assert.equal(out.runtime, 'docker_sandbox');
    assert.equal(out.isolationTier, 'docker_persistent');
    assert.equal(out.networkPolicy, 'offline');
    assert.match(out.stdout, /docker-py-ok/);
    // First spawn starts persistent offline container, second spawn executes inside it
    assert.equal(spawnedCalls[0].bin, 'docker');
    assert.equal(spawnedCalls[0].args[0], 'run');
    assert.ok(spawnedCalls[0].args.includes('--network=none'));
    assert.ok(spawnedCalls[0].args.includes('--cap-drop=ALL'));
    assert.ok(spawnedCalls[0].args.includes('--read-only'));
    assert.equal(spawnedCalls[1].args[0], 'exec');
    assert.ok(spawnedCalls[1].args.includes('aikb-sbx-study1'));

    // Second runCode & vm_exec MUST reuse the persistent container via docker exec (NOT host fallback!)
    const out2 = await dockerAdapter.runCode('study1', 'python', { code: 'print("ok2")' });
    assert.equal(out2.ok, true);
    assert.equal(spawnedCalls[2].args[0], 'exec');

    const vmExecRes = await dockerAdapter.executeVmTool('vm_exec', { command: 'ls', args: ['.'] }, { workspaceId: 'study1' });
    assert.equal(vmExecRes.ok, true);
    assert.equal(vmExecRes.isolationTier, 'docker_persistent');
    assert.equal(spawnedCalls[3].args[0], 'exec');
    assert.ok(spawnedCalls[3].args.includes('aikb-sbx-study1'));

    // Switching networkPolicy to egress_proxy tears down old container and mounts /run/aikb-net on next run
    dockerAdapter.setWorkspaceNetworkPolicy('study1', 'egress_proxy');
    await Promise.resolve();
    const outNet = await dockerAdapter.runCode('study1', 'python', { code: 'print("net")' });
    assert.equal(outNet.ok, true);
    assert.equal(outNet.networkPolicy, 'egress_proxy');
    assert.ok(spawnedCalls.some(c => c.args[0] === 'rm' && c.args.includes('aikb-sbx-study1')));
    const netRunCall = spawnedCalls.filter(c => c.args[0] === 'run').at(-1);
    assert.ok(netRunCall.args.some(a => String(a).includes('/run/aikb-net')));

    // Isolation telemetry reports docker_persistent + tar.gz snapshot format
    const status = dockerAdapter.getIsolationStatus();
    assert.equal(status.isolationTier, 'docker_persistent');
    assert.equal(status.dockerAvailable, true);
    assert.equal(status.defaultNetworkPolicy, 'offline');
    assert.equal(status.snapshotFormat, 'tar.gz');

    // Hibernation removes persistent container and builds tar.gz snapshot
    const hib = await dockerAdapter.hibernate('study1');
    assert.equal(hib.ok, true);
    sbx.dispose();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createCloudflareContainerAdapter dispatches runCode and vm_tools over env.SANDBOX binding', async () => {
  const calls = [];
  const adapter = createCloudflareContainerAdapter({
    sandboxSecret: 'cf-sbx-secret',
    sandboxBinding: {
      async fetch(url, init) {
        calls.push({ url, init });
        const body = JSON.parse(init.body);
        if (url.endsWith('/run')) {
          return new Response(JSON.stringify({ ok: true, stdout: `ran:${body.language}`, stderr: '', durationMs: 14 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ ok: true, files: ['notes.md'] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    },
  });

  assert.equal(adapter.isAvailable(), true);
  const runRes = await adapter.runCode('default', 'python', { code: 'print(1)' });
  assert.equal(runRes.ok, true);
  assert.equal(runRes.runtime, 'cloudflare_container');
  assert.equal(runRes.stdout, 'ran:python');

  const vmRes = await adapter.executeVmTool('vm_list_files', { dirPath: '' }, { workspaceId: 'default' });
  assert.equal(vmRes.ok, true);
  assert.deepEqual(vmRes.files, ['notes.md']);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer cf-sbx-secret');
});

test('CompanionNodeManager enforces local_nodes lease, filters disallowed commands, and tunnels RPC over WS', async () => {
  let nodeRecord = createLocalNodeLease({
    nodeId: 'companion-alpha',
    nodeName: 'Workstation',
    platform: 'linux',
  });
  let heartbeats = 0;

  const manager = createCompanionNodeManager({
    getLocalNodeStatus: () => ({ node: nodeRecord }),
    recordHeartbeat: () => { heartbeats += 1; },
    defaultRpcTimeoutMs: 4000,
  });

  const sentToDaemon = [];
  const mockWs = {
    send(raw) {
      const msg = JSON.parse(raw);
      sentToDaemon.push(msg);
      if (msg.type === 'node_rpc_request') {
        queueMicrotask(() => {
          manager.handleIncomingMessage(mockWs, {
            type: 'node_rpc_response',
            rpcId: msg.rpcId,
            ok: true,
            result: { ok: true, stdout: `executed:${msg.method}`, filesCreated: [] },
          });
        });
      }
    },
    close() {},
  };

  // Mismatched nodeId must be rejected
  assert.equal(manager.handleIncomingMessage(mockWs, { type: 'node_hello', nodeId: 'wrong-node' }), true);
  assert.equal(sentToDaemon.at(-1).ok, false);

  // Matching valid lease connects cleanly
  assert.equal(manager.handleIncomingMessage(mockWs, { type: 'node_hello', nodeId: 'companion-alpha' }), true);
  assert.equal(sentToDaemon.at(-1).ok, true);
  assert.equal(manager.isAvailable(), true);
  assert.equal(heartbeats, 1);

  // Valid sandbox run completes over WS tunnel
  const codeRes = await manager.runCode('default', 'python', { code: 'print("hello")' });
  assert.equal(codeRes.ok, true);
  assert.equal(codeRes.runtime, 'companion_node');
  assert.equal(codeRes.stdout, 'executed:sandbox_run');

  // Disallowed command blocked before hitting daemon
  await assert.rejects(
    manager.invokeRpc('vm_exec', { command: 'curl', args: ['https://evil.example'] }),
    /allowlist|rejected|not allowed/i
  );

  // Revoking lease disconnects tunnel cleanly on next availability check
  nodeRecord = { ...nodeRecord, status: 'revoked' };
  assert.equal(manager.isAvailable(), false);
});

test('createCompanionDaemonRpcHandler executes isolated workspace tools and blocks profile/SSRF escapes', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-daemon-'));
  try {
    const sbx = createExpressSandboxRuntime({
      baseDir: path.join(tmpDir, 'ws'),
      snapshotsDir: path.join(tmpDir, 'snaps'),
    });
    const handler = createCompanionDaemonRpcHandler({ sandboxRuntime: sbx });

    const wRes = await handler('vm_tool', {
      workspaceId: 'study',
      toolName: 'vm_write_file',
      args: { path: 'notes/test.txt', content: 'companion-ok' },
    });
    assert.equal(wRes.ok, true);

    const rRes = await handler('vm_tool', {
      workspaceId: 'study',
      toolName: 'vm_read_file',
      args: { path: 'notes/test.txt' },
    });
    assert.equal(rRes.ok, true);
    assert.equal(rRes.content, 'companion-ok');

    const badExec = await handler('vm_tool', {
      workspaceId: 'study',
      toolName: 'vm_exec',
      args: { command: 'rm', args: ['-rf', '/'] },
    });
    assert.equal(badExec.ok, false);

    const profileBlock = await handler('vm_tool', {
      workspaceId: 'study',
      toolName: 'vm_exec',
      args: { command: 'cat', args: ['/var/lib/browser-profiles/default/Cookies'] },
    });
    assert.equal(profileBlock.ok, false);
    assert.match(profileBlock.error, /browser profile|outside workspace/i);

    await assert.rejects(
      handler('browser_extract', { url: 'http://169.254.169.254/latest/meta-data/' }),
      /blocked|metadata|link-local/i
    );

    sbx.dispose();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
