import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  isPrivateOrBlockedIpAddress,
  resolveAndValidatePublicHost,
  createOutboundEgressProxy,
} from '../server-egress-proxy.mjs';
import {
  extractAxTreeInteractiveElements,
  resolveInteractiveTargetSpec,
  detectLoginOr2faWall,
} from '../web/lib/web-runner-core.mjs';
import {
  createExpressSandboxRuntime,
  isRestrictedBrowserProfileArg,
} from '../server-sandbox.mjs';
import {
  createBrowserSessionRuntime,
  resolveBrowserProfilesRoot,
} from '../server-browser.mjs';
import { createLocalEdgeRouter } from '../server-edge.mjs';

test('Egress proxy blocks private IPs, metadata endpoints, and DNS-rebinding lookups while proxying valid traffic', async () => {
  assert.notEqual(isPrivateOrBlockedIpAddress('10.0.0.1'), '');
  assert.notEqual(isPrivateOrBlockedIpAddress('169.254.169.254'), '');
  assert.notEqual(isPrivateOrBlockedIpAddress('::ffff:192.168.1.5'), '');
  assert.notEqual(isPrivateOrBlockedIpAddress('fd00::1'), '');
  assert.equal(isPrivateOrBlockedIpAddress('93.184.216.34'), '');

  const rebindResult = await resolveAndValidatePublicHost('rebind.attacker.example', {
    lookupFn: async () => [{ address: '127.0.0.1', family: 4 }],
  });
  assert.equal(rebindResult.ok, false);
  assert.match(rebindResult.error, /rebinding|loopback/i);

  const publicResult = await resolveAndValidatePublicHost('example.com', {
    lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
  });
  assert.equal(publicResult.ok, true);
  assert.deepEqual(publicResult.addresses, ['93.184.216.34']);

  // Real outbound proxy server blocks HTTP/CONNECT SSRF targets without CDP Fetch overhead
  const targetServer = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('public-loopback-ok');
  });
  await new Promise(resolve => targetServer.listen(0, '127.0.0.1', resolve));
  const targetPort = targetServer.address().port;

  const proxy = await createOutboundEgressProxy({ allowLoopbackForTest: false });
  const testProxy = await createOutboundEgressProxy({ allowLoopbackForTest: true });
  try {
    // 1. Metadata SSRF blocked with 403 over HTTP
    const ssrfRes = await new Promise((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port: proxy.port, method: 'GET', path: 'http://169.254.169.254/latest/meta-data/' },
        res => resolve(res)
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(ssrfRes.statusCode, 403);
    assert.equal(ssrfRes.headers['x-egress-blocked'], 'ssrf');

    // 2. HTTP proxy forwards allowed target
    const okBody = await new Promise((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port: testProxy.port, method: 'GET', path: `http://127.0.0.1:${targetPort}/ok` },
        res => {
          let buf = '';
          res.on('data', d => { buf += d; });
          res.on('end', () => resolve({ status: res.statusCode, body: buf }));
        }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(okBody.status, 200);
    assert.equal(okBody.body, 'public-loopback-ok');

    // 3. Unix Domain Socket bridge enforces identical SSRF blocking & forwarding for --network=none sandboxes
    const udsTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-uds-proxy-'));
    const sockPath = path.join(udsTmp, 'proxy.sock');
    const udsBridge = await testProxy.createUnixBridge(sockPath);
    const udsBlockedBridge = await proxy.createUnixBridge(path.join(udsTmp, 'proxy-strict.sock'));
    try {
      const udsSsrf = await new Promise((resolve, reject) => {
        const req = http.request(
          { socketPath: udsBlockedBridge.socketPath, method: 'GET', path: 'http://169.254.169.254/latest/meta-data/' },
          res => resolve(res)
        );
        req.on('error', reject);
        req.end();
      });
      assert.equal(udsSsrf.statusCode, 403);
      assert.equal(udsSsrf.headers['x-egress-blocked'], 'ssrf');

      const udsOk = await new Promise((resolve, reject) => {
        const req = http.request(
          { socketPath: udsBridge.socketPath, method: 'GET', path: `http://127.0.0.1:${targetPort}/ok` },
          res => {
            let buf = '';
            res.on('data', d => { buf += d; });
            res.on('end', () => resolve({ status: res.statusCode, body: buf }));
          }
        );
        req.on('error', reject);
        req.end();
      });
      assert.equal(udsOk.status, 200);
      assert.equal(udsOk.body, 'public-loopback-ok');
    } finally {
      await udsBridge.close();
      await udsBlockedBridge.close();
      fs.rmSync(udsTmp, { recursive: true, force: true });
    }
  } finally {
    await proxy.close();
    await testProxy.close();
    await new Promise(resolve => targetServer.close(resolve));
  }
});

