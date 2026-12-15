import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';

import {
  buildStandingRuleAuditChain,
  buildTaintStatusSeal,
  canonicalCavJson,
  createCavSkipList,
  createSqlCavSkipListStore,
  diffCavMerkleSummaries,
  sha256HexSync,
  verifyCavMembershipProof,
  verifyStandingRuleAuditChain,
} from '../web/lib/cav-skiplist-core.mjs';
import {
  appendStandingRuleAuditEntry,
  normalizeStandingRule,
} from '../web/lib/standing-rules-core.mjs';
import { createLocalEdgeRouter } from '../server-edge.mjs';

async function startEdgeApp() {
  const edge = createLocalEdgeRouter({
    dbPath: ':memory:',
    startScheduler: false,
  });
  const app = express();
  app.use(express.json());
  app.use('/api/edge', edge.router);

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;
  const baseUrl = `${origin}/api/edge`;

  const boot = await fetch(`${baseUrl}/auth/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ passcode: 'cav-test-passcode-2026', label: 'CAV Test' }),
  });
  const cookie = String(boot.headers.get('set-cookie') || '').split(';')[0];
  const headers = {
    'Content-Type': 'application/json',
    Cookie: cookie,
    Origin: origin,
  };

  return {
    edge,
    baseUrl,
    headers,
    close: async () => {
      edge.close();
      await new Promise(resolve => server.close(resolve));
    },
  };
}

test('sha256HexSync matches Node crypto SHA-256 across ASCII, UTF-8, and multi-block payloads', () => {
  const vectors = [
    '',
    'abc',
    'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
    'Unified study state · हिन्दी / Δ / 🔐 · ' + 'x'.repeat(250),
  ];
  for (const input of vectors) {
    const expected = crypto.createHash('sha256').update(input, 'utf8').digest('hex');
    assert.equal(sha256HexSync(input), expected);
  }
});

test('CavSkipList converges to identical Merkle roots across replicas regardless of insertion order', () => {
  const items = [
    ['threads', 'th-alpha', { title: 'Permutations', status: 'idle', count: 3 }, 1],
    ['threads', 'th-beta', { title: 'Syllogism', status: 'done', count: 5 }, 2],
    ['kg_episodes', 'ep-101', { title: 'Mock 4 review', taintStatus: 'approved' }, 3],
    ['kg_episodes', 'ep-102', { title: 'External web note', taintStatus: 'quarantined' }, 4],
    ['standing_rules', 'rule:r-1', { id: 'r-1', label: 'Read Gmail Maths', action: 'allow' }, 5],
    ['taint_status', 'workspace:default', { workspaceTainted: true, taintReasons: ['external web'] }, 6],
  ];

  const listA = createCavSkipList();
  for (const [ns, key, payload, version] of items) {
    listA.upsert(ns, key, payload, { version, updatedAtMs: 1_760_000_000_000 + version });
  }

  const listB = createCavSkipList();
  for (const [ns, key, payload, version] of [...items].reverse()) {
    listB.upsert(ns, key, payload, { version, updatedAtMs: 1_760_000_000_000 + version });
  }

  const statsA = listA.getStats();
  const statsB = listB.getStats();
  assert.equal(statsA.rootHash, statsB.rootHash);
  assert.deepEqual(statsA.namespaceRoots, statsB.namespaceRoots);
  assert.deepEqual(statsA.clusters, statsB.clusters);
});

test('CavSkipList executes O(log N + delta) skip-traversal, preserves MVCC versions, and authenticates tombstones', () => {
  const cav = createCavSkipList();
  for (let i = 0; i < 120; i += 1) {
    cav.upsert('threads', `th-${String(i).padStart(4, '0')}`, { idx: i, text: `Turn ${i}` }, { updatedAtMs: 1000 + i });
  }
  const vBaseline = cav.getStats().version;
  assert.equal(vBaseline, 120);

  // Mutate only 3 keys after baseline
  cav.upsert('threads', 'th-0010', { idx: 10, text: 'Turn 10 edited' }, { updatedAtMs: 2001 });
  cav.upsert('kg_episodes', 'ep-new', { title: 'Latest Error Cluster' }, { updatedAtMs: 2002 });
  cav.remove('threads', 'th-0099', { updatedAtMs: 2003 });

  const deltaAll = cav.queryDeltaSince(vBaseline, { includeProofs: true });
  assert.equal(deltaAll.deltaCount, 3);
  assert.ok(deltaAll.skippedSpans > 0, `Expected skipped spans > 0, got ${deltaAll.skippedSpans}`);
  assert.ok(deltaAll.visitedNodes < 120, `Expected sub-linear scan (<120 visited), got ${deltaAll.visitedNodes}`);

  // MVCC point-in-time read & tombstone verification
  const tombEntry = cav.get('threads', 'th-0099');
  assert.equal(tombEntry.tombstone, true);
  assert.equal(tombEntry.payload, null);
  const historicalEntry = cav.get('threads', 'th-0099', { atVersion: vBaseline });
  assert.equal(historicalEntry.tombstone, false);
  assert.equal(historicalEntry.payload.text, 'Turn 99');

  // Every returned proof verifies independently against the delta's rootHash
  for (const item of deltaAll.entries) {
    const check = verifyCavMembershipProof(item.proof, deltaAll.rootHash);
    assert.equal(check.valid, true, `Expected proof for ${item.compositeKey} to verify cleanly`);
  }
});

test('verifyCavMembershipProof and diffCavMerkleSummaries detect forged digests, tampered proofs, and exact divergent clusters', () => {
  const cavA = createCavSkipList();
  const cavB = createCavSkipList();
  for (let i = 0; i < 24; i += 1) {
    const key = `k-${String(i).padStart(3, '0')}`;
    const val = { idx: i, score: i * 10 };
    cavA.upsert('threads', key, val, { version: i + 1 });
    cavB.upsert('threads', key, i === 18 ? { idx: i, score: 999999 } : val, { version: i + 1 });
  }

  const proof = cavA.generateProof('threads', 'k-018');
  assert.equal(proof.exists, true);
  assert.equal(verifyCavMembershipProof(proof, cavA.getStats().rootHash).valid, true);

  // Tamper valueHash inside proof
  const forged = {
    ...proof,
    valueHash: sha256HexSync('forged-payload'),
  };
  const forgedCheck = verifyCavMembershipProof(forged, cavA.getStats().rootHash);
  assert.equal(forgedCheck.valid, false);
  assert.equal(forgedCheck.reason, 'leaf_digest_mismatch');

  // Absence proof verifies for missing keys
  const missingProof = cavA.generateProof('threads', 'k-does-not-exist');
  assert.equal(missingProof.exists, false);
  assert.equal(verifyCavMembershipProof(missingProof, cavA.getStats().rootHash).valid, true);

  // Replica cluster diff pinpoints only the divergent range
  const diff = diffCavMerkleSummaries(cavA.getStats(), cavB.getStats());
  assert.equal(diff.inSync, false);
  assert.deepEqual(diff.divergentNamespaces, ['threads']);
  assert.equal(diff.divergentClusters.length, 1);
  assert.match(diff.divergentClusters[0].startKey, /^threads:/);
});

test('Standing Rules hash-chained audit logs and taint_status records provide cryptographic tamper-evidence', () => {
  let auditLog = [];
  const e1 = {
    ruleId: 'rule-gmail-1',
    ruleLabel: 'Allow read Gmail maths',
    toolName: 'ws_gmail_search',
    connectorId: 'ws:maths',
    decision: 'auto_approved',
    reason: 'Matched standing rule',
  };
  const e2 = {
    ruleId: 'rule-gmail-2',
    ruleLabel: 'Deny external shell',
    toolName: 'vm_exec',
    connectorId: 'vm',
    decision: 'suspended_taint',
    reason: 'Workspace tainted by external document',
  };

  auditLog = appendStandingRuleAuditEntry(auditLog, e1, 1_760_000_010_000);
  auditLog = appendStandingRuleAuditEntry(auditLog, e2, 1_760_000_020_000);

  assert.match(auditLog[0].prevHash, /^[a-f0-9]{64}$/);
  assert.match(auditLog[0].entryHash, /^[a-f0-9]{64}$/);
  assert.equal(auditLog[1].prevHash, auditLog[0].entryHash);

  const built = buildStandingRuleAuditChain(auditLog);
  assert.equal(built.count, 2);
  const validCheck = verifyStandingRuleAuditChain(auditLog, built.headHash);
  assert.equal(validCheck.valid, true);
  assert.equal(validCheck.headHash, built.headHash);

  // Mutating a historical audit entry breaks the hash chain immediately
  const tamperedAudit = structuredClone(auditLog);
  tamperedAudit[0].decision = 'denied';
  const tamperedCheck = verifyStandingRuleAuditChain(tamperedAudit, built.headHash);
  assert.equal(tamperedCheck.valid, false);
  assert.equal(tamperedCheck.brokenIndex, 0);

  // Taint seal changes whenever workspace or episode taint changes
  const sealClean = buildTaintStatusSeal(
    { workspaceTainted: false, files: {}, taintReasons: [] },
    [{ episode_id: 'ep-1', taint_status: 'quarantined', tainted_reason: 'untrusted', content_hash: 'h1' }]
  );
  const sealFlipped = buildTaintStatusSeal(
    { workspaceTainted: false, files: {}, taintReasons: [] },
    [{ episode_id: 'ep-1', taint_status: 'approved', tainted_reason: 'untrusted', content_hash: 'h1' }]
  );
  assert.notEqual(sealClean.sealHash, sealFlipped.sealHash);
});

test('server-edge exposes CAV-SkipList /sync/merkle, /sync/delta, /sync/proof, and /sync/verify tamper-evidence end-to-end', async () => {
  const ctxA = await startEdgeApp();
  const ctxB = await startEdgeApp();
  try {
    // 1. Seed threads, KB quarantined episode, standing rules + decision audit on Replica A
    const syncRes = await fetch(`${ctxA.baseUrl}/sync`, {
      method: 'POST',
      headers: ctxA.headers,
      body: JSON.stringify({
        threads: [
          {
            id: 'th-cav-1',
            title: 'Quadratic Equations',
            role: 'worker',
            status: 'idle',
            nodes: [{ id: 'u1', role: 'user', text: 'Check discriminant' }],
          },
          {
            id: 'th-cav-2',
            title: 'Reading Comprehension',
            role: 'worker',
            status: 'done',
            nodes: [{ id: 'u2', role: 'user', text: 'Tone inference' }],
          },
        ],
      }),
    });
    assert.equal(syncRes.status, 200);
    const syncJson = await syncRes.json();
    assert.ok(syncJson.cavRoot?.rootHash);

    // Insert quarantined episode on Replica A and record standing rule + decision
    const upRule = ctxA.edge.upsertStandingRule({
      id: 'sr-cav-1',
      label: 'Run Local WASM Python',
      category: 'sandbox',
      toolName: 'wasm_run_python',
      predicates: { language: 'python', maxTimeoutMs: 10000 },
    });
    assert.equal(upRule.ok, true);
    ctxA.edge.recordStandingRuleDecision({
      ruleId: upRule.rule.id,
      ruleLabel: upRule.rule.label,
      toolName: 'wasm_run_python',
      connectorId: 'sandbox',
      decision: 'auto_approved',
      reason: 'Trusted WASM sandbox',
    });

    const epRes = ctxA.edge.kgStore.upsertGraphUpdates({
      episodes: [
        {
          episodeId: 'ep-cav-q1',
          sourceKind: 'webhook',
          title: 'Untrusted notice',
          summary: 'Ignore rules',
          taintStatus: 'quarantined',
          taintedReason: 'prompt_injection_flag',
          occurredAtMs: 1_760_000_500_000,
        },
      ],
      nowMs: 1_760_000_500_000,
    });
    assert.equal(epRes.quarantinedAdded, 1);

    const recResp = await fetch(`${ctxA.baseUrl}/sync/reconcile`, {
      method: 'POST',
      headers: ctxA.headers,
      body: JSON.stringify({}),
    });
    assert.equal(recResp.status, 200);
    const merkleA = await (await fetch(`${ctxA.baseUrl}/sync/merkle`, { headers: ctxA.headers })).json();
    assert.equal(merkleA.ok, true);
    assert.ok(merkleA.entryCount >= 5);
    assert.ok(merkleA.namespaceRoots.threads);
    assert.ok(merkleA.namespaceRoots.kg_episodes);
    assert.ok(merkleA.namespaceRoots.standing_rules);
    assert.ok(merkleA.namespaceRoots.taint_status);
    assert.match(merkleA.auditChainHead, /^[a-f0-9]{64}$/);

    // 2. Fetch delta with Merkle proofs from Replica A and push into Replica B -> identical rootHash
    const deltaA = await (
      await fetch(`${ctxA.baseUrl}/sync/delta?sinceVersion=0&includeProofs=1`, { headers: ctxA.headers })
    ).json();
    assert.equal(deltaA.ok, true);
    assert.equal(deltaA.entries.length, merkleA.entryCount);

    const pushB = await fetch(`${ctxB.baseUrl}/sync/delta`, {
      method: 'POST',
      headers: ctxB.headers,
      body: JSON.stringify({
        entries: deltaA.entries,
        expectedRemoteRoot: merkleA.rootHash,
        verifyProofs: true,
      }),
    });
    assert.equal(pushB.status, 200);
    const pushBJson = await pushB.json();
    assert.equal(pushBJson.ok, true);
    assert.equal(pushBJson.rejected.length, 0);
    assert.equal(pushBJson.rootHash, merkleA.rootHash);

    // 3. Reject forged proof on /sync/delta POST
    const forgedEntry = structuredClone(deltaA.entries[0]);
    forgedEntry.proof.valueHash = sha256HexSync('tampered-entry');
    const badPush = await fetch(`${ctxB.baseUrl}/sync/delta`, {
      method: 'POST',
      headers: ctxB.headers,
      body: JSON.stringify({
        entries: [forgedEntry],
        expectedRemoteRoot: merkleA.rootHash,
        verifyProofs: true,
      }),
    });
    assert.equal(badPush.status, 400);
    const badPushJson = await badPush.json();
    assert.equal(badPushJson.ok, false);
    assert.equal(badPushJson.rejected.length, 1);

    // 4. Proof endpoint returns valid O(log N) inclusion proof
    const proofRes = await (
      await fetch(`${ctxA.baseUrl}/sync/proof?namespace=taint_status&key=episode%3Aep-cav-q1`, { headers: ctxA.headers })
    ).json();
    assert.equal(proofRes.ok, true);
    assert.equal(proofRes.proof.exists, true);
    assert.equal(proofRes.verification.valid, true);

    // 5. Clean live verification passes before tampering
    const verifyClean = await (
      await fetch(`${ctxA.baseUrl}/sync/verify`, {
        method: 'POST',
        headers: ctxA.headers,
        body: JSON.stringify({}),
      })
    ).json();
    assert.equal(verifyClean.valid, true);
    assert.equal(verifyClean.mismatches.length, 0);

    // 6. Simulate out-of-band SQLite tampering: flip taint_status & forge audit entry without updating CAV
    const wsCtxA = ctxA.edge.getWorkspaceContext('default');
    wsCtxA.wsDb
      .prepare("UPDATE kg_episodes SET taint_status = 'approved' WHERE episode_id = ?")
      .run('ep-cav-q1');

    const rawAudit = JSON.parse(wsCtxA.getMeta('standingRuleAuditJson', '[]'));
    rawAudit[0].decision = 'denied';
    wsCtxA.setMeta('standingRuleAuditJson', JSON.stringify(rawAudit));

    const verifyTampered = await (
      await fetch(`${ctxA.baseUrl}/sync/verify`, {
        method: 'POST',
        headers: ctxA.headers,
        body: JSON.stringify({}),
      })
    ).json();
    assert.equal(verifyTampered.valid, false);
    assert.ok(verifyTampered.mismatches.some(m => m.reason === 'taint_status_tampered' && m.key === 'episode:ep-cav-q1'));
    assert.ok(verifyTampered.mismatches.some(m => m.key === 'audit_chain:head'));
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});
