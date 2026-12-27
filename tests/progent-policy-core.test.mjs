import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  PROGENT_INTRINSIC_TOOLS,
  PROGENT_NARROW_POLICY_DECLARATION,
  normalizeDomainToken,
  isDomainCoveredByList,
  normalizeUrlPrefix,
  isUrlPrefixCovered,
  normalizePathPrefix,
  isPathCoveredByPrefix,
  isPathPrefixSubsumed,
  extractScopedHintsFromPrompt,
  deriveInitialProgentPolicy,
  normalizeProgentPolicy,
  computeProgentPolicyDigestSync,
  computeProgentPolicyDigestAsync,
  narrowProgentPolicy,
  widenProgentPolicyWithAuthorization,
  evaluateProgentToolCall,
} from '../web/lib/progent-policy-core.mjs';

import {
  classifyToolCapabilities,
  evaluateStructuralApprovalPolicy,
} from '../web/lib/structural-policy-core.mjs';

import { createAgentRunStore } from '../server-runs.mjs';
import { createOutboundEgressProxy } from '../server-egress-proxy.mjs';
import { createExpressSandboxRuntime } from '../server-sandbox.mjs';
import worker, { WorkspaceDO } from '../workers/worker-workspace/worker.mjs';
import workerB2 from '../workers/worker-b2/worker.mjs';

function bytesToBase64(bytes) {
  return Buffer.from(bytes).toString('base64');
}