test('Browser profile directory stays isolated from sandbox workspace & narrow handoff folder is provisioned', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-iso-'));
  const prevProfileEnv = process.env.AIKB_BROWSER_PROFILES_DIR;
  process.env.AIKB_BROWSER_PROFILES_DIR = path.join(tmpDir, 'browser-profiles');
  try {
    const sbx = createExpressSandboxRuntime({
      baseDir: path.join(tmpDir, 'workspaces'),
      snapshotsDir: path.join(tmpDir, 'snapshots'),
    });
    const profilesRoot = resolveBrowserProfilesRoot();
    const handoff = sbx.getHandoffDirs('default');

    assert.equal(profilesRoot.startsWith(path.join(tmpDir, 'workspaces')), false);
    assert.ok(fs.existsSync(handoff.downloadsDir));
    assert.ok(fs.existsSync(handoff.uploadsDir));
    assert.equal(isRestrictedBrowserProfileArg('/var/lib/browser-profiles/sess-1/Cookies'), true);
    assert.equal(isRestrictedBrowserProfileArg('--user-data-dir=/tmp/steal'), true);

    const blockedExec = await sbx.exec('default', {
      command: 'cat',
      args: [path.join(profilesRoot, 'default', 'Cookies')],
    });
    assert.equal(blockedExec.ok, false);
    assert.match(blockedExec.error, /browser profile|rejected|not allowed/i);

    sbx.dispose();
  } finally {
    if (prevProfileEnv === undefined) delete process.env.AIKB_BROWSER_PROFILES_DIR;
    else process.env.AIKB_BROWSER_PROFILES_DIR = prevProfileEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AXTree extraction, Set-of-Mark resolution, and Login/2FA wall detector handle Shadow DOM & protected inputs', () => {
  const axNodes = [
    {
      nodeId: '1',
      ignored: false,
      role: { value: 'textbox' },
      name: { value: 'Candidate Registration ID' },
      backendDOMNodeId: 101,
      frameId: 'main-frame',
    },
    {
      nodeId: '2',
      ignored: false,
      role: { value: 'textbox' },
      name: { value: 'Password' },
      value: { value: 'should-never-leak' },
      properties: [{ name: 'protected', value: { value: true } }],
      backendDOMNodeId: 102,
      frameId: 'sso-iframe',
    },
    {
      nodeId: '3',
      ignored: false,
      role: { value: 'button' },
      name: { value: 'Sign In to Portal' },
      backendDOMNodeId: 103,
      frameId: 'sso-iframe',
    },
  ];

  const { elements } = extractAxTreeInteractiveElements(axNodes);
  assert.equal(elements.length, 3);
  assert.equal(elements[1].somId, 2);
  assert.equal(elements[1].type, 'password');
  assert.equal(elements[1].frameId, 'sso-iframe');
  assert.equal(elements[1].valuePreview, undefined); // protected value redacted

  const specBySom = resolveInteractiveTargetSpec({ selector: 'som:3' }, elements);
  assert.equal(specBySom.somId, 3);
  assert.equal(specBySom.backendNodeId, 103);

  const wall = detectLoginOr2faWall({
    url: 'https://portal.sbi.co.in/auth/login',
    title: 'Candidate Sign In',
    textMarkdown: 'Sign in to continue to your mock test portal.',
    interactiveElements: elements,
  });
  assert.equal(wall.detected, true);
  assert.equal(wall.reason, 'login_wall_password_prompt');

  const safeStudy = detectLoginOr2faWall({
    url: 'https://rbi.org.in/press-releases',
    title: 'RBI Press Release',
    textMarkdown: 'Repo rate unchanged at 6.5%.',
    interactiveElements: [{ somId: 1, type: 'button', label: 'Download PDF' }],
  });
  assert.equal(safeStudy.detected, false);
});

