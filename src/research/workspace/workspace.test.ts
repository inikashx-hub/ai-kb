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
  buildDriveListRequest,
  buildDriveListFoldersRequest,
  buildDriveCreateNoteRequest,
  buildDriveUpdateNoteRequest,
  buildGmailSendOrDraftRequest,
  formatWorkspaceToolResultAsCitation,
  buildTasksListRequest,
  buildTasksUpsertRequest,
  matchCodingGlob,
  normalizeWebhookSourceRecord,
  getWorkspaceToolDeclarations,
  executeWorkspaceProxyAction,
  parseCodexOrUnifiedPatch,
  applyHunksToText,
  resolveCodeInspectDispatch,
  isToolAllowedInPlanMode,
  createLeaseRecord,
  extractExportedSignatures,
  checkSymbolSignatureCompatibility,
  normalizePersistentBrowserSessionRecord,
  sanitizeShallowPayloadMeta,
  buildCalendarListRequest,
  formatEditPlanPromptBlock,
  splitCodingShellCommand,
  normalizeSubagentSummary,
  sanitizeTakeoverControlMessage,
  buildDeploymentTemplates,
} from './index.js';
import {
  buildConsoleTaskDagView,
  buildConsoleSubagentView,
  buildConsoleDecisionsView,
} from './coding-console.js';
import {
  computeNextScheduledWakeMs,
  formatRelativeDurationShort,
  buildPhoneOffCatchupDigest,
} from './phone-off-cloud.js';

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

