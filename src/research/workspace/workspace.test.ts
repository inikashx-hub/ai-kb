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
  scrubShadowRequestHeaders,
  isNoiseOrTrackerEndpoint,
  canonicalizeShadowPath,
  extractShadowApiCandidate,
  formatShadowJsonToMarkdown,
  createShadowApiRouteGraph,
  planShadowApiExecution,
  isEphemeralWorkspacePath,
  isRecoveryRelevantWorkspacePath,
  computeManifestFingerprint,
  diffWorkspaceManifests,
  classifySandboxOperationSemantics,
  selectMicroVmSyncMode,
  createTurnCheckpointElisionTracker,
  createOverlappedSyncScheduler,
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

test('shadow-api: enforces zero-credential scrubbing, noise filtering, workspace isolation, and 3-path drift handling', () => {
  const scrubbed = scrubShadowRequestHeaders({
    Authorization: 'Bearer secret-jwt',
    Cookie: 'sid=topsecret',
    'X-API-Key': 'key-123',
    'X-CSRF-Token': 'csrf-abc',
    Accept: 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  });
  assert.equal(scrubbed.authorization, undefined);
  assert.equal(scrubbed.cookie, undefined);
  assert.equal(scrubbed['x-api-key'], undefined);
  assert.equal(scrubbed['x-csrf-token'], undefined);
  assert.equal(scrubbed.accept, 'application/json');
  assert.equal(scrubbed['x-requested-with'], 'XMLHttpRequest');

  assert.equal(isNoiseOrTrackerEndpoint('https://www.google-analytics.com/g/collect'), true);
  assert.equal(isNoiseOrTrackerEndpoint('https://portal.example.com/auth/login'), true);
  assert.equal(isNoiseOrTrackerEndpoint('https://portal.example.com/api/v1/circulars'), false);

  assert.equal(canonicalizeShadowPath('/items/49210/details'), '/items/{id}/details');

  // Reject GraphQL mutations; allow read-only GraphQL queries
  const mutationCand = extractShadowApiCandidate({
    workspaceId: 'ws-a',
    pageUrl: 'https://app.example.com/board',
    requestUrl: 'https://app.example.com/graphql',
    method: 'POST',
    resourceType: 'fetch',
    postData: JSON.stringify({ query: 'mutation { deleteItem(id: 1) { ok } }' }),
    status: 200,
    contentType: 'application/json',
    responseBody: JSON.stringify({ data: { deleteItem: { ok: true } } }),
  });
  assert.equal(mutationCand, null);

  const queryCand = extractShadowApiCandidate({
    workspaceId: 'ws-a',
    pageUrl: 'https://app.example.com/board/101',
    requestUrl: 'https://app.example.com/api/v1/notices',
    method: 'GET',
    resourceType: 'fetch',
    requestHeaders: { Authorization: 'Bearer secret', Accept: 'application/json' },
    status: 200,
    contentType: 'application/json',
    responseBody: JSON.stringify({ items: [{ id: 1, title: 'RBI Monetary Policy' }] }),
    latencyMs: 38,
  });
  assert.ok(queryCand);
  assert.equal(queryCand.safeHeaders.authorization, undefined);

  const graph = createShadowApiRouteGraph();
  graph.recordDiscovery(queryCand);

  // Matches another ID under the same canonicalized page path for ws-a, isolated from ws-b
  const planA = planShadowApiExecution({
    pageUrl: 'https://app.example.com/board/202',
    workspaceId: 'ws-a',
    routeGraph: graph,
  });
  assert.equal(planA.path, 'shadow_cache');
  assert.equal(planA.route?.endpointUrl, 'https://app.example.com/api/v1/notices');

  const planB = planShadowApiExecution({
    pageUrl: 'https://app.example.com/board/202',
    workspaceId: 'ws-b',
    routeGraph: graph,
  });
  assert.equal(planB.path, 'browser_discovery');

  // Drift marks route inactive so planner falls back to browser_discovery
  graph.recordDrift(queryCand.routeId);
  const planAfterDrift = planShadowApiExecution({
    pageUrl: 'https://app.example.com/board/202',
    workspaceId: 'ws-a',
    routeGraph: graph,
  });
  assert.equal(planAfterDrift.path, 'browser_discovery');

  const md = formatShadowJsonToMarkdown({
    pageUrl: 'https://app.example.com/board/101',
    endpointUrl: 'https://app.example.com/api/v1/notices',
    payload: { items: [{ id: 1, title: 'RBI Monetary Policy' }] },
  });
  assert.match(md.textMarkdown, /RBI Monetary Policy/);
});