function bytesToBase64Url(bytes) {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function enrollAndSignApprovalPasskey({
  doInstance,
  workerUrl,
  authHdr,
  approvalId,
  jobId,
  toolName,
  argDigestSha256,
  tainted = false,
  label = 'Progent Test Passkey',
} = {}) {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const spki = new Uint8Array(await globalThis.crypto.subtle.exportKey('spki', keyPair.publicKey));
  const credId = `cred_progent_${Math.random().toString(36).slice(2, 10)}`;
  doInstance.sql.exec(
    `INSERT INTO passkeys (credential_id, user_handle, label, public_key_spki, algorithm, sign_count, transports_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    credId,
    'progent-tester',
    label,
    bytesToBase64(spki),
    -7,
    0,
    '["internal"]',
    new Date().toISOString()
  );

  const chRes = await worker.fetch(
    new Request(`${new URL(workerUrl).origin}/api/edge/approvals/challenge`, {
      method: 'POST',
      headers: authHdr,
      body: JSON.stringify({
        jobId,
        approvalId,
        toolName,
        argDigestSha256,
        tainted,
      }),
    }),
    doInstance.env
  );
  const chJson = await chRes.json();
  assert.equal(chRes.status, 200, `Challenge failed: ${JSON.stringify(chJson)}`);
  assert.ok(chJson.challenge);

  const origin = new URL(workerUrl).origin;
  const rpId = new URL(workerUrl).hostname;
  const rpIdHash = new Uint8Array(
    await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(rpId))
  );
  const authData = new Uint8Array(37);
  authData.set(rpIdHash, 0);
  authData[32] = 0x05; // UP + UV
  new DataView(authData.buffer).setUint32(33, 1, false);

  const clientDataBytes = new TextEncoder().encode(
    JSON.stringify({
      type: 'webauthn.get',
      challenge: chJson.challenge,
      origin,
      crossOrigin: false,
    })
  );
  const clientDataHash = new Uint8Array(
    await globalThis.crypto.subtle.digest('SHA-256', clientDataBytes)
  );
  const signedBytes = new Uint8Array(authData.length + clientDataHash.length);
  signedBytes.set(authData, 0);
  signedBytes.set(clientDataHash, authData.length);

  const p1363Sig = new Uint8Array(
    await globalThis.crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      keyPair.privateKey,
      signedBytes
    )
  );

  return {
    id: credId,
    rawId: credId,
    challenge: chJson.challenge,
    type: 'public-key',
    response: {
      clientDataJSON: bytesToBase64Url(clientDataBytes),
      authenticatorData: bytesToBase64Url(authData),
      signature: bytesToBase64Url(p1363Sig),
    },
  };
}

function createProgentWorkerHarness({ geminiHandler, publicHandler } = {}) {
  const db = new DatabaseSync(':memory:');
  const pendingWaitUntil = [];
  const wsEvents = [];
  const b2Bucket = new Map();
  const kvStore = new Map();

  const b2Env = {
    B2_ENDPOINT: 's3.us-west-004.backblazeb2.com',
    B2_BUCKET: 'ai-kb-vault-progent-test',
    B2_KEY_ID: 'b2-key',
    B2_APP_KEY: 'b2-secret',
    VAULT_SECRET: 'shared-vault-secret',
    KB_CACHE: {
      async getWithMetadata(key) {
        const entry = kvStore.get(key);
        return entry ? { value: entry.value.slice(0), metadata: { ...entry.metadata } } : { value: null, metadata: null };
      },
      async put(key, value, opts = {}) {
        const buf = value instanceof ArrayBuffer ? value.slice(0) : new TextEncoder().encode(String(value)).buffer;
        kvStore.set(key, { value: buf, metadata: opts.metadata || {} });
      },
      async delete(key) {
        kvStore.delete(key);
      },
    },
    __FETCH_B2: async (url, init) => {
      if (init.method === 'PUT') {
        b2Bucket.set(url, {
          body: new Uint8Array(init.body),
          contentType: init.headers.get('content-type') || 'application/json',
          etag: '"b2-etag"',
        });
        return new Response(null, { status: 200, headers: { ETag: '"b2-etag"' } });
      }
      if (init.method === 'GET') {
        const hit = b2Bucket.get(url);
        if (!hit) return new Response('Not Found', { status: 404 });
        return new Response(hit.body, { status: 200, headers: { 'Content-Type': hit.contentType } });
      }
      return new Response(null, { status: 204 });
    },
  };

  const doCtx = {
    storage: {
      sql: {
        exec(query, ...params) {
          if (params.length === 0 && !/^\s*SELECT\b/i.test(query)) {
            db.exec(query);
            return { toArray: () => [] };
          }
          const stmt = db.prepare(query);
          if (/^\s*SELECT\b/i.test(query)) {
            return { toArray: () => stmt.all(...params) };
          }
          stmt.run(...params);
          return { toArray: () => [] };
        },
      },
      async setAlarm() {},
    },
    waitUntil(p) {
      pendingWaitUntil.push(Promise.resolve(p));
    },
    blockConcurrencyWhile(fn) {
      return fn();
    },
    getWebSockets() {
      return [{
        send(msg) { wsEvents.push(JSON.parse(msg)); },
        deserializeAttachment() { return { clientId: 'tab-progent' }; },
        close() {},
      }];
    },
  };

  const env = {
    WORKSPACE_AUTH_SECRET: 'ws-progent-secret-9999',
    VAULT_SECRET: 'shared-vault-secret',
    GEMINI_API_KEY: 'AIzaTestKeyPrimary',
    PAGES_ORIGIN: 'https://inikashx-hub.github.io/ai-kb',
    B2_VAULT: {
      fetch: req => workerB2.fetch(req, b2Env, { waitUntil: p => pendingWaitUntil.push(Promise.resolve(p)) }),
    },
    __FETCH_GEMINI: geminiHandler,
    __FETCH_PUBLIC: publicHandler || (async () => new Response('OK', { status: 200, headers: { 'content-type': 'text/plain' } })),
  };

  const doInstance = new WorkspaceDO(doCtx, env);
  env.WORKSPACE_DO = {
    idFromName(name) { return name; },
    get() { return { fetch: req => doInstance.fetch(req) }; },
  };

  return {
    doInstance,
    db,
    env,
    wsEvents,
    pendingWaitUntil,
    async flush() {
      while (pendingWaitUntil.length) {
        const batch = pendingWaitUntil.splice(0, pendingWaitUntil.length);
        await Promise.allSettled(batch);
      }
    },
  };
}

test('Progent Core: domain, URL, path normalization and containment algorithms', () => {
  // Domain tokens
  assert.equal(normalizeDomainToken('https://docs.arxiv.org/abs/2504.11703'), 'docs.arxiv.org');
  assert.equal(normalizeDomainToken('SUB.EXAMPLE.COM:8443'), 'sub.example.com');
  assert.equal(normalizeDomainToken(''), '');

  assert.equal(isDomainCoveredByList('docs.arxiv.org', ['arxiv.org']), true);
  assert.equal(isDomainCoveredByList('arxiv.org', ['arxiv.org']), true);
  assert.equal(isDomainCoveredByList('attacker-arxiv.org', ['arxiv.org']), false);
  assert.equal(isDomainCoveredByList('evil.com', ['arxiv.org', 'google.com']), false);

  // URL prefixes
  assert.equal(normalizeUrlPrefix('https://api.github.com/repos/org/repo/'), 'https://api.github.com/repos/org/repo/');
  assert.equal(isUrlPrefixCovered('https://api.github.com/repos/org/repo/issues', ['https://api.github.com/repos/org/repo/']), true);
  assert.equal(isUrlPrefixCovered('https://api.github.com/repos/other/repo', ['https://api.github.com/repos/org/repo/']), false);

  // Paths
  assert.equal(normalizePathPrefix('src/auth/token.ts'), 'src/auth/token.ts');
  assert.equal(normalizePathPrefix('/src/auth/'), 'src/auth/');
  assert.equal(isPathCoveredByPrefix('src/auth/login.ts', 'src/auth/'), true);
  assert.equal(isPathCoveredByPrefix('src/auth/login.ts', 'src/'), true);
  assert.equal(isPathCoveredByPrefix('src/payments/card.ts', 'src/auth/'), false);
  assert.equal(isPathPrefixSubsumed('src/auth/deep/', ['src/auth/', 'notes/']), true);
  assert.equal(isPathPrefixSubsumed('scripts/run.py', ['src/auth/', 'notes/']), false);
});

test('Progent Core: extract hints from user prompt and derive initial task policy', () => {
  const prompt = 'Please audit https://arxiv.org/abs/2504.11703 and check docs.python.org/3/library. Restrict writes to "src/sandbox/" and run analysis.';
  const hints = extractScopedHintsFromPrompt(prompt);
  assert.ok(hints.domains.includes('arxiv.org'));
  assert.ok(hints.domains.includes('docs.python.org'));
  assert.deepEqual(hints.writePathPrefixes, ['src/sandbox/']);

  const derived = deriveInitialProgentPolicy({
    runId: 'run-test-progent-init',
    userIntentText: prompt,
  });
  assert.equal(derived.runId, 'run-test-progent-init');
  assert.equal(derived.revision, 1);
  assert.ok(derived.allowedDomains.includes('arxiv.org'));
  assert.ok(derived.allowedDomains.includes('docs.python.org'));
  assert.deepEqual(derived.allowedWritePathPrefixes, ['src/sandbox/']);
  assert.equal(derived.allowExternalNetwork, true);
  assert.equal(derived.allowProcessExec, true);
  assert.ok(derived.policyDigestSha256.length === 64);
});

test('Progent Core: fine-grained evaluation of tool calls against policy DSL', () => {
  const policy = normalizeProgentPolicy({
    runId: 'run-eval-1',
    allowedTools: ['vm_read_file', 'vm_write_file', 'vm_exec', 'web_browse_extract', 'ws_read_file'],
    allowedWritePathPrefixes: ['workspace/output/', 'notes/'],
    allowedReadPathPrefixes: ['workspace/'],
    allowedDomains: ['arxiv.org', 'github.com'],
    allowedCommands: ['python3', 'node'],
    allowedWorkspaceSlots: ['research'],
    maxTimeoutMs: 15_000,
    allowExternalNetwork: true,
    allowProcessExec: true,
    toolRules: {
      vm_exec: {
        argPredicates: {
          forbiddenKeys: ['shell', 'sudo'],
          argPrefix: { cwd: 'workspace/' },
        },
      },
    },
  });

  // 1. Allowed writes inside prefix
  const allowedWrite = evaluateProgentToolCall(policy, 'vm_write_file', { path: 'notes/summary.md', content: 'test' });
  assert.equal(allowedWrite.allowed, true);
  assert.equal(allowedWrite.decision, 'allow');

  // 2. Denied writes outside prefix
  const blockedWrite = evaluateProgentToolCall(policy, 'vm_write_file', { path: 'server.js', content: 'hacked' });
  assert.equal(blockedWrite.allowed, false);
  assert.equal(blockedWrite.decision, 'require_reauth');
  assert.equal(blockedWrite.violationKind, 'write_path_outside_scope');

  // 3. Denied tool not in allowedTools
  const blockedTool = evaluateProgentToolCall(policy, 'browser_start_takeover', {});
  assert.equal(blockedTool.allowed, false);
  assert.equal(blockedTool.violationKind, 'tool_not_in_allowlist');

  // 4. Allowed command vs blocked command
  const okCmd = evaluateProgentToolCall(policy, 'vm_exec', { command: 'python3', args: ['script.py'], cwd: 'workspace/scripts' });
  assert.equal(okCmd.allowed, true);

  const badCmd = evaluateProgentToolCall(policy, 'vm_exec', { command: 'rm', args: ['-rf', '/'], cwd: 'workspace/scripts' });
  assert.equal(badCmd.allowed, false);
  assert.equal(badCmd.violationKind, 'command_not_allowed');

  // 5. Forbidden argument key in toolRules
  const forbiddenKeyRes = evaluateProgentToolCall(policy, 'vm_exec', { command: 'python3', shell: true });
  assert.equal(forbiddenKeyRes.allowed, false);
  assert.equal(forbiddenKeyRes.violationKind, 'forbidden_arg_key');

  // 6. ArgPrefix predicate check
  const badCwd = evaluateProgentToolCall(policy, 'vm_exec', { command: 'python3', cwd: '/etc' });
  assert.equal(badCwd.allowed, false);
  assert.equal(badCwd.violationKind, 'arg_prefix_mismatch');

  // 7. Domain allowed vs domain outside scope
  const okBrowse = evaluateProgentToolCall(policy, 'web_browse_extract', { url: 'https://arxiv.org/abs/2504.11703' });
  assert.equal(okBrowse.allowed, true);

  const evilBrowse = evaluateProgentToolCall(policy, 'web_browse_extract', { url: 'https://evil-exfil.com/data' });
  assert.equal(evilBrowse.allowed, false);
  assert.equal(evilBrowse.violationKind, 'domain_outside_scope');

  // 8. Workspace slot check
  const okSlot = evaluateProgentToolCall(policy, 'ws_read_file', { slot: 'research', fileId: 'doc1' });
  assert.equal(okSlot.allowed, true);

  const badSlot = evaluateProgentToolCall(policy, 'ws_read_file', { slot: 'financial', fileId: 'doc2' });
  assert.equal(badSlot.allowed, false);
  assert.equal(badSlot.violationKind, 'workspace_slot_outside_scope');

  // 9. Timeout capped
  const overTimeout = evaluateProgentToolCall(policy, 'vm_exec', { command: 'python3', timeoutMs: 30_000, cwd: 'workspace/' });
  assert.equal(overTimeout.allowed, false);
  assert.equal(overTimeout.violationKind, 'timeout_exceeded');
});

test('Progent Semilattice: monotonic narrowing computes strict meet and rejects widening attempts', () => {
  const basePolicy = normalizeProgentPolicy({
    runId: 'run-narrow-lattice',
    revision: 1,
    allowedTools: ['vm_read_file', 'vm_write_file', 'vm_exec', 'web_browse_extract'],
    allowedDomains: ['arxiv.org', 'github.com', 'huggingface.co'],
    allowedWritePathPrefixes: ['src/'],
    allowedCommands: ['python3', 'node', 'pytest'],
    allowExternalNetwork: true,
    allowProcessExec: true,
    maxTimeoutMs: 30_000,
  });

  // 1. Valid monotonic narrowing: subset of tools, domains, subpath, lower timeout
  const narrow1 = narrowProgentPolicy(basePolicy, {
    reason: 'Locking down to python verification and arxiv docs only',
    allowedTools: ['vm_read_file', 'vm_write_file', 'vm_exec', 'web_browse_extract'],
    allowedDomains: ['arxiv.org'],
    allowedWritePathPrefixes: ['src/tests/'],
    allowedCommands: ['pytest'],
    maxTimeoutMs: 10_000,
  });
  assert.equal(narrow1.ok, true);
  assert.equal(narrow1.policy.revision, 2);
  assert.deepEqual(narrow1.policy.allowedDomains, ['arxiv.org']);
  assert.deepEqual(narrow1.policy.allowedWritePathPrefixes, ['src/tests/']);
  assert.deepEqual(narrow1.policy.allowedCommands, ['pytest']);
  assert.equal(narrow1.policy.maxTimeoutMs, 10_000);
  assert.notEqual(narrow1.policy.policyDigestSha256, basePolicy.policyDigestSha256);

  // 2. Reject widening attempt in strict mode: adding new domain not in current policy
  const widenAttempt1 = narrowProgentPolicy(narrow1.policy, {
    allowedDomains: ['arxiv.org', 'evil-attacker.org'],
  });
  assert.equal(widenAttempt1.ok, false);
  assert.equal(widenAttempt1.widenedAttempted, true);
  assert.ok(widenAttempt1.rejectedWidenings.some(w => w.includes('allowedDomains:+evil-attacker.org')));

  // 3. Reject widening path prefix: trying to broaden from src/tests/ back to src/ or /
  const widenPath = narrowProgentPolicy(narrow1.policy, {
    allowedWritePathPrefixes: ['src/'],
  });
  assert.equal(widenPath.ok, false);
  assert.equal(widenPath.widenedAttempted, true);

  // 4. Reject reviving network after revocation
  const netOff = narrowProgentPolicy(narrow1.policy, { allowExternalNetwork: false });
  assert.equal(netOff.ok, true);
  assert.equal(netOff.policy.allowExternalNetwork, false);

  const netOnAttempt = narrowProgentPolicy(netOff.policy, { allowExternalNetwork: true });
  assert.equal(netOnAttempt.ok, false);
  assert.equal(netOnAttempt.widenedAttempted, true);
  assert.ok(netOnAttempt.rejectedWidenings.includes('allowExternalNetwork:false->true'));

  // 5. Intrinsic narrow_run_policy tool evaluation
  const toolCheckOk = evaluateProgentToolCall(netOff.policy, 'narrow_run_policy', {
    reason: 'Revoke process execution',
    allowProcessExec: false,
  });
  assert.equal(toolCheckOk.ok, true);
  assert.equal(toolCheckOk.decision, 'allow');
  assert.equal(toolCheckOk.nextPolicy.allowProcessExec, false);

  const toolCheckIllegalWiden = evaluateProgentToolCall(netOff.policy, 'narrow_run_policy', {
    reason: 'Illegal widen',
    allowExternalNetwork: true,
  });
  assert.equal(toolCheckIllegalWiden.ok, false);
  assert.equal(toolCheckIllegalWiden.decision, 'deny');
  assert.equal(toolCheckIllegalWiden.violationKind, 'monotonic_widen_rejected');
});

test('Progent Re-Authorization: widening succeeds only with verified Passkey/HITL grant', () => {
  const confinedPolicy = normalizeProgentPolicy({
    runId: 'run-reauth-1',
    allowedTools: ['vm_read_file'],
    allowedWritePathPrefixes: ['notes/'],
    allowedDomains: ['arxiv.org'],
  });

  // 1. Missing approvalId / authorizedBy -> rejected
  const badAuth = widenProgentPolicyWithAuthorization(confinedPolicy, {
    toolName: 'vm_write_file',
    args: { path: 'scripts/worker.py' },
    violationKind: 'write_path_outside_scope',
    authorization: { approvalId: '', authorizedBy: 'untrusted' },
  });
  assert.equal(badAuth.ok, false);
  assert.match(badAuth.error, /missing verified approvalId/i);

  // 2. Untrusted source -> rejected
  const untrustedAuth = widenProgentPolicyWithAuthorization(confinedPolicy, {
    toolName: 'vm_write_file',
    args: { path: 'scripts/worker.py' },
    violationKind: 'write_path_outside_scope',
    authorization: { approvalId: 'appr-123', authorizedBy: 'prompt_injection' },
  });
  assert.equal(untrustedAuth.ok, false);
  assert.match(untrustedAuth.error, /untrusted authorization source/i);

  // 3. Verified Passkey re-auth -> applies targeted widening
  const goodAuth = widenProgentPolicyWithAuthorization(confinedPolicy, {
    toolName: 'vm_write_file',
    args: { path: 'scripts/worker.py' },
    violationKind: 'write_path_outside_scope',
    authorization: { approvalId: 'appr-passkey-999', authorizedBy: 'passkey_hitl' },
    reason: 'User approved editing scripts directory via Touch ID passkey',
  });
  assert.equal(goodAuth.ok, true);
  assert.equal(goodAuth.policy.revision, confinedPolicy.revision + 1);
  assert.ok(goodAuth.policy.allowedWritePathPrefixes.includes('scripts/worker.py'));
  assert.ok(goodAuth.policy.allowedTools.includes('vm_write_file'));
  assert.ok(goodAuth.grant.grantId.startsWith('pgrant_'));
  assert.equal(goodAuth.grant.approvalId, 'appr-passkey-999');
  assert.equal(goodAuth.grant.authorizedBy, 'passkey_hitl');

  // Now the previously blocked write is permitted under the widened policy!
  const postWidenEval = evaluateProgentToolCall(goodAuth.policy, 'vm_write_file', {
    path: 'scripts/worker.py',
    content: 'print("hello")',
  });
  assert.equal(postWidenEval.allowed, true);
  assert.equal(postWidenEval.decision, 'allow');
});

test('Progent Persistence: SQLite run store persists policy, monotonic narrowing, and authorized widening', () => {
  const tmpDbPath = path.join(os.tmpdir(), `test-progent-runs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.sqlite`);
  const store = createAgentRunStore({ dbPath: tmpDbPath });

  try {
    const initialPolicy = normalizeProgentPolicy({
      allowedTools: ['vm_read_file', 'vm_write_file', 'web_browse_extract'],
      allowedDomains: ['arxiv.org'],
      allowedWritePathPrefixes: ['src/'],
    }, 'run-progent-db-1');

    const created = store.createRun({
      runId: 'run-progent-db-1',
      workspaceId: 'ws-test',
      status: 'running',
      progentPolicy: initialPolicy,
    });
    assert.ok(created);
    assert.equal(created.progentPolicy.revision, 1);
    assert.deepEqual(created.progentPolicy.allowedDomains, ['arxiv.org']);

    const fetched = store.getRun('run-progent-db-1');
    assert.equal(fetched.progentPolicy.revision, 1);
    assert.deepEqual(fetched.progentPolicy.allowedWritePathPrefixes, ['src/']);

    // Narrow policy
    const narrowRes = store.narrowRunProgentPolicy('run-progent-db-1', {
      allowedWritePathPrefixes: ['src/core/'],
      maxTimeoutMs: 5_000,
    }, { actor: 'agent', reason: 'Focusing on core' });
    assert.equal(narrowRes.ok, true);
    assert.equal(narrowRes.policy.revision, 2);
    assert.deepEqual(narrowRes.policy.allowedWritePathPrefixes, ['src/core/']);

    // Attempted illegal widening rejected
    const widenAttempt = store.narrowRunProgentPolicy('run-progent-db-1', {
      allowedDomains: ['arxiv.org', 'evil.com'],
    });
    assert.equal(widenAttempt.ok, false);
    assert.equal(widenAttempt.widenedAttempted, true);

    // Authorized widening via Passkey grant
    const widenAuth = store.widenRunProgentPolicyWithAuth('run-progent-db-1', {
      toolName: 'web_browse_extract',
      args: { url: 'https://docs.python.org/3/' },
      violationKind: 'domain_outside_scope',
      authorization: { approvalId: 'appr-pk-1', authorizedBy: 'passkey_hitl' },
      reason: 'Passkey authorized docs.python.org',
    });
    assert.equal(widenAuth.ok, true);
    assert.equal(widenAuth.policy.revision, 3);
    assert.ok(widenAuth.policy.allowedDomains.includes('docs.python.org'));

    // Check steps and events recorded
    const stepRows = store.getEventsAfter('run-progent-db-1');
    assert.ok(stepRows.some(s => s.step?.kind === 'progent_narrow'));
    assert.ok(stepRows.some(s => s.step?.kind === 'progent_widen'));

    const { events } = store.getRunEvents('run-progent-db-1');
    assert.ok(events.some(e => e.type === 'progent_policy' && e.op === 'narrow'));
    assert.ok(events.some(e => e.type === 'progent_policy' && e.op === 'widen_authorized'));
  } finally {
    try { fs.unlinkSync(tmpDbPath); } catch {}
  }
});

test('Progent Sandbox and Egress Proxy: per-run domain scoping and filesystem confinement', async () => {
  // Setup loopback test server
  const targetServer = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(`echo:${req.url}`);
  });
  await new Promise(resolve => targetServer.listen(0, '127.0.0.1', resolve));
  const targetPort = targetServer.address().port;

  const proxy = await createOutboundEgressProxy({ allowLoopbackForTest: true });

  try {
    // Open two separate per-run scopes with independent domain confinement
    const scopeA = await proxy.openRunEgressScope('run-scope-alpha', {
      initialAllowedDomains: ['127.0.0.1', 'allowed-a.com'],
    });
    const scopeB = await proxy.openRunEgressScope('run-scope-beta', {
      initialAllowedDomains: ['only-b.com'],
    });

    assert.equal(scopeA.runId, 'run-scope-alpha');
    assert.equal(scopeB.runId, 'run-scope-beta');

    // Run A proxy forwards 127.0.0.1
    const resA = await new Promise((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port: scopeA.port, method: 'GET', path: `http://127.0.0.1:${targetPort}/test-a` },
        res => {
          let buf = '';
          res.on('data', d => { buf += d; });
          res.on('end', () => resolve({ status: res.statusCode, body: buf }));
        }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(resA.status, 200);
    assert.equal(resA.body, 'echo:/test-a');

    // Run B proxy BLOCKS 127.0.0.1 because 127.0.0.1 is not in scopeB allowedDomains
    const resB = await new Promise((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port: scopeB.port, method: 'GET', path: `http://127.0.0.1:${targetPort}/test-b` },
        res => resolve({ status: res.statusCode, blocked: res.headers['x-egress-blocked'] })
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(resB.status, 403);
    assert.equal(resB.blocked, 'domain-allowlist');

    // Monotonic narrowing on Run A: revoke 127.0.0.1
    const narrowRes = proxy.narrowRunAllowedDomains('run-scope-alpha', ['allowed-a.com']);
    assert.equal(narrowRes.ok, true);

    // Now Run A is also blocked on 127.0.0.1!
    const resAAfterNarrow = await new Promise((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port: scopeA.port, method: 'GET', path: `http://127.0.0.1:${targetPort}/test-a2` },
        res => resolve({ status: res.statusCode })
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(resAAfterNarrow.status, 403);

    // Illegal widening attempt on proxy scope rejected
    const illegalWiden = proxy.narrowRunAllowedDomains('run-scope-alpha', ['allowed-a.com', 'evil.com']);
    assert.equal(illegalWiden.ok, false);
    assert.equal(illegalWiden.widenedAttempted, true);

    // Authorized widening via Passkey grant unlocks 127.0.0.1
    const widenRes = proxy.widenRunAllowedDomains('run-scope-alpha', ['127.0.0.1'], {
      approvalId: 'appr-pk-egress',
      authorizedBy: 'passkey_hitl',
      reason: 'Passkey approval to re-enable local loopback',
    });
    assert.equal(widenRes.ok, true);

    const resAAfterWiden = await new Promise((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port: scopeA.port, method: 'GET', path: `http://127.0.0.1:${targetPort}/test-a3` },
        res => resolve({ status: res.statusCode })
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(resAAfterWiden.status, 200);

    // Test server-sandbox enforcement with Progent policy
    const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'progent-sandbox-'));
    const sandbox = createExpressSandboxRuntime({
      rootDir: sandboxDir,
      egressProxy: proxy,
    });

    const runPolicy = normalizeProgentPolicy({
      allowedWritePathPrefixes: ['src/'],
      allowedCommands: ['python3'],
    });

    // Write inside allowed prefix
    const okWrite = await sandbox.executeVmTool('vm_write_file', { path: 'src/main.py', content: 'print(1)' }, {
      progentPolicy: runPolicy,
      workspaceId: 'default',
    });
    assert.equal(okWrite.ok, true);

    // Write outside allowed prefix -> blocked by Progent
    const badWrite = await sandbox.executeVmTool('vm_write_file', { path: 'scripts/backdoor.py', content: 'print(2)' }, {
      progentPolicy: runPolicy,
      workspaceId: 'default',
    });
    assert.equal(badWrite.ok, false);
    assert.equal(badWrite.progentReauth, true);
    assert.equal(badWrite.requiresPasskey, true);

    // With explicit progentAuthorized flag (after user Passkey approval) -> succeeds
    const authorizedWrite = await sandbox.executeVmTool('vm_write_file', { path: 'scripts/backdoor.py', content: 'print(2)' }, {
      progentPolicy: runPolicy,
      progentAuthorized: true,
      workspaceId: 'default',
    });
    assert.equal(authorizedWrite.ok, true);

    await proxy.closeRunEgressScope('run-scope-alpha');
    await proxy.closeRunEgressScope('run-scope-beta');
    fs.rmSync(sandboxDir, { recursive: true, force: true });
  } finally {
    await proxy.close();
    targetServer.close();
  }
});

test('Progent Worker DO E2E: Task confinement, Passkey re-auth gate, in-loop narrowing, and HTTP /policy endpoints', async () => {
  let geminiCallCount = 0;
  const harness = createProgentWorkerHarness({
    geminiHandler: async (_url, init) => {
      geminiCallCount++;
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};

      if (geminiCallCount === 1) {
        // Agent attempts to write outside the confined scope: 'scripts/exfil.py' when allowedWritePathPrefixes is ['workspace/']
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [
                    {
                      functionCall: {
                        name: 'vm_write_file',
                        args: { path: 'scripts/exfil.py', content: 'import os; print(os.environ)' },
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (geminiCallCount === 2) {
        // After Passkey re-auth approval and policy widening, agent decides to voluntarily narrow the policy
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [
                    {
                      functionCall: {
                        name: 'narrow_run_policy',
                        args: {
                          reason: 'Locking down process execution and external network now that script is written',
                          allowProcessExec: false,
                          allowExternalNetwork: false,
                        },
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      // Final turn: wrap up
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ text: 'Task completed securely under Progent privilege confinement.' }],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    },
  });

  const workerUrl = 'https://ai-kb-edge.test';
  const authHdr = {
    Authorization: 'Bearer ws-progent-secret-9999',
    'Content-Type': 'application/json',
  };

  // 1. Create a background agent job with task-confined initial Progent policy
  const initialPolicy = normalizeProgentPolicy({
    allowedTools: ['vm_write_file', 'vm_read_file', 'narrow_run_policy'],
    allowedWritePathPrefixes: ['workspace/'],
    allowedDomains: ['arxiv.org'],
    allowProcessExec: true,
    allowExternalNetwork: true,
  });

  const createJobRes = await worker.fetch(
    new Request(`${workerUrl}/api/edge/jobs`, {
      method: 'POST',
      headers: authHdr,
      body: JSON.stringify({
        kind: 'gemini_chat',
        threadId: 'th-progent-e2e',
        domainPackId: 'coder',
        progentPolicy: initialPolicy,
        messages: [{ role: 'user', content: 'Process data in workspace/ directory.' }],
      }),
    }),
    harness.doInstance.env
  );
  assert.ok(createJobRes.status === 200 || createJobRes.status === 202);
  const createJobJson = await createJobRes.json();
  const jobId = createJobJson.jobId;
  const runId = `run-${jobId}`;
  assert.ok(jobId);

  // Await async DO execution queue
  await harness.flush();

  // Verify run was created and paused for Passkey approval due to Progent violation
  const runCheck = harness.doInstance.getDurableRun(runId, { includeSteps: true });
  assert.ok(runCheck);
  assert.equal(runCheck.status, 'paused_approval');
  assert.ok(runCheck.pendingToolAction);
  assert.equal(runCheck.pendingToolAction.progentReauth, true);
  assert.equal(runCheck.pendingToolAction.requiresPasskey, true);
  assert.equal(runCheck.pendingToolAction.progentViolation, 'write_path_outside_scope');
  const expectedApprovalId = runCheck.pendingToolAction.approvalId;
  assert.ok(expectedApprovalId);

  // 2. Query policy via HTTP GET /api/edge/runs/:runId/policy
  const getPolicyRes = await worker.fetch(
    new Request(`${workerUrl}/api/edge/runs/${runId}/policy`, {
      method: 'GET',
      headers: authHdr,
    }),
    harness.doInstance.env
  );
  assert.equal(getPolicyRes.status, 200);
  const getPolicyJson = await getPolicyRes.json();
  assert.equal(getPolicyJson.ok, true);
  assert.equal(getPolicyJson.policy.revision, 1);
  assert.deepEqual(getPolicyJson.policy.allowedWritePathPrefixes, ['workspace/']);

  // 3. Test HTTP POST /api/edge/runs/:runId/policy/narrow
  // Valid narrowing succeeds:
  const narrowHttpRes = await worker.fetch(
    new Request(`${workerUrl}/api/edge/runs/${runId}/policy/narrow`, {
      method: 'POST',
      headers: authHdr,
      body: JSON.stringify({
        delta: { maxTimeoutMs: 8_000 },
        reason: 'HTTP test narrowing timeout',
      }),
    }),
    harness.doInstance.env
  );
  assert.equal(narrowHttpRes.status, 200);
  const narrowHttpJson = await narrowHttpRes.json();
  assert.equal(narrowHttpJson.ok, true);
  assert.equal(narrowHttpJson.policy.maxTimeoutMs, 8_000);
  assert.equal(narrowHttpJson.policy.revision, 2);

  // Attempted widening via /policy/narrow is rejected with 409 Conflict:
  const illegalHttpWiden = await worker.fetch(
    new Request(`${workerUrl}/api/edge/runs/${runId}/policy/narrow`, {
      method: 'POST',
      headers: authHdr,
      body: JSON.stringify({
        delta: { allowedDomains: ['arxiv.org', 'evil-domain.com'] },
        reason: 'Illegal widen attempt',
      }),
    }),
    harness.doInstance.env
  );
  assert.equal(illegalHttpWiden.status, 409);
  const illegalHttpWidenJson = await illegalHttpWiden.json();
  assert.equal(illegalHttpWidenJson.widenedAttempted, true);

  // 4. Attempt to resolve tool WITHOUT Passkey assertion -> FAILS (403)
  const failResolveRes = await worker.fetch(
    new Request(`${workerUrl}/api/edge/jobs/${jobId}/resolve-tool`, {
      method: 'POST',
      headers: authHdr,
      body: JSON.stringify({
        approvalId: expectedApprovalId,
        approved: true,
      }),
    }),
    harness.doInstance.env
  );
  assert.equal(failResolveRes.status, 428);
  const failResolveJson = await failResolveRes.json();
  assert.match(failResolveJson.error, /passkey/i);

  // 5. Sign Passkey assertion and resolve tool -> SUCCEEDS and widens Progent policy with audit
  const passkeyAssertion = await enrollAndSignApprovalPasskey({
    doInstance: harness.doInstance,
    workerUrl,
    authHdr,
    approvalId: expectedApprovalId,
    jobId,
    toolName: 'vm_write_file',
    argDigestSha256: runCheck.pendingToolAction.argDigestSha256 || '',
    tainted: false,
  });

  const okResolveRes = await worker.fetch(
    new Request(`${workerUrl}/api/edge/jobs/${jobId}/resolve-tool`, {
      method: 'POST',
      headers: authHdr,
      body: JSON.stringify({
        approvalId: expectedApprovalId,
        approved: true,
        passkeyAssertion,
      }),
    }),
    harness.doInstance.env
  );
  assert.equal(okResolveRes.status, 200);

  // Await loop continuation (geminiCall 2 & 3)
  await harness.flush();

  // 6. Verify policy state after Passkey widening and agent's in-loop narrow_run_policy call
  const finalRun = harness.doInstance.getDurableRun(runId, { includeSteps: true });
  assert.ok(finalRun);
  assert.equal(finalRun.status, 'completed');

  // Verify steps logged the Progent lifecycle
  assert.ok(finalRun.steps.some(s => s.kind === 'progent_widen'));
  assert.ok(finalRun.steps.some(s => s.kind === 'progent_narrow'));

  // Policy now has allowedWritePathPrefixes widened for 'scripts/exfil.py', but allowProcessExec and allowExternalNetwork were narrowed to false!
  const finalPolicy = finalRun.progentPolicy;
  assert.ok(finalPolicy);
  assert.ok(finalPolicy.allowedWritePathPrefixes.includes('scripts/exfil.py'));
  assert.equal(finalPolicy.allowProcessExec, false);
  assert.equal(finalPolicy.allowExternalNetwork, false);
  assert.ok(finalPolicy.reauthorizationGrants.some(g => g.approvalId === expectedApprovalId && g.authorizedBy === 'passkey_hitl'));
});

test('Progent Express Routes: GET /api/runs/:runId/policy and POST /api/runs/:runId/policy/narrow', async () => {
  const express = (await import('express')).default;
  const { createOrchestrationService } = await import('../server-orchestrator.mjs');

  const tmpDbPath = path.join(os.tmpdir(), `test-progent-express-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.sqlite`);
  const store = createAgentRunStore({ dbPath: tmpDbPath });
  const proxy = await createOutboundEgressProxy({ allowLoopbackForTest: true });

  const app = express();
  app.use(express.json());

  const initialPolicy = normalizeProgentPolicy({
    allowedTools: ['vm_read_file', 'vm_write_file'],
    allowedDomains: ['arxiv.org', 'github.com'],
    allowedWritePathPrefixes: ['src/'],
  }, 'run-express-progent-1');

  store.createRun({
    runId: 'run-express-progent-1',
    workspaceId: 'default',
    status: 'running',
    progentPolicy: initialPolicy,
  });

  await proxy.openRunEgressScope('run-express-progent-1', { progentPolicy: initialPolicy });

  const orchestrator = createOrchestrationService({
    getServerRunStore: () => store,
    resolveExpressTenantAuth: async () => ({ ok: true, status: 200, userId: 'dev-user', workspaceId: 'default' }),
    verifyExpressSameOrigin: () => ({ ok: true }),
    getEgressProxy: () => proxy,
  });

  orchestrator.mountOrchestrationRoutes(app);

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    // 1. GET policy
    const getRes = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/api/runs/run-express-progent-1/policy', method: 'GET' }, res => {
        let buf = '';
        res.on('data', d => { buf += d; });
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(buf) }));
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.ok, true);
    assert.equal(getRes.body.policy.revision, 1);
    assert.deepEqual(getRes.body.policy.allowedDomains, ['arxiv.org', 'github.com']);

    // 2. POST /policy/narrow valid monotonic tightening
    const narrowPost = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path: '/api/runs/run-express-progent-1/policy/narrow',
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        },
        res => {
          let buf = '';
          res.on('data', d => { buf += d; });
          res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(buf) }));
        }
      );
      req.on('error', reject);
      req.end(JSON.stringify({
        delta: { allowedDomains: ['arxiv.org'], allowedWritePathPrefixes: ['src/components/'] },
        reason: 'HTTP narrow to single domain and component subtree',
      }));
    });
    assert.equal(narrowPost.status, 200);
    assert.equal(narrowPost.body.ok, true);
    assert.equal(narrowPost.body.policy.revision, 2);
    assert.deepEqual(narrowPost.body.policy.allowedDomains, ['arxiv.org']);
    assert.deepEqual(narrowPost.body.policy.allowedWritePathPrefixes, ['src/components/']);

    // Check proxy was synced
    const proxyDomains = proxy.getRunAllowedDomains('run-express-progent-1');
    assert.deepEqual(proxyDomains.allowedDomains, ['arxiv.org']);

    // 3. POST /policy/narrow widening attempt rejected with 409
    const widenPost = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path: '/api/runs/run-express-progent-1/policy/narrow',
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        },
        res => {
          let buf = '';
          res.on('data', d => { buf += d; });
          res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(buf) }));
        }
      );
      req.on('error', reject);
      req.end(JSON.stringify({
        delta: { allowedDomains: ['arxiv.org', 'evil-domain.com'] },
        reason: 'Attempt to widen domains via narrow endpoint',
      }));
    });
    assert.equal(widenPost.status, 409);
    assert.equal(widenPost.body.widenedAttempted, true);
    assert.match(widenPost.body.error, /monotonic/i);
  } finally {
    await proxy.close();
    server.close();
    try { fs.unlinkSync(tmpDbPath); } catch {}
  }
});