test('Phase-5 P1 fixes: escaping, multipart boundaries, dueIso validation, glob caps, snapshot validation, and hasSecret default', () => {
  // P1-1: Drive query literal escapes backslashes before quotes
  const listReq = buildDriveListRequest({ q: "foo\\'", folderId: 'abc\\' });
  const listQ = new URL(listReq.url).searchParams.get('q') || '';
  assert.ok(listQ.includes("name contains 'foo\\\\\\''"));
  assert.ok(listQ.includes("'abc\\\\' in parents"));

  const folderReq = buildDriveListFoldersRequest({ q: 'notes\\' });
  const folderQ = new URL(folderReq.url).searchParams.get('q') || '';
  assert.ok(folderQ.includes("name contains 'notes\\\\'"));

  // P1-2: Multipart boundaries include random entropy and stay unique across identical payloads
  const note1 = buildDriveCreateNoteRequest({ name: 'n.md', content: 'body --aikb_drive_test' });
  const note2 = buildDriveCreateNoteRequest({ name: 'n.md', content: 'body --aikb_drive_test' });
  assert.notEqual(note1.contentType, note2.contentType);
  const b1 = note1.contentType.split('boundary=')[1] || '';
  assert.ok(b1.length > 20);
  const upd1 = buildDriveUpdateNoteRequest({ fileId: 'f1', content: 'updated body' });
  const upd2 = buildDriveUpdateNoteRequest({ fileId: 'f1', content: 'updated body' });
  assert.notEqual(upd1.contentType, upd2.contentType);

  // P1-3: buildTasksUpsertRequest rejects invalid dueIso cleanly
  assert.throws(() => buildTasksUpsertRequest({ title: 'Study', dueIso: 'not-a-date' }), /dueIso/i);
  const validTask = buildTasksUpsertRequest({ title: 'Study', dueIso: '2026-12-30T10:00:00Z' });
  assert.equal(validTask.body.due, '2026-12-30T10:00:00.000Z');

  // P1-4: matchCodingGlob caps recursive brace expansion and fails closed on pathological patterns
  assert.equal(matchCodingGlob('src/app.ts', 'src/*.{ts,tsx}'), true);
  assert.equal(
    matchCodingGlob('a/b/c/d/e/f/g.ts', '{a,b}/{c,d}/{e,f}/{g,h}/{i,j}/{k,l}/{m,n}.ts'),
    false
  );
  const manyBraces = `{${Array.from({ length: 80 }, (_, i) => `f${i}`).join(',')}}.ts`;
  assert.equal(matchCodingGlob('f0.ts', manyBraces), false);

  // P1-5: shadow-api hydrateSnapshot re-validates method, GraphQL POST body, and pageOrigin
  const graph = createShadowApiRouteGraph();
  const future = Date.now() + 60_000;
  const loaded = graph.hydrateSnapshot([
    {
      routeId: 'bad-method',
      workspaceId: 'ws-1',
      pageOrigin: 'https://example.com',
      pagePathPattern: '/',
      endpointUrl: 'https://example.com/api/items',
      endpointOrigin: 'https://example.com',
      endpointPathPattern: '/api/items',
      method: 'DELETE' as any,
      safeHeaders: {},
      isGraphql: false,
      schemaKeys: ['items'],
      sampleByteSize: 100,
      score: 50,
      health: 'active',
      hits: 0,
      failures: 0,
      discoveredAtMs: Date.now(),
      lastUsedAtMs: Date.now(),
      lastLatencyMs: 10,
      expiresAtMs: future,
    },
    {
      routeId: 'bad-mutation',
      workspaceId: 'ws-1',
      pageOrigin: 'https://example.com',
      pagePathPattern: '/',
      endpointUrl: 'https://example.com/graphql',
      endpointOrigin: 'https://example.com',
      endpointPathPattern: '/graphql',
      method: 'POST',
      postBodyJson: JSON.stringify({ query: 'mutation { dropAll { ok } }' }),
      safeHeaders: {},
      isGraphql: true,
      schemaKeys: ['data'],
      sampleByteSize: 100,
      score: 50,
      health: 'active',
      hits: 0,
      failures: 0,
      discoveredAtMs: Date.now(),
      lastUsedAtMs: Date.now(),
      lastLatencyMs: 10,
      expiresAtMs: future,
    },
    {
      routeId: 'bad-origin',
      workspaceId: 'ws-1',
      pageOrigin: 'javascript:alert(1)',
      pagePathPattern: '/',
      endpointUrl: 'https://example.com/api/items',
      endpointOrigin: 'https://example.com',
      endpointPathPattern: '/api/items',
      method: 'GET',
      safeHeaders: {},
      isGraphql: false,
      schemaKeys: ['items'],
      sampleByteSize: 100,
      score: 50,
      health: 'active',
      hits: 0,
      failures: 0,
      discoveredAtMs: Date.now(),
      lastUsedAtMs: Date.now(),
      lastLatencyMs: 10,
      expiresAtMs: future,
    },
    {
      routeId: 'good-get',
      workspaceId: ' ws-1 ',
      pageOrigin: 'https://example.com/sub',
      pagePathPattern: '/board',
      endpointUrl: 'https://example.com/api/items',
      endpointOrigin: 'https://wrong.example.org',
      endpointPathPattern: '/api/items',
      method: 'GET',
      postBodyJson: '{"stale":true}',
      safeHeaders: { Authorization: 'Bearer nope', Accept: 'application/json' },
      isGraphql: true,
      schemaKeys: ['items'],
      sampleByteSize: 100,
      score: 50,
      health: 'active',
      hits: 0,
      failures: 0,
      discoveredAtMs: Date.now(),
      lastUsedAtMs: Date.now(),
      lastLatencyMs: 10,
      expiresAtMs: future,
    },
  ]);
  assert.equal(loaded, 1);
  const kept = graph.listRoutes()[0];
  assert.equal(kept.routeId, 'good-get');
  assert.equal(kept.workspaceId, 'ws-1');
  assert.equal(kept.pageOrigin, 'https://example.com');
  assert.equal(kept.endpointOrigin, 'https://example.com');
  assert.equal(kept.isGraphql, false);
  assert.equal(kept.postBodyJson, undefined);
  assert.equal(kept.safeHeaders.authorization, undefined);
  assert.equal(kept.safeHeaders.accept, 'application/json');

  // P1-6: normalizeWebhookSourceRecord defaults hasSecret to false when unconfigured
  assert.equal(normalizeWebhookSourceRecord({ label: 'Unconfigured' }).hasSecret, false);
  assert.equal(normalizeWebhookSourceRecord({ label: 'HasHash', secretHash: 'abc' }).hasSecret, true);
  assert.equal(normalizeWebhookSourceRecord({ label: 'Explicit', hasSecret: true }).hasSecret, true);
});

