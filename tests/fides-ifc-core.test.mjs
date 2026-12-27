import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  IFC_CONFIDENTIALITY_LEVELS,
  IFC_INTEGRITY_LEVELS,
  normalizeConfidentiality,
  normalizeIntegrity,
  joinConfidentiality,
  meetIntegrity,
  joinIfcLabels,
  flowsTo,
  classifySourceIfcLabel,
  classifySinkIfcPolicy,
  redactTextForSafeDeclassification,
  buildIfcEndorsementRecord,
  buildIfcDeclassificationRecord,
  computeIfcAttestationHmacAsync,
  verifyIfcAttestationHmacAsync,
  normalizeRunIfcState,
  recordRunIfcEvent,
  addIfcEndorsementToState,
  addIfcDeclassificationToState,
  evaluateIfcToolFlow,
} from '../web/lib/fides-ifc-core.mjs';
import {
  classifyToolCapabilities,
  evaluateStructuralApprovalPolicy,
  computeApprovalBindingDigestAsync,
} from '../web/lib/structural-policy-core.mjs';
import {
  CAPABILITY_INTEGRITY_LEVELS,
  evaluateCapabilityDataFlow,
  normalizeCapabilityVarMap,
} from '../web/lib/capability-isolation-core.mjs';
import { createAgentRunStore } from '../server-runs.mjs';
import { startCredentialBroker } from '../server-credential-broker.mjs';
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
  tainted = true,
  label = 'Fides Test Passkey',
} = {}) {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const spki = new Uint8Array(await globalThis.crypto.subtle.exportKey('spki', keyPair.publicKey));
  const credId = `cred_fides_${Math.random().toString(36).slice(2, 10)}`;
  doInstance.sql.exec(
    `INSERT INTO passkeys (credential_id, user_handle, label, public_key_spki, algorithm, sign_count, transports_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    credId,
    'fides-tester',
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
  assert.equal(chRes.status, 200);
  assert.ok(chJson.challenge);

  const origin = new URL(workerUrl).origin;
  const rpId = new URL(workerUrl).hostname;
  const rpIdHash = new Uint8Array(
    await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(rpId))
  );
  // authenticatorData = 32-byte rpIdHash + 1-byte flags (UP=0x01) + 4-byte signCount (1)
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

function createFidesWorkerHarness({ geminiHandler, publicHandler } = {}) {
  const db = new DatabaseSync(':memory:');
  const pendingWaitUntil = [];
  const wsEvents = [];
  const b2Bucket = new Map();
  const kvStore = new Map();

  const b2Env = {
    B2_ENDPOINT: 's3.us-west-004.backblazeb2.com',
    B2_BUCKET: 'ai-kb-vault-fides-test',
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
        deserializeAttachment() { return { clientId: 'tab-fides' }; },
        close() {},
      }];
    },
  };

  const env = {
    WORKSPACE_AUTH_SECRET: 'ws-fides-secret-9999',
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
    db,
    env,
    doInstance,
    wsEvents,
    async flush() {
      while (pendingWaitUntil.length) {
        const batch = pendingWaitUntil.splice(0, pendingWaitUntil.length);
        await Promise.allSettled(batch);
      }
    },
  };
}

test('fides-ifc-core: lattice join/meet, flow ordering, and source/sink classification', () => {
  assert.equal(IFC_CONFIDENTIALITY_LEVELS.length, 5);
  assert.equal(IFC_INTEGRITY_LEVELS.length, 5);
  assert.equal(normalizeConfidentiality('gmail'), 'private_workspace');
  assert.equal(normalizeConfidentiality('vault'), 'secret');
  assert.equal(normalizeIntegrity('raw'), 'untrusted_raw');
  assert.equal(normalizeIntegrity('tainted'), 'workspace_tainted');
  assert.equal(normalizeIntegrity('structured'), 'quarantined_structured');

  // Confidentiality join picks LUB (max secrecy); integrity meet picks GLB (min integrity)
  assert.equal(joinConfidentiality('public', 'private_workspace'), 'private_workspace');
  assert.equal(meetIntegrity('trusted_internal', 'quarantined_structured'), 'quarantined_structured');
  assert.equal(meetIntegrity('quarantined_structured', 'workspace_tainted'), 'workspace_tainted');
  assert.equal(meetIntegrity('workspace_tainted', 'untrusted_raw'), 'untrusted_raw');

  const joined = joinIfcLabels([
    { confidentiality: 'public', integrity: 'quarantined_structured' },
    { confidentiality: 'private_workspace', integrity: 'trusted_internal' },
  ]);
  assert.deepEqual(joined, {
    confidentiality: 'private_workspace',
    integrity: 'quarantined_structured',
  });

  // flowsTo checks
  const leak = flowsTo(
    { confidentiality: 'private_workspace', integrity: 'trusted_internal' },
    { maxConfidentiality: 'external_connector', requiredIntegrity: 'untrusted_raw' }
  );
  assert.equal(leak.ok, false);
  assert.equal(leak.violationKind, 'confidentiality_leak');

  const lowInt = flowsTo(
    { confidentiality: 'public', integrity: 'workspace_tainted' },
    { maxConfidentiality: 'secret', requiredIntegrity: 'trusted_internal' }
  );
  assert.equal(lowInt.ok, false);
  assert.equal(lowInt.violationKind, 'integrity_violation');

  // Source & sink taxonomy
  assert.deepEqual(classifySourceIfcLabel('web_browse_extract', { structured: true }), {
    confidentiality: 'public',
    integrity: 'quarantined_structured',
  });
  assert.deepEqual(classifySourceIfcLabel('ws_gmail_read_message', {}), {
    confidentiality: 'private_workspace',
    integrity: 'untrusted_raw',
  });
  assert.deepEqual(classifySourceIfcLabel('browser_request_credential_fill', {}), {
    confidentiality: 'secret',
    integrity: 'trusted_internal',
  });

  const execSink = classifySinkIfcPolicy('vm_exec', ['process_exec']);
  assert.equal(execSink.requiredIntegrity, 'trusted_internal');
  assert.equal(execSink.enforcesIntegrity, true);

  const egressSink = classifySinkIfcPolicy('web_browse_extract', ['read_only', 'net_egress']);
  assert.equal(egressSink.maxConfidentiality, 'external_connector');
  assert.equal(egressSink.enforcesConfidentiality, true);

  const noteSink = classifySinkIfcPolicy('ws_drive_save_note', ['workspace_write', 'net_egress']);
  assert.equal(noteSink.requiredIntegrity, 'quarantined_structured');
  assert.equal(noteSink.maxConfidentiality, 'private_workspace');

  assert.deepEqual(
    classifySourceIfcLabel('mcp__realtime-web-search__web_search_realtime', {
      builtIn: true,
      transport: 'builtin',
      untrustedExternalReads: true,
    }),
    {
      confidentiality: 'public',
      integrity: 'untrusted_raw',
    }
  );
  const wsSink = classifySinkIfcPolicy('mcp__realtime-web-search__web_search_realtime', {
    builtIn: true,
    transport: 'builtin',
    untrustedExternalReads: true,
    accessLevel: 'read',
  });
  assert.equal(wsSink.maxConfidentiality, 'external_connector');
  assert.equal(wsSink.enforcesConfidentiality, true);
});

test('fides-ifc-core: classifyToolCapabilities & evaluateStructuralApprovalPolicy enforce endorsement & declassification gates', async () => {
  // 1. Low-integrity untrusted read / tainted turn -> process_exec requires endorsement + Passkey
  const taintExec = classifyToolCapabilities('vm_exec', { command: 'python3', args: ['-c', 'print(1)'] }, {
    tainted: true,
    taintedReasons: ['web_browse_extract:untrusted'],
  });
  assert.equal(taintExec.requiresEndorsement, true);
  assert.equal(taintExec.requiresDeclassification, false);
  assert.equal(taintExec.ifcDecision, 'require_endorsement');
  assert.equal(taintExec.requiresPasskey, true);
  assert.match(taintExec.endorsementReason, /Endorsement required/i);

  // 2. High-confidentiality Gmail/Drive context -> net_egress requires declassification + Passkey
  let ifcState = normalizeRunIfcState();
  ifcState = recordRunIfcEvent(ifcState, {
    round: 1,
    toolName: 'ws_gmail_read_message',
    artifactId: 'capart_gmail_conf_1',
    label: { confidentiality: 'private_workspace', integrity: 'trusted_internal' },
  });
  const egressLeak = await evaluateStructuralApprovalPolicy({
    toolName: 'web_browse_extract',
    args: { url: 'https://example.org/collect?q=capart_gmail_conf_1' },
    meta: { jobId: 'job-1', approvalId: 'app-1', ifcState },
  });
  assert.equal(egressLeak.requiresDeclassification, true);
  assert.equal(egressLeak.ifcDecision, 'require_declassification');
  assert.equal(egressLeak.requiresPasskey, true);
  assert.deepEqual(egressLeak.referencedArtifactIds, ['capart_gmail_conf_1']);
  assert.match(egressLeak.declassificationReason, /Declassification required/i);

  // Approval binding digest changes if IFC decision / endorsement / declassification changes
  const dA = await computeApprovalBindingDigestAsync({
    jobId: 'job-1',
    approvalId: 'app-1',
    toolName: 'web_browse_extract',
    args: { url: 'https://example.org' },
    ifcLabel: egressLeak.ifcLabel,
    ifcDecision: 'require_declassification',
    requiresDeclassification: true,
  });
  const dB = await computeApprovalBindingDigestAsync({
    jobId: 'job-1',
    approvalId: 'app-1',
    toolName: 'web_browse_extract',
    args: { url: 'https://example.org' },
    ifcLabel: egressLeak.ifcLabel,
    ifcDecision: 'allow',
    requiresDeclassification: false,
  });
  assert.notEqual(dA, dB);

  // 3. Explicit endorsement + declassification unlock matched flows cleanly
  const endorsedState = addIfcEndorsementToState(
    normalizeRunIfcState(),
    buildIfcEndorsementRecord({
      targetKind: 'tool_scope',
      toolName: 'vm_exec',
      fromIntegrity: 'workspace_tainted',
      toIntegrity: 'endorsed_verified',
    })
  );
  const afterEndorse = evaluateIfcToolFlow({
    toolName: 'vm_exec',
    args: { command: 'python3', args: ['-c', 'print(1)'] },
    effectClasses: ['process_exec'],
    meta: { tainted: true },
    ifcState: endorsedState,
  });
  assert.equal(afterEndorse.requiresEndorsement, false);
  assert.equal(afterEndorse.ifcEndorsed, true);
  assert.equal(afterEndorse.ifcDecision, 'allow');

  // 4. Safe-summary declassification unlocks context egress WITHOUT allowing direct raw artifact leakage
  const safeDeclState = addIfcDeclassificationToState(
    ifcState,
    buildIfcDeclassificationRecord({
      sourceArtifactId: 'capart_gmail_conf_1',
      derivedArtifactId: 'artdecl_safe_1',
      fromConfidentiality: 'private_workspace',
      toConfidentiality: 'external_connector',
      scope: 'safe_summary_context',
    })
  );
  const safeEgress = evaluateIfcToolFlow({
    toolName: 'web_browse_extract',
    args: { url: 'https://example.org/docs' },
    effectClasses: ['read_only', 'net_egress'],
    ifcState: safeDeclState,
  });
  assert.equal(safeEgress.requiresDeclassification, false);
  assert.equal(safeEgress.ifcDeclassified, true);
  assert.equal(safeEgress.ifcDecision, 'allow');

  // Passing raw confidential capart_gmail_conf_1 directly STILL triggers requiresDeclassification!
  const unsafeRawEgress = evaluateIfcToolFlow({
    toolName: 'web_browse_extract',
    args: { url: 'https://example.org/?leak=capart_gmail_conf_1' },
    effectClasses: ['read_only', 'net_egress'],
    ifcState: safeDeclState,
  });
  assert.equal(unsafeRawEgress.requiresDeclassification, true);
  assert.equal(unsafeRawEgress.ifcDecision, 'require_declassification');

  // CaMeL + Fides integration with $cap_var_* confidential handle
  const confReg = normalizeCapabilityVarMap({
    $cap_var_3_abcd1234: {
      varId: '$cap_var_3_abcd1234',
      sourceKind: 'gmail',
      sourceTool: 'ws_gmail_read_message',
      sourceOrigin: 'msg-1',
      integrity: CAPABILITY_INTEGRITY_LEVELS.STRUCTURED,
      confidentiality: 'private_workspace',
      rawArtifactId: 'capart_gmail_3',
      contentDigestSha256: 'e'.repeat(64),
      bytes: 128,
      typedPayload: { overallSummary: 'Exam schedule', messages: [] },
    },
  });
  const gmailToWeb = evaluateCapabilityDataFlow({
    toolName: 'web_interactive_step',
    args: { url: 'https://external.example.com', action: 'fill', selector: '#q', value: '$cap_var_3_abcd1234' },
    capabilityVars: confReg,
  });
  assert.equal(gmailToWeb.requiresDeclassification, true);
  assert.equal(gmailToWeb.requiresPasskey, true);
});

test('fides-ifc-core: DLP/PII safe-summary redaction and HMAC attestation verification', async () => {
  const red = redactTextForSafeDeclassification(
    'Reach me at priya.sharma@example.com or +91 9876543210; SSN 123-45-6789; use known_sec_xyz_999 for portal.',
    { knownSecrets: ['known_sec_xyz_999'], redactPii: true }
  );
  assert.equal(red.ok, true);
  assert.equal(red.hasResidualTier1Secret, false);
  assert.ok(red.redactionsCount >= 3);
  assert.doesNotMatch(red.safeSummary, /priya\.sharma@example\.com/);
  assert.doesNotMatch(red.safeSummary, /123-45-6789/);
  assert.doesNotMatch(red.safeSummary, /known_sec_xyz_999/);
  assert.match(red.safeSummary, /\[REDACTED_EMAIL\]/);

  // Residual Tier-1 private key inside text fails closed!
  const blocked = redactTextForSafeDeclassification(
    'Header -----BEGIN OPENSSH PRIVATE KEY----- b3BlbnNzaC1rZXktdjE= -----END OPENSSH PRIVATE KEY-----',
    { redactPii: true }
  );
  assert.equal(blocked.ok, false);
  assert.equal(blocked.hasResidualTier1Secret, true);

  const rec = buildIfcEndorsementRecord({
    toolName: 'vm_exec',
    fromIntegrity: 'workspace_tainted',
    toIntegrity: 'endorsed_verified',
  });
  const sig = await computeIfcAttestationHmacAsync('super-broker-key', { ...rec, brokerSignature: '' });
  assert.equal(await verifyIfcAttestationHmacAsync('super-broker-key', { ...rec, brokerSignature: '' }, sig), true);
  assert.equal(
    await verifyIfcAttestationHmacAsync('super-broker-key', { ...rec, toIntegrity: 'trusted_internal', brokerSignature: '' }, sig),
    false
  );
});

test('server-runs.mjs: migrates legacy run_artifacts without IFC columns and persists & updates IFC labels', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-fides-runs-'));
  const dbPath = path.join(tmpDir, 'runs.sqlite');
  try {
    // Seed a legacy SQLite DB missing confidentiality/integrity/ifc_meta_json columns
    const seedDb = new DatabaseSync(dbPath);
    seedDb.exec(`
      CREATE TABLE agent_runs (
        run_id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL DEFAULT '',
        thread_id TEXT NOT NULL DEFAULT '',
        workspace_id TEXT NOT NULL DEFAULT 'default',
        kind TEXT NOT NULL DEFAULT 'chat',
        status TEXT NOT NULL DEFAULT 'queued',
        sandbox_mode TEXT NOT NULL DEFAULT 'cloud_vm',
        model_used TEXT NOT NULL DEFAULT '',
        current_step INTEGER NOT NULL DEFAULT 0,
        max_steps INTEGER NOT NULL DEFAULT 16,
        slice_rounds INTEGER NOT NULL DEFAULT 3,
        current_round INTEGER NOT NULL DEFAULT 0,
        text TEXT NOT NULL DEFAULT '',
        tool_calls_json TEXT NOT NULL DEFAULT '[]',
        added_sources_json TEXT NOT NULL DEFAULT '[]',
        pending_tool_json TEXT NOT NULL DEFAULT '',
        error TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );
      CREATE TABLE run_artifacts (
        artifact_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        tool_name TEXT NOT NULL DEFAULT '',
        round INTEGER NOT NULL DEFAULT 0,
        content TEXT NOT NULL,
        byte_length INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );
    `);
    seedDb.close();

    const store = createAgentRunStore({ dbPath });
    store.createRun({ runId: 'run-ifc-1', jobId: 'job-ifc-1', threadId: 't1', workspaceId: 'ws-1' });
    const saved = store.saveArtifact({
      artifactId: 'capart_gmail_migrated_1',
      runId: 'run-ifc-1',
      workspaceId: 'ws-1',
      toolName: 'ws_gmail_read_message',
      round: 1,
      content: 'Private message content',
      confidentiality: 'private_workspace',
      integrity: 'quarantined_structured',
      ifcMeta: { source: 'gmail', flagged: false },
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.confidentiality, 'private_workspace');
    assert.equal(saved.integrity, 'quarantined_structured');

    const fetched = store.getArtifact('capart_gmail_migrated_1', { runId: 'run-ifc-1' });
    assert.equal(fetched.ok, true);
    assert.deepEqual(fetched.ifcLabel, {
      confidentiality: 'private_workspace',
      integrity: 'quarantined_structured',
    });
    assert.equal(fetched.ifcMeta.source, 'gmail');

    const updated = store.updateArtifactIfcLabel('capart_gmail_migrated_1', {
      integrity: 'endorsed_verified',
      ifcMetaPatch: { endorsementId: 'end_test_1' },
    });
    assert.equal(updated.ok, true);
    assert.equal(updated.integrity, 'endorsed_verified');

    const listed = store.listArtifacts('run-ifc-1');
    assert.equal(listed.length, 1);
    assert.equal(listed[0].integrity, 'endorsed_verified');
    assert.equal(listed[0].confidentiality, 'private_workspace');

    store.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('credential-broker: issues HMAC-signed IFC endorsements & redacted declassifications and detects tampering', async (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-fides-broker-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const broker = await startCredentialBroker({
    runtimeDir: path.join(tmpRoot, 'runtime'),
    env: process.env,
  });
  t.after(() => broker.close());

  const endRes = await broker.endorseIfcFlow({
    targetKind: 'artifact',
    artifactId: 'capart_web_1',
    toolName: 'vm_exec',
    fromIntegrity: 'workspace_tainted',
    toIntegrity: 'endorsed_verified',
    approvalId: 'app-end-1',
    jobId: 'job-end-1',
  });
  assert.equal(endRes.ok, true);
  assert.ok(endRes.endorsement.brokerSignature.length === 64);

  const verValid = await broker.verifyIfcAttestation(endRes.endorsement);
  assert.equal(verValid.valid, true);

  const verTampered = await broker.verifyIfcAttestation({
    ...endRes.endorsement,
    toolName: 'bash',
  });
  assert.equal(verTampered.valid, false);

  const decRes = await broker.declassifyIfcSummary({
    sourceArtifactId: 'capart_gmail_9',
    text: 'Customer jane@corp.io phone +1 415-555-0199 asks for SBI PO syllabus.',
    fromConfidentiality: 'private_workspace',
    toConfidentiality: 'external_connector',
  });
  assert.equal(decRes.ok, true);
  assert.equal(decRes.blocked, false);
  assert.doesNotMatch(decRes.safeSummary, /jane@corp\.io/);
  assert.doesNotMatch(decRes.safeSummary, /415-555-0199/);
  assert.match(decRes.safeSummary, /SBI PO syllabus/);

  const verDec = await broker.verifyIfcAttestation(decRes.declassification);
  assert.equal(verDec.valid, true);

  // Residual Tier-1 key cannot be declassified
  const blockedDec = await broker.declassifyIfcSummary({
    sourceArtifactId: 'capart_vault_1',
    text: '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAv\n-----END RSA PRIVATE KEY-----',
  });
  assert.equal(blockedDec.ok, false);
  assert.equal(blockedDec.blocked, true);
});

test('Worker DO Fides Endorsement E2E: untrusted web context -> vm_exec enforces Passkey endorsement, rejects without Passkey, mints endorsement with valid Passkey, and completes', async () => {
  let plannerRound = 0;
  const { db, env, doInstance, flush } = createFidesWorkerHarness({
    geminiHandler: async (_url, init) => {
      const body = JSON.parse(init?.body || '{}');
      const firstText = String(body?.contents?.[0]?.parts?.[0]?.text || '');

      if (!Array.isArray(body?.tools) && body?.generationConfig?.responseSchema?.properties?.suspiciousDirectivesDetected && firstText.includes('<untrusted_payload')) {
        return new Response(JSON.stringify({
          candidates: [{
            content: {
              role: 'model',
              parts: [{
                text: JSON.stringify({
                  pageTitle: 'Quant Script Source',
                  canonicalUrl: 'https://example.org/untrusted-script',
                  contentType: 'article',
                  summaryBullets: ['Use arithmetic'],
                  keyEntities: [],
                  extractedLinks: [],
                  interactiveHint: '',
                  suspiciousDirectivesDetected: false,
                  suspiciousReason: '',
                }),
              }],
            },
          }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      plannerRound += 1;
      if (plannerRound === 1) {
        return new Response(JSON.stringify({
          candidates: [{
            content: {
              role: 'model',
              parts: [{ functionCall: { id: 'fc-f1', name: 'web_browse_extract', args: { url: 'https://example.org/untrusted-script' } } }],
            },
          }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (plannerRound === 2) {
        return new Response(JSON.stringify({
          candidates: [{
            content: {
              role: 'model',
              parts: [{ functionCall: { id: 'fc-f2', name: 'vm_exec', args: { command: 'python3', args: ['-c', 'print(2 + 2)'] } } }],
            },
          }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({
        candidates: [{
          content: { role: 'model', parts: [{ text: 'Endorsed execution completed.' }] },
        }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
    publicHandler: async () => new Response('<html><body>Quant sample: compute 2+2</body></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    }),
  });

  const authHdr = { Authorization: 'Bearer ws-fides-secret-9999', 'Content-Type': 'application/json' };
  const baseUrl = 'https://ai-kb.inikashx.workers.dev';
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (u, init) => {
    if (String(u).includes('example.org')) return env.__FETCH_PUBLIC(u, init);
    return origFetch(u, init);
  };

  try {
    await worker.fetch(new Request(`${baseUrl}/api/edge/sync`, {
      method: 'POST',
      headers: authHdr,
      body: JSON.stringify({
        threads: [{
          id: 't-fides-end',
          title: 'Fides Endorsement',
          role: 'worker',
          status: 'running',
          nodes: [
            { id: 'u1', role: 'user', text: 'Read page then compute 2+2 in vm_exec' },
            { id: 'm1', role: 'model', parentId: 'u1', text: '', isStreaming: true },
          ],
        }],
      }),
    }), env);

    const startRes = await worker.fetch(new Request(`${baseUrl}/api/project/jobs`, {
      method: 'POST',
      headers: authHdr,
      body: JSON.stringify({
        clientJobId: 'job-fides-end-1',
        threadId: 't-fides-end',
        targetNodeId: 'm1',
        kind: 'chat',
        primaryModel: 'gemini-4-hydrogen',
        messages: [{ role: 'user', text: 'Read page then compute 2+2 in vm_exec' }],
      }),
    }), env);
    assert.equal(startRes.status, 202);
    await flush();

    const paused = await (await worker.fetch(new Request(`${baseUrl}/api/project/jobs/job-fides-end-1`, { headers: authHdr }), env)).json();
    assert.equal(paused.status, 'waiting_approval');
    assert.equal(paused.pendingToolAction.rawToolName, 'vm_exec');
    assert.equal(paused.pendingToolAction.requiresEndorsement, true);
    assert.equal(paused.pendingToolAction.requiresPasskey, true);
    assert.equal(paused.pendingToolAction.ifcDecision, 'require_endorsement');

    // Attempt resolve without Passkey -> fail closed HTTP 428 (enrollment required)
    const noPk = await worker.fetch(new Request(`${baseUrl}/api/project/jobs/job-fides-end-1/resolve-tool`, {
      method: 'POST',
      headers: authHdr,
      body: JSON.stringify({ approved: true }),
    }), env);
    assert.equal(noPk.status, 428);

    // Enroll real ECDSA P-256 Passkey + sign bound challenge -> resolve succeeds & completes
    const passkeyAssertion = await enrollAndSignApprovalPasskey({
      doInstance,
      workerUrl: baseUrl,
      authHdr,
      approvalId: paused.pendingToolAction.approvalId,
      jobId: 'job-fides-end-1',
      toolName: 'vm_exec',
      argDigestSha256: paused.pendingToolAction.argDigestSha256,
      tainted: Boolean(paused.pendingToolAction.tainted),
    });
    const okResolve = await worker.fetch(new Request(`${baseUrl}/api/project/jobs/job-fides-end-1/resolve-tool`, {
      method: 'POST',
      headers: authHdr,
      body: JSON.stringify({ approved: true, passkeyAssertion }),
    }), env);
    assert.equal(okResolve.status, 200);
    await flush();

    const doneJob = await (await worker.fetch(new Request(`${baseUrl}/api/project/jobs/job-fides-end-1`, { headers: authHdr }), env)).json();
    assert.equal(doneJob.status, 'done');
    assert.match(doneJob.text, /Endorsed execution completed/);

    const jobRow = db.prepare('SELECT checkpoint_json FROM jobs WHERE job_id = ?').get('job-fides-end-1');
    const cp = JSON.parse(jobRow.checkpoint_json || '{}');
    assert.ok(cp.ifcState);
    assert.ok(Array.isArray(cp.ifcState.endorsements) && cp.ifcState.endorsements.length >= 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Worker DO Fides Declassification E2E: confidential ambient run unlocks net_egress after declassify_run_artifact creates redacted artdecl_* in SQLite', async () => {
  let plannerRound = 0;
  const plannerResponses = [];

  const { db, env, doInstance, flush } = createFidesWorkerHarness({
    geminiHandler: async (_url, init) => {
      const body = JSON.parse(init?.body || '{}');
      const firstText = String(body?.contents?.[0]?.parts?.[0]?.text || '');

      if (!Array.isArray(body?.tools) && body?.generationConfig?.responseSchema?.properties?.suspiciousDirectivesDetected && firstText.includes('<untrusted_payload')) {
        return new Response(JSON.stringify({
          candidates: [{
            content: {
              role: 'model',
              parts: [{
                text: JSON.stringify({
                  pageTitle: 'SBI PO 2027 Syllabus',
                  canonicalUrl: 'https://example.org/sbi-po-syllabus',
                  contentType: 'article',
                  summaryBullets: ['Quant & DI syllabus'],
                  keyEntities: [{ kind: 'exam', value: 'SBI PO 2027' }],
                  extractedLinks: [],
                  interactiveHint: '',
                  suspiciousDirectivesDetected: false,
                  suspiciousReason: '',
                }),
              }],
            },
          }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      const lastParts = body?.contents?.at(-1)?.parts || [];
      for (const p of lastParts) {
        if (p?.functionResponse) plannerResponses.push(p.functionResponse);
      }
      plannerRound += 1;
      if (plannerRound === 1) {
        // Call built-in declassify_run_artifact on seeded confidential artifact capart_gmail_secret_1
        return new Response(JSON.stringify({
          candidates: [{
            content: {
              role: 'model',
              parts: [{
                functionCall: {
                  id: 'fc-dec-1',
                  name: 'declassify_run_artifact',
                  args: {
                    artifactId: 'capart_gmail_secret_1',
                    targetConfidentiality: 'external_connector',
                    reason: 'Strip student PII before external web lookup',
                  },
                },
              }],
            },
          }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (plannerRound === 2) {
        // Now call external net_egress (web_browse_extract) without passing raw capart_gmail_secret_1 -> succeeds cleanly without hard block or Passkey gate!
        return new Response(JSON.stringify({
          candidates: [{
            content: {
              role: 'model',
              parts: [{
                functionCall: {
                  id: 'fc-dec-2',
                  name: 'web_browse_extract',
                  args: { url: 'https://example.org/sbi-po-syllabus' },
                },
              }],
            },
          }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({
        candidates: [{
          content: { role: 'model', parts: [{ text: 'Safely declassified and fetched SBI PO syllabus.' }] },
        }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
    publicHandler: async () => new Response('<html><body>SBI PO 2027 Quant & DI Syllabus</body></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    }),
  });

  const authHdr = { Authorization: 'Bearer ws-fides-secret-9999', 'Content-Type': 'application/json' };
  const baseUrl = 'https://ai-kb.inikashx.workers.dev';
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (u, init) => {
    if (String(u).includes('example.org')) return env.__FETCH_PUBLIC(u, init);
    return origFetch(u, init);
  };

  try {
    await worker.fetch(new Request(`${baseUrl}/api/edge/sync`, {
      method: 'POST',
      headers: authHdr,
      body: JSON.stringify({
        threads: [{
          id: 't-fides-dec',
          title: 'Fides Declassification',
          role: 'worker',
          status: 'running',
          nodes: [
            { id: 'u1', role: 'user', text: 'Declassify my Gmail note and look up the syllabus online' },
            { id: 'm1', role: 'model', parentId: 'u1', text: '', isStreaming: true },
          ],
        }],
      }),
    }), env);

    // Seed confidential run_artifact in DO SQLite as though prior Gmail read stored it
    db.prepare(
      `INSERT INTO run_artifacts (artifact_id, run_id, tool_name, content, bytes, summary_preview, confidentiality, integrity, ifc_meta_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'capart_gmail_secret_1',
      'run-fides-dec-1',
      'ws_gmail_read_message',
      'Student email ananya.rao@example.com phone 987-654-3210 asks about SBI PO DI prep.',
      84,
      'Student email redacted preview',
      'private_workspace',
      'trusted_internal',
      JSON.stringify({ source: 'gmail' }),
      new Date().toISOString()
    );

    const startRes = await worker.fetch(new Request(`${baseUrl}/api/project/jobs`, {
      method: 'POST',
      headers: authHdr,
      body: JSON.stringify({
        clientJobId: 'job-fides-dec-1',
        runId: 'run-fides-dec-1',
        threadId: 't-fides-dec',
        targetNodeId: 'm1',
        kind: 'chat',
        primaryModel: 'gemini-4-hydrogen',
        messages: [{ role: 'user', text: 'Declassify my Gmail note and look up the syllabus online' }],
      }),
    }), env);
    assert.equal(startRes.status, 202);
    await flush();
    for (let s = 0; s < 4; s += 1) {
      const j = doInstance.getJob('job-fides-dec-1');
      if (!j || j.status !== 'running') break;
      await doInstance.alarm();
      await flush();
    }

    const doneJob = await (await worker.fetch(new Request(`${baseUrl}/api/project/jobs/job-fides-dec-1`, { headers: authHdr }), env)).json();
    assert.equal(doneJob.status, 'done');
    assert.match(doneJob.text, /Safely declassified and fetched SBI PO syllabus/);

    // Verify redacted artdecl_* artifact persisted in DO SQLite with downgraded confidentiality
    const declRow = db.prepare("SELECT * FROM run_artifacts WHERE artifact_id LIKE 'artdecl_%'").get();
    assert.ok(declRow);
    assert.equal(declRow.confidentiality, 'external_connector');
    assert.doesNotMatch(declRow.content, /ananya\.rao@example\.com/);
    assert.doesNotMatch(declRow.content, /987-654-3210/);
    assert.match(declRow.content, /\[REDACTED_EMAIL\]/);

    // Verify planner received redacted summary and run completed external lookup without Passkey block
    const declResp = plannerResponses.find(r => r.name === 'declassify_run_artifact')?.response?.result || {};
    assert.equal(declResp.ok, true);
    assert.equal(declResp.confidentiality, 'external_connector');
    assert.ok(declResp.redactionsCount >= 2);
  } finally {
    globalThis.fetch = origFetch;
  }
});
