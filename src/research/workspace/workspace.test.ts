import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKSPACE_SLOTS,
  normalizeWorkspaceSlotId,
  resolveWorkspaceSlots,
  extractTransientWorkspaceTokens,
  isWorkspaceWriteTool,
  createEmptyWorkspaceVault,
  upsertVaultSlotRecords,
  markVaultSlotExpired,
  normalizeIngestedEvent,
  computeEventDedupHash,
  decodePubSubPushMessage,
  evaluateGmailAlertEvent,
  DEFAULT_SESSION_TTL_MS,
  createSignedSessionToken,
  verifySignedSessionToken,
  normalizeRoutineRecord,
  createLocalNodeLease,
  coseKeyToSpkiBase64,
  derEcdsaToP1363,
  planSchedulerTick,
  computeNextWorkflowDeadlineMs,
  createEdgeStateCore,
  isWebRunnerTool,
  normalizeCanvasPointerCoordinates,
  isSensitiveBrowserField,
  validateSandboxArgs,
  sanitizeScratchFilename,
  buildUstarTar,
  parseUstarTar,
  isCodingTool,
  getCodingToolDeclarations,
  resolveDeployDataPaths,
  buildRuntimeReadinessSummary,
} from './index.js';

test('workspace core & vault handle multi-slot routing and lifecycle states cleanly', () => {
  assert.equal(WORKSPACE_SLOTS.length >= 2, true);
  const firstSlotId = WORKSPACE_SLOTS[0].id;
  assert.equal(normalizeWorkspaceSlotId(firstSlotId), firstSlotId);
  const slots = resolveWorkspaceSlots([{ id: 'work', label: 'Work Account' }]);
  assert.equal(slots[0].id, 'work');
  assert.equal(isWorkspaceWriteTool('ws_gmail_send_draft'), true);

  const tokens = extractTransientWorkspaceTokens(
    JSON.stringify({ [firstSlotId]: 'tok_abc_12345678901234567890' })
  );
  assert.equal(tokens[firstSlotId], 'tok_abc_12345678901234567890');

  const empty = createEmptyWorkspaceVault(1_000_000);
  const { vault, updatedSlots } = upsertVaultSlotRecords(
    empty,
    { slot: firstSlotId, accessToken: 'ya29.test_access_token_value', email: 'user@example.com' },
    { packId: 'default', nowMs: 1_000_000 }
  );
  assert.deepEqual(updatedSlots, [firstSlotId]);
  assert.equal(vault.packs.default[firstSlotId].status, 'connected');

  const expired = markVaultSlotExpired(vault, { packId: 'default', slot: firstSlotId, nowMs: 2_000_000 });
  assert.equal(expired.vault.packs.default[firstSlotId].status, 'expired');
});

test('event ingestion normalizes webhooks, Pub/Sub alerts, and dedup hashes', () => {
  const hash1 = computeEventDedupHash({ sourceKind: 'webhook_event', sourceId: 's1', externalId: 'ext1' });
  const hash2 = computeEventDedupHash({ sourceKind: 'webhook_event', sourceId: 's1', externalId: 'ext1' });
  assert.equal(hash1, hash2);

  const pubsub = decodePubSubPushMessage({
    message: { data: Buffer.from(JSON.stringify({ emailAddress: 'a@b.com', historyId: '99' })).toString('base64') },
  });
  assert.equal(pubsub.historyId, '99');

  const ev = normalizeIngestedEvent({ sourceKind: 'gmail_alert', title: 'Urgent Invoice', urgency: 'urgent' });
  assert.equal(ev.urgency, 'urgent');

  const alert = evaluateGmailAlertEvent({ subject: 'Urgent wire approval', from: 'boss@corp.com' });
  assert.equal(typeof alert.expectedUtility, 'number');
});

test('duet crypto, routines, passkeys, and edge-storage scheduler helpers work deterministically', async () => {
  assert.equal(DEFAULT_SESSION_TTL_MS > 0, true);
  const secret = 'duet-signing-secret-material-32!!';
  const signed = await createSignedSessionToken(
    { sid: 'sess-1', sub: 'user-1', method: 'passcode', label: 'Dev' },
    secret,
    60_000,
    1_000_000
  );
  const verified = await verifySignedSessionToken(signed, secret, 1_005_000);
  assert.equal(verified.ok, true);

  const routine = normalizeRoutineRecord({ title: 'Daily Digest', scheduleKind: 'daily', scheduleValue: '06:00', goalPrompt: 'Summarize' });
  assert.equal(routine.title, 'Daily Digest');

  const lease = createLocalNodeLease({ label: 'Laptop', platform: 'linux' });
  assert.equal(typeof lease.nodeId, 'string');

  const spki = coseKeyToSpkiBase64({ 1: 2, 3: -7, '-1': 1, '-2': new Uint8Array(32).fill(1), '-3': new Uint8Array(32).fill(2) });
  assert.equal(spki.kty, 2);
  assert.equal(derEcdsaToP1363(new Uint8Array(64).fill(7)).length, 64);

  const deadline = computeNextWorkflowDeadlineMs({ nowMs: 1000, waitUntilMs: 5000 });
  assert.equal(deadline.delayMs > 0, true);

  const tick = planSchedulerTick({ nextWakeMs: 2000, nowMs: 1000 });
  assert.equal(typeof tick, 'object');
  const busyTick = planSchedulerTick({
    nowMs: 1_000_000,
    lastConsolidateMs: 500_000,
    lastUserActivityMs: 990_000,
    activeRunsCount: 0,
  });
  assert.equal(busyTick.runKgConsolidation, false);
  const activeRunTick = planSchedulerTick({
    nowMs: 1_000_000,
    lastConsolidateMs: 500_000,
    lastUserActivityMs: 100_000,
    activeRunsCount: 1,
  });
  assert.equal(activeRunTick.runKgConsolidation, false);
  const offPeakTick = planSchedulerTick({
    nowMs: 1_000_000,
    lastConsolidateMs: 500_000,
    lastUserActivityMs: 700_000,
    activeRunsCount: 0,
  });
  assert.equal(offPeakTick.runKgConsolidation, true);
  assert.equal(offPeakTick.isOffPeakIdle, true);
  assert.equal(typeof createEdgeStateCore, 'function');
});

test('web-runner, browser-stream, sandbox, archive, coding, and deploy helpers enforce invariants', () => {
  assert.equal(isWebRunnerTool('web_browse_extract'), true);

  const coords = normalizeCanvasPointerCoordinates({ clientX: 640, clientY: 380, rectWidth: 1280, rectHeight: 760 });
  assert.deepEqual(coords, { x: 640, y: 380 });
  assert.equal(isSensitiveBrowserField({ type: 'password' }), true);

  const check = validateSandboxArgs('wasm_run_python', { code: 'print(1 + 1)' });
  assert.equal(check.ok, true);
  assert.equal(sanitizeScratchFilename('../etc/passwd'), '');
  assert.equal(sanitizeScratchFilename('report_1.csv'), 'report_1.csv');

  const tar = buildUstarTar([{ path: 'notes/readme.txt', data: 'hello sandbox' }]);
  const parsed = parseUstarTar(tar);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].path, 'notes/readme.txt');

  assert.equal(isCodingTool('code_exec'), true);
  assert.equal(getCodingToolDeclarations().length >= 5, true);

  const paths = resolveDeployDataPaths({ rootDir: '/srv/app' });
  assert.ok(paths.sqlitePath.includes('srv/app'));
  const summary = buildRuntimeReadinessSummary({ hasGeminiKey: true });
  assert.equal(typeof summary, 'object');
});