test('Phase-5 P2 fixes: tool defs, slot attribution, patch safety, plan mode, subagents, shadow-api, wake scheduler, browser privacy, ingestion, deploy', async () => {
  // workspace-core: missing Drive tool declarations present
  const toolNames = new Set(getWorkspaceToolDeclarations().map((t: { name: string }) => t.name));
  assert.equal(toolNames.has('ws_drive_list_folders'), true);
  assert.equal(toolNames.has('ws_drive_update_note'), true);

  // workspace-core: executeWorkspaceProxyAction attributes err.slot and handles gmail_search_messages failures + maxResults clamp
  const testSlot = WORKSPACE_SLOTS[0].id;
  const failingFetch = async () => new Response(JSON.stringify({ error: { message: 'boom' } }), { status: 500 });
  await assert.rejects(
    () => executeWorkspaceProxyAction({
      action: 'drive_search_files',
      slot: testSlot,
      tokensMap: { [testSlot]: 'tok_work' },
      fetchFn: failingFetch,
    }),
    (err: { slot?: string }) => err?.slot === testSlot
  );

  let detailFetches = 0;
  const gmailMixFetch = async (url: string) => {
    if (String(url).includes('/messages?')) {
      return new Response(
        JSON.stringify({ messages: Array.from({ length: 30 }, (_, i) => ({ id: `m${i}` })) }),
        { status: 200 }
      );
    }
    detailFetches += 1;
    if (String(url).includes('/messages/m0')) {
      return new Response('temporary failure', { status: 500 });
    }
    return new Response(JSON.stringify({ id: `ok-${detailFetches}`, payload: { headers: [] } }), { status: 200 });
  };
  const gmailRes = await executeWorkspaceProxyAction({
    action: 'gmail_search_messages',
    slot: testSlot,
    args: { maxResults: 99 },
    tokensMap: { [testSlot]: 'tok_work' },
    fetchFn: gmailMixFetch,
  });
  assert.equal(detailFetches, 25);
  assert.equal(gmailRes.skippedCount, 1);
  assert.equal(gmailRes.messages.length, 24);

  const gmail429Fetch = async (url: string) => {
    if (String(url).includes('/messages?')) {
      return new Response(JSON.stringify({ messages: [{ id: 'm1' }] }), { status: 200 });
    }
    return new Response('rate limited', { status: 429 });
  };
  await assert.rejects(
    () => executeWorkspaceProxyAction({
      action: 'gmail_search_messages',
      slot: testSlot,
      tokensMap: { [testSlot]: 'tok_work' },
      fetchFn: gmail429Fetch,
    }),
    (err: { status?: number; httpStatus?: number; slot?: string }) =>
      (err?.httpStatus === 429 || err?.status === 429) && err?.slot === testSlot
  );

  // coding-session: reject traversal, Windows drive prefixes, and NUL bytes in patches
  assert.equal(
    parseCodexOrUnifiedPatch('--- a/../etc/passwd\n+++ b/../etc/passwd\n@@ -1 +1 @@\n-a\n+b').ok,
    false
  );
  assert.equal(
    parseCodexOrUnifiedPatch('--- a/C:/Windows/win.ini\n+++ b/C:/Windows/win.ini\n@@ -1 +1 @@\n-a\n+b').ok,
    false
  );
  assert.equal(
    parseCodexOrUnifiedPatch('--- a/ok.ts\n+++ b/ok\0.ts\n@@ -1 +1 @@\n-a\n+b').ok,
    false
  );

  // coding-session: applyHunksToText inserts at index 0 when oldStart === 0 and preserves empty trailing newline semantics
  const insertAtStart = applyHunksToText('line1\nline2', [{ oldStart: 0, oldLines: [], newLines: ['header'] }]);
  assert.equal(insertAtStart.ok, true);
  if (insertAtStart.ok) assert.equal(insertAtStart.text, 'header\nline1\nline2');

  const insertIntoEmpty = applyHunksToText('', [{ oldStart: 0, oldLines: [], newLines: ['hello'] }]);
  assert.equal(insertIntoEmpty.ok, true);
  if (insertIntoEmpty.ok) assert.equal(insertIntoEmpty.text, 'hello');

  // coding-session: plan mode honors read-only code_inspect actions while keeping code_task_board gated
  assert.equal(isToolAllowedInPlanMode('code_inspect', undefined, { action: 'lsp_rename', params: { dryRun: true } }), true);
  assert.equal(isToolAllowedInPlanMode('code_inspect', undefined, { action: 'lsp_rename', params: { dryRun: false } }), false);
  assert.equal(isToolAllowedInPlanMode('code_inspect', undefined, { action: 'prune_residue', params: { autoRevert: false } }), true);
  assert.equal(isToolAllowedInPlanMode('code_inspect', undefined, { action: 'prune_residue', params: { autoRevert: true } }), false);
  assert.equal(isToolAllowedInPlanMode('code_inspect', undefined, { action: 'task_board', params: { action: 'list' } }), true);
  assert.equal(isToolAllowedInPlanMode('code_inspect', undefined, { action: 'task_board', params: { action: 'list_leases' } }), true);
  assert.equal(isToolAllowedInPlanMode('code_inspect', undefined, { action: 'task_board', params: { action: 'create', title: 'x' } }), false);
  assert.equal(isToolAllowedInPlanMode('code_task_board'), false);

  // coding-console: unrelated top-level sessions are not child worktrees; decisions counts match visibleItems
  const subView = buildConsoleSubagentView({
    activeSessionId: 'main-1',
    sessions: [
      { sessionId: 'main-1', branch: 'main' },
      { sessionId: 'other-1', branch: 'feat/unrelated' },
      { sessionId: 'child-1', parentSessionId: 'main-1', branch: 'subagent/worker' },
    ],
  });
  const otherWt = subView.worktrees.find(w => w.sessionId === 'other-1');
  const childWt = subView.worktrees.find(w => w.sessionId === 'child-1');
  assert.equal(otherWt?.isChild, false);
  assert.equal(otherWt?.canMerge, false);
  assert.equal(childWt?.isChild, true);
  assert.equal(childWt?.canMerge, true);

  const decisions = buildConsoleDecisionsView({
    pendingExec: { commandLine: 'rm -rf dist' },
    teamPermissions: Array.from({ length: 45 }, (_, i) => ({
      id: `p${i}`,
      status: 'pending',
      agentName: 'worker',
      toolName: 'code_exec',
      createdAt: '2026-01-01T00:00:00.000Z',
    })),
  });
  assert.equal(decisions.items.length, 40);
  assert.equal(decisions.totalItemCount, 46);
  assert.equal(decisions.pendingCount, 40);
  assert.equal(decisions.items[0].at, '');

  // coding-subagents: lease path checks, nested parens signatures, and newly-added export divergence
  assert.equal(createLeaseRecord({ owner: 'a', path: 'src/a..b.ts' }).ok, true);
  assert.equal(createLeaseRecord({ owner: 'a', path: '../secret.ts' }).ok, false);
  assert.equal(createLeaseRecord({ owner: 'a', path: 'C:/x.ts' }).ok, false);
  assert.equal(createLeaseRecord({ owner: 'a', path: 'src/a\0b.ts' }).ok, false);

  const sigs = extractExportedSignatures(
    'export function foo(cb: (a: number) => void, x = bar(")")): boolean { return true; }\n' +
    'export const baz = (fn: () => string): number => 1;\n'
  );
  assert.equal(sigs.get('foo'), 'cb: (a: number) => void, x = bar(")")');
  assert.equal(sigs.get('baz'), 'fn: () => string');

  const sigIssues = checkSymbolSignatureCompatibility(
    'src/mod.ts',
    '',
    'export function added(a: string) {}',
    'export function added(a: number) {}'
  );
  assert.equal(sigIssues.length, 1);
  assert.equal(sigIssues[0].severity, 'error');
  assert.equal(sigIssues[0].symbol, 'added');

  // shadow-api: comment-prefixed mutation/subscription rejected; multi-part public suffixes isolated
  const commentMut = extractShadowApiCandidate({
    workspaceId: 'ws-a',
    pageUrl: 'https://app.example.com/board',
    requestUrl: 'https://app.example.com/graphql',
    method: 'POST',
    resourceType: 'fetch',
    postData: JSON.stringify({ query: '# read-only?\nmutation Wipe { wipe { ok } }' }),
    status: 200,
    contentType: 'application/json',
    responseBody: JSON.stringify({ data: { wipe: { ok: true } } }),
  });
  assert.equal(commentMut, null);

  const commentSub = extractShadowApiCandidate({
    workspaceId: 'ws-a',
    pageUrl: 'https://app.example.com/board',
    requestUrl: 'https://app.example.com/graphql',
    method: 'POST',
    resourceType: 'fetch',
    postData: JSON.stringify({ query: '/* safe */ subscription OnMsg { msg { id } }' }),
    status: 200,
    contentType: 'application/json',
    responseBody: JSON.stringify({ data: { msg: { id: 1 } } }),
  });
  assert.equal(commentSub, null);

  const crossTenantGh = extractShadowApiCandidate({
    workspaceId: 'ws-a',
    pageUrl: 'https://alice.github.io/app',
    requestUrl: 'https://bob.github.io/raw-data',
    method: 'GET',
    resourceType: 'fetch',
    status: 200,
    contentType: 'application/json',
    responseBody: JSON.stringify({ secret: true }),
  });
  assert.equal(crossTenantGh, null);

  const crossTenantUk = extractShadowApiCandidate({
    workspaceId: 'ws-a',
    pageUrl: 'https://shop-a.co.uk/list',
    requestUrl: 'https://shop-b.co.uk/raw-data',
    method: 'GET',
    resourceType: 'fetch',
    status: 200,
    contentType: 'application/json',
    responseBody: JSON.stringify({ items: [1, 2] }),
  });
  assert.equal(crossTenantUk, null);

  // phone-off-cloud: scalar earliest wake selection without spread limit
  const nowMs = 1_000_000;
  const wake = computeNextScheduledWakeMs({
    nowMs,
    reminders: [
      { status: 'pending', fireAtMs: nowMs + 50_000 },
      { status: 'done', fireAtMs: nowMs + 1_000 },
      { status: 'pending', fireAtMs: nowMs + 5_000 },
    ],
    routines: [{ enabled: true, nextRunAtMs: nowMs + 12_000 }],
    alarmAtMs: nowMs + 30_000,
  });
  assert.equal(wake, nowMs + 5_000);

  // browser-stream: preserve explicit privacyMode: false for human controller & tolerate malformed JSON
  const humanPublic = normalizePersistentBrowserSessionRecord({
    sessionId: 'bs-1',
    controller: 'human',
    privacyMode: false,
    interactive_elements_json: '{bad json',
  });
  assert.equal(humanPublic?.privacyMode, false);
  assert.deepEqual(humanPublic?.interactiveElements, []);
  const humanDefault = normalizePersistentBrowserSessionRecord({
    sessionId: 'bs-2',
    controller: 'human',
  });
  assert.equal(humanDefault?.privacyMode, true);

  // event-ingestion: maxKeys cap, UTF-8 Pub/Sub decode, and invalid date fallback
  const bigObj = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`k${i}`, `v${i}`]));
  assert.equal(Object.keys(sanitizeShallowPayloadMeta(bigObj, 5)).length, 5);

  const utf8Json = JSON.stringify({ emailAddress: 'user@example.com', historyId: '42', note: 'café' });
  const pubsubUtf8 = decodePubSubPushMessage({
    message: { data: Buffer.from(utf8Json, 'utf8').toString('base64') },
  });
  assert.equal(pubsubUtf8.historyId, '42');

  const alertBadDate = evaluateGmailAlertEvent({
    subject: 'Urgent update',
    from: 'ops@example.com',
    occurredAt: 'not-a-valid-date',
    nowMs: 1_700_000_000_000,
  });
  assert.equal(typeof alertBadDate.expectedUtility, 'number');

  // deploy: profilesPersistent is false when only chromiumReady/playwright is set without explicit profile persistence
  const readiness = buildRuntimeReadinessSummary({ browserCap: { browserRunner: 'playwright' }, env: {} });
  assert.equal(readiness.profilesPersistent, false);
});