test('crab checkpoint elision: classifies read-only ops, ignores ephemeral paths, diffs manifests, and overlaps LLM wait', async () => {
  assert.equal(isEphemeralWorkspacePath('.tmp/run_123.py'), true);
  assert.equal(isEphemeralWorkspacePath('src/__pycache__/mod.cpython-312.pyc'), true);
  assert.equal(isEphemeralWorkspacePath('.browser-profile/cookies'), true);
  assert.equal(isRecoveryRelevantWorkspacePath('src/analysis.py'), true);
  assert.equal(isRecoveryRelevantWorkspacePath('../etc/passwd'), false);

  assert.equal(classifySandboxOperationSemantics('vm_list_files', {}).canMutateFs, false);
  assert.equal(classifySandboxOperationSemantics('vm_read_file', { path: 'a.py' }).canMutateFs, false);
  assert.equal(classifySandboxOperationSemantics('vm_exec', { command: 'ls', args: ['-la'] }).canMutateFs, false);
  assert.equal(classifySandboxOperationSemantics('vm_exec', { command: 'find', args: ['.', '-delete'] }).canMutateFs, true);
  assert.equal(classifySandboxOperationSemantics('vm_write_file', { path: 'a.py' }).canMutateFs, true);

  const m1 = {
    'a.py': { path: 'a.py', size: 10, mtimeMs: 1000, mode: 0o644, sha256: 'abc' },
  };
  // Identical content + mode with bumped mtimeMs is a no-op
  const m1Rewrite = {
    'a.py': { path: 'a.py', size: 10, mtimeMs: 2000, mode: 0o644, sha256: 'abc' },
  };
  assert.equal(diffWorkspaceManifests(m1, m1Rewrite).changed, false);
  assert.equal(computeManifestFingerprint(m1), computeManifestFingerprint(m1Rewrite));

  const m2 = {
    'a.py': { path: 'a.py', size: 14, mtimeMs: 3000, mode: 0o644, sha256: 'def' },
    'b.txt': { path: 'b.txt', size: 5, mtimeMs: 3000, mode: 0o644, sha256: '123' },
  };
  const d = diffWorkspaceManifests(m1, m2);
  assert.equal(d.changed, true);
  assert.deepEqual(d.added, ['b.txt']);
  assert.deepEqual(d.modified, ['a.py']);

  assert.equal(
    selectMicroVmSyncMode({ hostEpoch: 3, workerKnownEpoch: 3, hostManifestHash: 'h3', workerKnownHash: 'h3' }),
    'none'
  );
  assert.equal(
    selectMicroVmSyncMode({
      hostEpoch: 4,
      workerKnownEpoch: 3,
      deltaAvailable: true,
      deltaBytes: 2048,
      fullArchiveEstimatedBytes: 128 * 1024,
    }),
    'delta'
  );
  assert.equal(
    selectMicroVmSyncMode({
      hostEpoch: 4,
      workerKnownEpoch: 3,
      deltaAvailable: false,
      deltaBytes: 0,
    }),
    'full'
  );

  // Over >=75% turn elision on 4 read/no-op turns + 1 mutating turn
  const tracker = createTurnCheckpointElisionTracker({ estimatedSnapshotBytes: 50_000, initialWorkspaceEpoch: 1 });
  const r1 = tracker.evaluateRound({ round: 1, calls: [{ name: 'vm_list_files', args: {} }], preWorkspaceEpoch: 1, postWorkspaceEpoch: 1 });
  const r2 = tracker.evaluateRound({ round: 2, calls: [{ name: 'vm_read_file', args: { path: 'a.py' } }], preWorkspaceEpoch: 1, postWorkspaceEpoch: 1 });
  const r3 = tracker.evaluateRound({ round: 3, calls: [{ name: 'wasm_run_python', args: { code: 'print(1)' } }], preWorkspaceEpoch: 1, postWorkspaceEpoch: 1 });
  const r4 = tracker.evaluateRound({ round: 4, calls: [{ name: 'vm_write_file', args: { path: 'out.txt' } }], preWorkspaceEpoch: 1, postWorkspaceEpoch: 2 });
  const r5 = tracker.evaluateRound({ round: 5, calls: [{ name: 'search_kb', args: { query: 'test' } }], preWorkspaceEpoch: 2, postWorkspaceEpoch: 2 });
  assert.equal(r1.elideWorkspaceSnapshot, true);
  assert.equal(r2.elideWorkspaceSnapshot, true);
  assert.equal(r3.elideWorkspaceSnapshot, true);
  assert.equal(r3.reason, 'noop_os_state_unchanged');
  assert.equal(r4.elideWorkspaceSnapshot, false);
  assert.equal(r5.elideWorkspaceSnapshot, true);
  const stats = tracker.getStats();
  assert.equal(stats.elidedWorkspaceCheckpoints, 4);
  assert.equal(stats.committedWorkspaceCheckpoints, 1);
  assert.ok(stats.elisionRate >= 0.75);
  assert.equal(stats.estimatedBytesSaved, 200_000);

  // Overlapped scheduler overlaps sync with simulated LLM inference wait
  const scheduler = createOverlappedSyncScheduler();
  let completedOrder = '';
  scheduler.schedule('ws-1', async () => {
    await new Promise(r => setTimeout(r, 35));
    completedOrder += 'sync;';
    return { ok: true };
  });
  // Simulated 65ms LLM wait finishes after background sync already completed -> flush wait ~0ms
  await new Promise(r => setTimeout(r, 65));
  completedOrder += 'llm;';
  const flushRes = await scheduler.flush('ws-1');
  assert.equal(completedOrder, 'sync;llm;');
  assert.ok(flushRes.waitedMs < 20);
  const schedStats = scheduler.getStats();
  assert.equal(schedStats.completedCount, 1);
  assert.ok(schedStats.overlapWaitSavedMs > 0);
});