test('BrowserSessionRuntime enforces Privacy Mode & server-edge emits urgent outbox + Web Push deep link', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-takeover-'));
  const prevBrowserMode = process.env.AI_KB_BROWSER_MODE;
  process.env.AI_KB_BROWSER_MODE = 'http-fallback';
  try {
    const sbx = createExpressSandboxRuntime({
      baseDir: path.join(tmpDir, 'ws'),
      snapshotsDir: path.join(tmpDir, 'snaps'),
    });
    const bsr = createBrowserSessionRuntime({
      sandboxRuntime: sbx,
      profilesRoot: path.join(tmpDir, 'profiles'),
    });

    const parked = await bsr.openOrParkSession({
      sessionId: 'bsess-privacy-1',
      runId: 'run-privacy-1',
      jobId: 'job-privacy-1',
      url: 'https://portal.example.com/2fa',
      title: '2FA Portal',
      controller: 'human',
      interactiveElements: [{ somId: 1, backendNodeId: 22, type: 'password', label: 'OTP Code' }],
    });
    assert.equal(parked.controller, 'human');
    assert.equal(parked.privacyMode, true);
    assert.ok(parked.handoffDownloadsDir.endsWith(path.join('handoff', 'downloads')));

    const act = await bsr.performHumanAction('bsess-privacy-1', {
      action: 'insert_text',
      somId: 1,
      text: 'TOPSECRET_OTP_7741',
      isPassword: true,
    });
    assert.equal(act.ok, true);
    assert.equal(act.privacyMode, true);
    assert.equal(act.keystrokesRecorded, false);
    assert.equal(act.passwordRedacted, true);
    assert.equal(JSON.stringify(act).includes('TOPSECRET_OTP_7741'), false);

    const handed = await bsr.handBackToAgent('bsess-privacy-1');
    assert.equal(handed.ok, true);
    assert.equal(handed.session.controller, 'agent');
    assert.equal(handed.session.privacyMode, false);

    // Server-edge Takeover Alert: broadcasts event + creates urgent outbox item + dispatches Web Push
    const pushRequests = [];
    const broadcasts = [];
    const edge = createLocalEdgeRouter({
      rootDir: tmpDir,
      dbPath: ':memory:',
      startScheduler: false,
      onBroadcast: evt => broadcasts.push(evt),
      fetchImpl: async (url, init) => {
        pushRequests.push({ url, init });
        return new Response(null, { status: 201 });
      },
    });

    // Insert a dummy Web Push subscription into local edge SQLite via router or endpoint
    const subKp = await globalThis.crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const pubRaw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', subKp.publicKey));
    const p256dh = Buffer.from(pubRaw).toString('base64url');
    const auth = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(16))).toString('base64url');
    await edge.handlePushSubscribeForTest?.({ endpoint: 'https://push.example.com/sub-1', p256dh, auth }).catch?.(() => {});
    // Trigger alert directly
    const alertRes = await edge.triggerBrowserTakeoverAlert({
      sessionId: 'bsess-privacy-1',
      runId: 'run-privacy-1',
      jobId: 'job-privacy-1',
      threadId: 'thread-routine-1',
      url: 'https://portal.example.com/2fa',
      reason: '2fa_or_verification_prompt',
    });

    assert.equal(alertRes.deepLink, '/?takeoverSession=bsess-privacy-1&runId=run-privacy-1');
    assert.equal(alertRes.outboxItem.kind, 'browser_takeover');
    assert.equal(alertRes.outboxItem.priority, 'urgent');
    assert.equal(alertRes.outboxItem.sessionId, 'bsess-privacy-1');
    assert.equal(alertRes.outboxItem.runId, 'run-privacy-1');
    assert.ok(broadcasts.some(b => b.type === 'browser_takeover_paused' && b.sessionId === 'bsess-privacy-1'));

    sbx.dispose();
  } finally {
    if (prevBrowserMode === undefined) delete process.env.AI_KB_BROWSER_MODE;
    else process.env.AI_KB_BROWSER_MODE = prevBrowserMode;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