test('Phase-5 P3 fixes: edge bounds, CRLF sanitization, numeric guards, path validation, and duration formatting', () => {
  // workspace-core: invalid timeMin throws cleanly; multipart mimeType strips CRLF
  assert.throws(() => buildCalendarListRequest({ timeMin: 'invalid-date' }), /timeMin/i);
  const cleanNote = buildDriveCreateNoteRequest({
    name: 'a.md',
    content: 'hello',
    mimeType: 'text/markdown\r\nX-Injected: yes',
  });
  assert.equal(cleanNote.body.includes('\r\nX-Injected:'), false);
  assert.equal(cleanNote.body.includes('X-Injected'), false);
  assert.match(cleanNote.body, /Content-Type: text\/markdown; charset=UTF-8/);
  const paramInjectNote = buildDriveUpdateNoteRequest({
    fileId: 'file-1',
    content: 'updated',
    mimeType: 'text/plain; boundary=evil',
  });
  assert.equal(paramInjectNote.body.includes('boundary=evil'), false);
  assert.match(paramInjectNote.body, /Content-Type: text\/markdown; charset=UTF-8/);
  const validCsvNote = buildDriveCreateNoteRequest({
    name: 'data.csv',
    content: 'a,b\n1,2',
    mimeType: 'Text/CSV',
  });
  assert.match(validCsvNote.body, /Content-Type: text\/csv; charset=UTF-8/);

  // coding-session: non-finite currentEpoch is not treated as stale; trailing backslash preserved; 3+ stars collapsed
  const planStr = formatEditPlanPromptBlock(
    {
      summary: 'Test',
      targetFiles: [{ path: 'a.ts', action: 'edit', reason: '' }],
      invariants: [],
      verificationCommands: [],
      risks: [],
      worktreeEpoch: 0,
      declaredAt: '2026-01-01T00:00:00Z',
    },
    Number.NaN
  );
  assert.equal(planStr.includes('STALE'), false);
  assert.deepEqual(splitCodingShellCommand('echo abc\\'), { command: 'echo', args: ['abc\\'] });
  assert.equal(matchCodingGlob('src/sub/file.ts', 'src/***/file.ts'), true);

  // coding-console: quarantined tasks aren't counted as blocked; falsy leases ignored; empty exitCode stays null
  const dag = buildConsoleTaskDagView({
    tasks: [
      { id: 't1', status: 'open' },
      { id: 't2', status: 'quarantined', quarantined: true, blockedBy: ['t1'] },
    ],
  });
  assert.equal(dag.counts.quarantined, 1);
  assert.equal(dag.counts.blocked, 0);

  const subWithNullLease = buildConsoleSubagentView({ sessions: [], leases: [null as any, { id: 'l1' }] });
  assert.equal(subWithNullLease.activeLeaseCount, 1);

  const decEmptyExit = buildConsoleDecisionsView({
    hooksConfig: { recentRuns: [{ id: 'h1', event: 'PreToolUse', exitCode: '' as any, ok: true }] },
  });
  assert.equal(decEmptyExit.items[0].exitCode, null);

  // coding-subagents: non-finite/negative ttlMs defaults safely; changedFiles rejects NUL and drive prefixes
  const leaseDefaultTtl = createLeaseRecord({ owner: 'a', path: 'src/ok.ts', ttlMs: -50 });
  assert.equal(leaseDefaultTtl.ok, true);
  const subSum = normalizeSubagentSummary({
    status: 'completed',
    changedFiles: ['src/good.ts', 'C:/bad.ts', 'src/nul\0.ts', '../escape.ts'],
  });
  assert.deepEqual(subSum.changedFiles, ['src/good.ts']);

  // shadow-api: ignore non-primitive headers; cap maxChars; reject non-finite expiresAtMs and sanitize metrics on hydrate
  const scrubbedNonPrim = scrubShadowRequestHeaders({ accept: { bad: true } as any, 'x-requested-with': 'XMLHttpRequest' });
  assert.equal(scrubbedNonPrim.accept, undefined);
  assert.equal(scrubbedNonPrim['x-requested-with'], 'XMLHttpRequest');

  const mdCapped = formatShadowJsonToMarkdown({ payload: { k: 'v' }, maxChars: 1_000_000 });
  assert.ok(mdCapped.textMarkdown.length <= 100_000);

  const graph = createShadowApiRouteGraph();
  const future = Date.now() + 60_000;
  const loaded = graph.hydrateSnapshot([
    {
      routeId: 'nan-exp',
      workspaceId: 'ws',
      pageOrigin: 'https://example.com',
      pagePathPattern: '/',
      endpointUrl: 'https://example.com/api/1',
      endpointOrigin: 'https://example.com',
      endpointPathPattern: '/api/1',
      method: 'GET',
      safeHeaders: {},
      isGraphql: false,
      schemaKeys: ['a'],
      sampleByteSize: 10,
      score: 10,
      health: 'active',
      hits: 0,
      failures: 0,
      discoveredAtMs: 1,
      lastUsedAtMs: 1,
      lastLatencyMs: 1,
      expiresAtMs: Number.NaN,
    },
    {
      routeId: 'weird-metrics',
      workspaceId: 'ws',
      pageOrigin: 'https://example.com',
      pagePathPattern: '/',
      endpointUrl: 'https://example.com/api/2',
      endpointOrigin: 'https://example.com',
      endpointPathPattern: '/api/2',
      method: 'GET',
      safeHeaders: {},
      isGraphql: false,
      schemaKeys: ['a'],
      sampleByteSize: 10,
      score: Number.NaN,
      health: 'active',
      hits: -5,
      failures: Number.POSITIVE_INFINITY,
      discoveredAtMs: 1,
      lastUsedAtMs: 1,
      lastLatencyMs: -12,
      expiresAtMs: future,
    },
  ]);
  assert.equal(loaded, 1);
  const kept = graph.listRoutes()[0];
  assert.equal(kept.score, 0);
  assert.equal(kept.hits, 0);
  assert.equal(kept.failures, 0);
  assert.equal(kept.lastLatencyMs, 0);

  // phone-off-cloud: avoid 60s/60m/24h rounding artifacts; guard non-finite digest metrics
  assert.equal(formatRelativeDurationShort(59_600), '1m');
  assert.equal(formatRelativeDurationShort(3_590_000), '1h');
  assert.equal(formatRelativeDurationShort(86_390_000), '1d');
  const digest = buildPhoneOffCatchupDigest({
    pushSubscriptionCount: Number.POSITIVE_INFINITY,
    retentionMs: -10,
  });
  assert.equal(digest.cloud.pushSubscriptionCount, 0);
  assert.equal(digest.cloud.retentionDays, 7);

  // browser-stream: clamp mouse coords to viewport bounds; ignore boolean/empty keyCode; guard non-finite expiresAtMs
  const mouseMax = sanitizeTakeoverControlMessage({ type: 'mouse', subtype: 'mouseMoved', x: 9999, y: 9999 });
  assert.equal(mouseMax.x, 1279);
  assert.equal(mouseMax.y, 759);
  const keyEmpty = sanitizeTakeoverControlMessage({ type: 'key', subtype: 'keyDown', keyCode: true });
  assert.equal(keyEmpty.windowsVirtualKeyCode, 0);
  const bsNanExp = normalizePersistentBrowserSessionRecord({ sessionId: 's1', expiresAtMs: Number.NaN });
  assert.ok(bsNanExp && Number.isFinite(bsNanExp.expiresAtMs) && bsNanExp.expiresAtMs > Date.now());

  // event-ingestion: honor maxKeys=0, handle non-finite ingestedAtMs, pad unpadded base64url Pub/Sub
  assert.deepEqual(sanitizeShallowPayloadMeta({ a: 1 }, 0), {});
  const evt = normalizeIngestedEvent({ title: 'T', ingestedAtMs: Number.NaN }, { nowMs: 5000 });
  assert.equal(evt.ingestedAtMs, 5000);
  const rawB64Url = Buffer.from(JSON.stringify({ emailAddress: 'x@y.com', historyId: '7' }), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  const decodedUnpadded = decodePubSubPushMessage({ message: { data: rawB64Url } });
  assert.equal(decodedUnpadded.ok, true);
  assert.equal(decodedUnpadded.historyId, '7');

  // deploy: preserve root '/' path; clamp invalid port & schedulerPollMs
  const rootPaths = resolveDeployDataPaths({ rootDir: '/' });
  assert.equal(rootPaths.dataDir, '/.data');
  const clampedReady = buildRuntimeReadinessSummary({ schedulerPollMs: 10 });
  assert.equal(clampedReady.schedulerPollMs, 5000);
  const templates = buildDeploymentTemplates({ port: 99999 });
  assert.ok(templates.fly_io.content.includes('internal_port = 3000'));
});

test('Phase-5 P2 regressions: Gmail recipient & concurrency, citation hash, inspect session conflict, patch & shadow-api index', async () => {
  // workspace-core: reject multi-recipient / malformed email addresses
  assert.throws(() => buildGmailSendOrDraftRequest({ to: 'a@b.com,c@d.com', subject: 'Hi', body: 'Hello' }), /recipient/i);
  assert.throws(() => buildGmailSendOrDraftRequest({ to: 'bad@addr', subject: 'Hi', body: 'Hello' }), /recipient/i);
  const validDraft = buildGmailSendOrDraftRequest({ to: 'alice@example.com', subject: 'Hi', body: 'Hello' });
  assert.ok(validDraft.body.message?.raw);
  const validSend = buildGmailSendOrDraftRequest({ mode: 'send', to: 'alice@example.com', subject: 'Hi', body: 'Hello' });
  assert.ok(validSend.body.raw);

  // workspace-core: distinct sourceId for equal-length distinct payloads
  const citA = formatWorkspaceToolResultAsCitation({ toolName: 'ws_gmail_search_messages', textSummary: 'abcdef', slot: 'work' });
  const citB = formatWorkspaceToolResultAsCitation({ toolName: 'ws_gmail_search_messages', textSummary: 'abcdeg', slot: 'work' });
  assert.ok(citA.addedSources[0]?.id && citB.addedSources[0]?.id);
  assert.notEqual(citA.addedSources[0].id, citB.addedSources[0].id);

  // workspace-core: Gmail metadata fetch concurrency capped at 5
  let inFlight = 0;
  let maxInFlight = 0;
  const mockFetch = async (url: string) => {
    if (url.includes('/messages?')) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({ messages: Array.from({ length: 12 }, (_, i) => ({ id: `m${i}` })) }),
        text: async () => JSON.stringify({ messages: Array.from({ length: 12 }, (_, i) => ({ id: `m${i}` })) }),
      };
    }
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise(resolve => setTimeout(resolve, 10));
    inFlight -= 1;
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ id: 'm', threadId: 't', snippet: 's', payload: { headers: [] } }),
      text: async () => JSON.stringify({ id: 'm', threadId: 't', snippet: 's', payload: { headers: [] } }),
    };
  };
  await executeWorkspaceProxyAction({
    action: 'gmail_search_messages',
    slot: 'misc',
    tokensMap: { misc: 'tok_test' },
    args: { maxResults: 12 },
    fetchFn: mockFetch as any,
  });
  assert.ok(maxInFlight >= 1 && maxInFlight <= 5, `Expected concurrency <= 5, got ${maxInFlight}`);

  // coding-session: conflicting nestedParams.sessionId returns 400
  const conflict = resolveCodeInspectDispatch({
    action: 'diagnostics',
    sessionId: 'sess-a',
    params: { sessionId: 'sess-b' },
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.status, 400);

  // coding-session: unified diff mentioning Codex marker inside context stays unified
  const unifiedWithMarker = [
    'diff --git a/a.ts b/a.ts',
    '--- a/a.ts',
    '+++ b/a.ts',
    '@@ -1,2 +1,2 @@',
    ' // *** Update File: fake.ts',
    '-const a = 1;',
    '+const a = 2;',
  ].join('\n');
  const parsedUnified = parseCodexOrUnifiedPatch(unifiedWithMarker);
  assert.equal(parsedUnified.ok, true);
  assert.equal(parsedUnified.format, 'unified');
  assert.equal(parsedUnified.files.length, 1);

  // coding-session: applyHunksToText does not wrap around when oldStart is explicit
  const noWrap = applyHunksToText('alpha\nbeta\ngamma\ndelta\n', [
    { oldStart: 3, oldLines: ['gamma'], newLines: ['GAMMA'] },
    { oldStart: 4, oldLines: ['alpha', 'beta'], newLines: ['ALPHA', 'BETA'] },
  ]);
  assert.equal(noWrap.ok, false);

  // shadow-api: hydrateSnapshot filters noise/cross-site non-API and resolves colliding routeIds
  const sGraph = createShadowApiRouteGraph();
  const futureExp = 1_000 + 60_000;
  const loadedCount = sGraph.hydrateSnapshot([
    {
      routeId: 'dup-id',
      workspaceId: 'ws',
      pageOrigin: 'https://app.example.com',
      pagePathPattern: '/items',
      method: 'GET',
      endpointUrl: 'https://app.example.com/api/items',
      endpointOrigin: 'https://app.example.com',
      endpointPathPattern: '/api/items',
      health: 'active',
      score: 50,
      expiresAtMs: futureExp,
    },
    {
      routeId: 'dup-id',
      workspaceId: 'ws',
      pageOrigin: 'https://app.example.com',
      pagePathPattern: '/orders',
      method: 'GET',
      endpointUrl: 'https://app.example.com/api/orders',
      endpointOrigin: 'https://app.example.com',
      endpointPathPattern: '/api/orders',
      health: 'active',
      score: 50,
      expiresAtMs: futureExp,
    },
    {
      routeId: 'noise-1',
      workspaceId: 'ws',
      pageOrigin: 'https://app.example.com',
      pagePathPattern: '/items',
      method: 'POST',
      endpointUrl: 'https://www.google-analytics.com/g/collect',
      endpointOrigin: 'https://www.google-analytics.com',
      endpointPathPattern: '/g/collect',
      expiresAtMs: futureExp,
    },
    {
      routeId: 'xsite-1',
      workspaceId: 'ws',
      pageOrigin: 'https://app.example.com',
      pagePathPattern: '/items',
      method: 'GET',
      endpointUrl: 'https://cdn.other-site.org/static/banner.png',
      endpointOrigin: 'https://cdn.other-site.org',
      endpointPathPattern: '/static/banner.png',
      expiresAtMs: futureExp,
    },
  ] as any, 1_000);
  assert.equal(loadedCount, 2);
  const matched = sGraph.matchRoute('https://app.example.com/orders', {
    workspaceId: 'ws',
    nowMs: 1_000,
  });
  assert.equal(matched?.endpointPathPattern, '/api/orders');
});

