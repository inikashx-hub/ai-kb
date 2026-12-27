import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildApprovalPushPayload,
  createPushActionToken,
  doesApprovalRequireInput,
  verifyPushActionToken,
} from '../web/lib/duet-core.mjs';
import { createLocalEdgeRouter } from '../server-edge.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

test('duet-core: scoped push action token creation, verification, expiry & mismatch rejection', async () => {
  const secret = 'test-signing-secret-0123456789abcdef';
  const now = 1_760_000_000_000;
  const token = await createPushActionToken(
    { jobId: 'job-101', approvalId: 'appr-202', runId: 'run-101', threadId: 'thr-9' },
    secret,
    120_000,
    now
  );

  const okRes = await verifyPushActionToken(token, secret, {
    expectedJobId: 'job-101',
    expectedApprovalId: 'appr-202',
    nowMs: now + 5_000,
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.payload.jobId, 'job-101');
  assert.equal(okRes.payload.approvalId, 'appr-202');

  const expiredRes = await verifyPushActionToken(token, secret, {
    expectedJobId: 'job-101',
    expectedApprovalId: 'appr-202',
    nowMs: now + 130_000,
  });
  assert.equal(expiredRes.ok, false);
  assert.equal(expiredRes.reason, 'expired');

  const wrongJob = await verifyPushActionToken(token, secret, {
    expectedJobId: 'job-other',
    expectedApprovalId: 'appr-202',
    nowMs: now + 1_000,
  });
  assert.equal(wrongJob.ok, false);
  assert.equal(wrongJob.reason, 'job_mismatch');

  const wrongApproval = await verifyPushActionToken(token, secret, {
    expectedJobId: 'job-101',
    expectedApprovalId: 'appr-other',
    nowMs: now + 1_000,
  });
  assert.equal(wrongApproval.ok, false);
  assert.equal(wrongApproval.reason, 'approval_mismatch');

  const tampered = `${token.slice(0, -2)}AA`;
  const badSig = await verifyPushActionToken(tampered, secret, {
    expectedJobId: 'job-101',
    nowMs: now + 1_000,
  });
  assert.equal(badSig.ok, false);
  assert.equal(badSig.reason, 'invalid_signature');

  const nanNow = await verifyPushActionToken(token, secret, {
    expectedJobId: 'job-101',
    nowMs: Number.NaN,
  });
  assert.equal(nanNow.ok, false);
  assert.equal(nanNow.reason, 'expired');

  const infNow = await verifyPushActionToken(token, secret, {
    expectedJobId: 'job-101',
    nowMs: Number.POSITIVE_INFINITY,
  });
  assert.equal(infNow.ok, false);
  assert.equal(infNow.reason, 'expired');
});

test('duet-core: doesApprovalRequireInput & buildApprovalPushPayload', () => {
  assert.equal(
    doesApprovalRequireInput({
      kind: 'mcp_write',
      toolName: 'calendar_create_event',
      args: { title: 'Mock Review', start: '2026-12-14T10:00:00Z' },
      inputSchema: { required: ['title', 'start'] },
    }),
    false
  );

  assert.equal(doesApprovalRequireInput({ kind: 'browser_takeover' }), true);
  assert.equal(doesApprovalRequireInput({ category: 'sandbox', isClientSandbox: true }), true);
  assert.equal(doesApprovalRequireInput({ dlpWarning: 'Detected PAN pattern' }), true);
  assert.equal(
    doesApprovalRequireInput({
      kind: 'mcp_write',
      args: { title: 'Send' },
      inputSchema: { required: ['title', 'recipient'] },
    }),
    true
  );

  const bgPush = buildApprovalPushPayload({
    title: 'Confirm write',
    jobId: 'job-55',
    approvalId: 'appr-77',
    threadId: 'thr-3',
    toolName: 'gmail_send_draft',
    actionToken: 'tok-abc',
  });
  assert.equal(bgPush.requiresInput, false);
  assert.equal(bgPush.url, '/?mode=home&focusApproval=appr-77&thread=thr-3');
  assert.equal(bgPush.resolveUrl, '/api/project/jobs/job-55/resolve-tool');
  assert.equal(bgPush.actionToken, 'tok-abc');
  assert.deepEqual(
    bgPush.actions.map(a => a.action),
    ['approve', 'deny']
  );
  assert.equal(bgPush.actions[0].title, 'Approve');

  const interactivePush = buildApprovalPushPayload({
    jobId: 'job-56',
    approvalId: 'appr-78',
    pendingToolAction: { dlpWarning: 'Potential secret' },
  });
  assert.equal(interactivePush.requiresInput, true);
  assert.equal(interactivePush.actions[0].title, 'Review & Approve');
});

test('server-edge: single-use push action token enforcement rejects replay', async () => {
  const edge = createLocalEdgeRouter({ dbPath: ':memory:', startScheduler: false });
  try {
    const token = await edge.issuePushActionToken({
      jobId: 'job-edge-1',
      approvalId: 'appr-edge-1',
      runId: 'run-edge-1',
      threadId: 'thr-edge-1',
    });
    const first = await edge.verifyAndConsumePushActionToken(token, {
      expectedJobId: 'job-edge-1',
      expectedApprovalId: 'appr-edge-1',
    });
    assert.equal(first.ok, true);

    const replay = await edge.verifyAndConsumePushActionToken(token, {
      expectedJobId: 'job-edge-1',
      expectedApprovalId: 'appr-edge-1',
    });
    assert.equal(replay.ok, false);
    assert.equal(replay.reason, 'already_used');
  } finally {
    edge.close();
  }
});

test('sw.js & runtimes implement background Approve/Deny push action protocol', () => {
  const swCode = fs.readFileSync(path.join(ROOT_DIR, 'sw.js'), 'utf8');
  assert.match(swCode, /action === "approve" \|\| action === "deny"/);
  assert.match(swCode, /"X-Push-Action-Token"/);
  assert.match(swCode, /type:\s*"approval_resolved"/);
  assert.match(swCode, /data\.requiresInput/);
  assert.match(swCode, /\/?mode=home/);

  const serverCode =
    fs.readFileSync(path.join(ROOT_DIR, 'server.js'), 'utf8') +
    '\n' +
    fs.readFileSync(path.join(ROOT_DIR, 'server-orchestrator.mjs'), 'utf8');
  assert.match(serverCode, /verifyAndConsumePushActionToken/);
  assert.match(serverCode, /Approval ID mismatch or stale notification/);
  assert.match(serverCode, /type:\s*'approval_resolved'/);

  const workerCode = [
    fs.readFileSync(path.join(ROOT_DIR, 'workers/worker-workspace/worker.mjs'), 'utf8'),
    fs.readFileSync(path.join(ROOT_DIR, 'workers/worker-workspace/lib/http-router.mjs'), 'utf8'),
  ].join('\n');
  assert.match(workerCode, /X-Push-Action-Token/);
  assert.match(workerCode, /verifyAndConsumePushActionToken/);
  assert.match(workerCode, /type:\s*"approval_resolved"/);
});

test('Unified Home view parity & diagnostic acronym isolation inside #advancedInspectorDrawer', () => {
  const idx = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
  const tpl = fs.readFileSync(path.join(ROOT_DIR, 'web/template.html'), 'utf8');

  const idxBody = idx.slice(idx.indexOf('<body>'), idx.indexOf('<script id="kb-data"'));
  const tplBody = tpl.slice(tpl.indexOf('<body>'), tpl.indexOf('<script id="kb-data"'));
  assert.equal(idxBody, tplBody, 'index.html and web/template.html bodies must remain identical');

  // Default Home view assertions
  assert.match(idx, /class="mode-btn active" data-mode="home"/);
  assert.match(idx, /<section id="view-packs" class="hidden">/);
  assert.ok(idx.includes('<section id="view-tutor">'), '#view-tutor should be visible by default');
  assert.match(idx, /id="homePriorityDeck"/);
  assert.match(idx, /id="homeApprovalsFeed"/);
  assert.match(idx, /id="homeBriefStrip"/);
  assert.match(idx, /id="mobileBottomNav"/);

  // Hidden Inspector Drawer & complete containment of security/research acronyms in HTML
  const drawerStart = idx.indexOf('<aside class="auth-modal-backdrop hidden" id="advancedInspectorDrawer"');
  const drawerEnd = idx.indexOf('</aside>', drawerStart);
  assert.ok(drawerStart > 0 && drawerEnd > drawerStart, '#advancedInspectorDrawer must exist and start hidden');
  const inspectorSegment = idx.slice(drawerStart, drawerEnd);
  assert.match(inspectorSegment, /class="auth-modal-backdrop hidden"/);

  const outsideInspector = idx.slice(0, drawerStart) + idx.slice(drawerEnd, idx.indexOf('<script id="kb-data"'));
  const diagnosticPattern = /\b(POSDP|ShieldMCP|QBAT|AttestMCP|MCPInspect|SEMFW)\b/;
  assert.equal(
    diagnosticPattern.test(outsideInspector),
    false,
    `Diagnostic jargon leaked outside #advancedInspectorDrawer: ${outsideInspector.match(diagnosticPattern)?.[0] || ''}`
  );
});