test('Phase-5 P3 regressions: timeMax validation, integer query bounds, and finite numeric guards', () => {
  assert.throws(
    () => buildCalendarListRequest({ timeMin: '2026-01-01T00:00:00Z', timeMax: 'not-a-date' }),
    /timeMax/i
  );
  const calUrl = buildCalendarListRequest({ timeMin: '2026-01-01T00:00:00Z', maxResults: 12.9 }).url;
  assert.match(calUrl, /maxResults=12(&|$)/);
  assert.match(buildDriveListRequest({ pageSize: 7.8 }).url, /pageSize=7(&|$)/);
  assert.match(buildDriveListFoldersRequest({ pageSize: 9.6 }).url, /pageSize=9(&|$)/);
  assert.match(buildTasksListRequest({ maxResults: 14.4 }).url, /maxResults=14(&|$)/);

  const infCandidate = extractShadowApiCandidate({
    pageUrl: 'https://app.example.com/items',
    requestUrl: 'https://app.example.com/api/items',
    method: 'GET',
    resourceType: 'fetch',
    status: 200,
    contentType: 'application/json',
    responseBody: JSON.stringify({ items: [{ id: 1 }] }),
    latencyMs: Number.POSITIVE_INFINITY,
  });
  assert.equal(infCandidate?.lastLatencyMs, 0);

  const infGraph = createShadowApiRouteGraph({ maxRoutes: Number.POSITIVE_INFINITY, ttlMs: Number.POSITIVE_INFINITY });
  assert.ok(infGraph);
  const subView = buildConsoleSubagentView({
    sessions: [{ sessionId: 's1', title: 'Primary', worktreeEpoch: Number.POSITIVE_INFINITY }],
  });
  assert.equal(subView.worktrees[0].worktreeEpoch, 0);
  const ready = buildRuntimeReadinessSummary({
    browserPool: { warmCount: Number.NaN, totalReuses: -5, totalLaunches: Number.POSITIVE_INFINITY, idleTtlMs: 1200.9 },
  });
  assert.deepEqual(ready.browserPool, { warmCount: 0, totalReuses: 0, totalLaunches: 0, idleTtlMs: 1200 });
});




