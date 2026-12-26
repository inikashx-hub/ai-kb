import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createEdgeStateCore } from './edge-storage/edge-state.js';
import { computeNextWorkflowDeadlineMs, planSchedulerTick, wrapNodeSqlite } from './edge-storage/sql-adapters.js';
import { buildSavedSandboxArtifact, normalizeWorkspaceRelPath, planOpfsScratchEviction, sanitizeSandboxResult, sanitizeSvgMarkup } from './sandbox-core.js';
import { buildUstarTar, parseUstarTar } from './sandbox-archive.js';
import { detectLoginOr2faWall, extractReadableHtmlDocument, validatePublicWebUrl } from './web-runner.js';

function createMemorySql() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspace_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notifications (id TEXT PRIMARY KEY, kind TEXT NOT NULL, thread_id TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS routines (id TEXT PRIMARY KEY, title TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, schedule_kind TEXT NOT NULL DEFAULT 'daily', schedule_value TEXT NOT NULL DEFAULT '08:00', timezone_offset_min INTEGER NOT NULL DEFAULT 330, goal_prompt TEXT NOT NULL, topic_scope TEXT NOT NULL DEFAULT '', target_role TEXT NOT NULL DEFAULT 'coordinator', allowed_connectors_json TEXT NOT NULL DEFAULT '[]', notify_mode TEXT NOT NULL DEFAULT 'always', webhook_secret TEXT NOT NULL DEFAULT '', last_run_at TEXT NOT NULL DEFAULT '', next_run_ms INTEGER NOT NULL DEFAULT 0, last_job_id TEXT NOT NULL DEFAULT '', last_status TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS outbox_items (id TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'study', title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', thread_id TEXT NOT NULL DEFAULT '', job_id TEXT NOT NULL DEFAULT '', routine_id TEXT NOT NULL DEFAULT '', content_preview TEXT NOT NULL DEFAULT '', artifacts_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'unread', priority TEXT NOT NULL DEFAULT 'normal', created_at TEXT NOT NULL, read_at TEXT);
    CREATE TABLE IF NOT EXISTS followups (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, target_role TEXT NOT NULL DEFAULT 'coordinator', due_at_ms INTEGER NOT NULL, prompt TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS local_nodes (node_id TEXT PRIMARY KEY, node_name TEXT NOT NULL, platform TEXT NOT NULL DEFAULT 'darwin', status TEXT NOT NULL DEFAULT 'active', capabilities_json TEXT NOT NULL DEFAULT '["fs_read","terminal_exec"]', lease_expires_at_ms INTEGER NOT NULL, paired_at TEXT NOT NULL, last_heartbeat_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS consumed_push_tokens (jti TEXT PRIMARY KEY, expires_at_ms INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS domain_packs (id TEXT PRIMARY KEY, is_builtin_override INTEGER NOT NULL DEFAULT 0, data_json TEXT NOT NULL, updated_at TEXT NOT NULL);
  `);
  return wrapNodeSqlite(db);
}

test('edge-state: initializes schema, persists quota/memory/standing-rules, and blocks tainted auto-approval', () => {
  const sql = createMemorySql();
  const broadcasts: unknown[] = [];
  const core = createEdgeStateCore({
    sql,
    getSigningSecret: () => 'test-signing-secret-123456',
    getSealKey: () => 'test-seal-key-1234567890123456',
    emitBroadcast: evt => broadcasts.push(evt),
  });

  core.ensureSchema?.();
  core.recordQuotaUsage({ kind: 'interactive', model: 'gemini-4-hydrogen', role: 'worker' }, 1_760_000_000_000);
  const quota = core.getQuotaSummary(1_760_000_001_000);
  assert.equal(quota.tier, 'nominal');
  assert.ok(quota.max24hTotal > 0);
  assert.equal(typeof quota.used24hTotal, 'number');

  // Standing rules CRUD + evaluation + taint suspension
  const up = core.upsertStandingRule({
    id: 'sr-wasm',
    label: 'Allow Python WASM',
    category: 'sandbox',
    toolName: 'wasm_run_python',
    predicates: { language: 'python', maxTimeoutMs: 10000 },
  });
  assert.equal(up.ok, true);
  assert.equal(core.listStandingRules().some((r: { id: string }) => r.id === 'sr-wasm'), true);

  const okEval = core.evaluateStandingRuleForTool({
    toolName: 'wasm_run_python',
    connectorId: 'sandbox',
    args: { language: 'python', timeoutMs: 5000 },
    taintedReasons: [],
  });
  assert.equal(okEval.decision, 'auto_approve');

  const taintedEval = core.evaluateStandingRuleForTool({
    toolName: 'wasm_run_python',
    connectorId: 'sandbox',
    args: { language: 'python', timeoutMs: 5000 },
    taintedReasons: ['web_search_output'],
  });
  assert.equal(taintedEval.decision, 'require_hitl');

  // Outbox + notifications + followups
  const outItem = core.addOutboxItem({ title: 'Mock Result', body: '74% accuracy', kind: 'digest' });
  assert.ok(outItem.id);
  assert.equal(core.listOutboxItems().length, 1);
  core.markOutboxItemRead(outItem.id);
  core.dismissOutboxItem(outItem.id);
  assert.equal(core.listOutboxItems({ includeDismissed: false }).length, 0);

  const fu = core.addFollowup({ threadId: 'th-1', title: 'Revise CRR', fireAtMs: 1_760_000_999_000 });
  assert.ok(fu.id);
  assert.equal(core.listFollowups().length, 1);
  core.cancelFollowup(fu.id);
  assert.equal(core.listFollowups({ status: 'pending' }).length, 0);
});

test('edge-state: seals workspace/credential vaults, manages routines/shares/domain-packs, and tracks local node leases', async () => {
  const sql = createMemorySql();
  const core = createEdgeStateCore({
    sql,
    getSigningSecret: () => 'test-signing-secret-abcdef',
    getSealKey: () => 'test-seal-key-abcdef0123456789',
  });
  core.ensureSchema?.();

  // Workspace OAuth vault round-trip without exposing raw token in status summary
  const vaultUp = await core.upsertWorkspaceVaultTokensAsync([
    { slot: 'reasoning', accessToken: 'ya29.secret-reasoning-token-123456', expiresAtMs: Date.now() + 3_600_000 },
  ]);
  assert.equal(vaultUp.ok, true);
  const statuses = await core.getWorkspaceVaultStatusesAsync();
  const reasoningStatus = statuses.find((s: { slot: string }) => s.slot === 'reasoning');
  assert.equal(Boolean(reasoningStatus?.connected), true);
  assert.ok(!JSON.stringify(statuses).includes('ya29.secret-reasoning-token-123456'));

  // Credential vault seals entry at rest
  const credRes = await core.upsertCredentialEntryAsync({
    id: 'cred-1',
    label: 'Exam Portal',
    allowedOrigins: ['https://portal.example.edu'],
    username: 'student',
    password: 'super-secret-pw',
  });
  assert.equal(credRes.ok, true);
  const listed = await core.listCredentialEntriesAsync();
  assert.equal(listed.length, 1);
  assert.ok(!JSON.stringify(listed).includes('super-secret-pw'));

  // Routines + append-only routine_runs
  const rt = core.upsertRoutineRecord({
    id: 'rt-daily',
    title: 'Morning Brief',
    goalPrompt: 'Summarize due flashcards',
    scheduleKind: 'daily',
    scheduleValue: '08:00',
    enabled: true,
  });
  assert.equal(rt.id, 'rt-daily');
  const runEntry = core.createRoutineRunEntry({ routineId: 'rt-daily', triggerSource: 'manual' });
  assert.ok(runEntry.runId);
  core.settleRoutineRunEntry(runEntry.runId, { status: 'done', summary: 'Completed' });
  assert.equal(core.listRoutineRuns('rt-daily').length, 1);

  // Share records + domain packs + local node pairing lease
  const share = core.createShareRecord({ title: 'CI Notes', html: '<p>Safe</p>' });
  assert.ok(share.token);
  assert.equal(core.getShareRecord(share.token)?.title, 'CI Notes');
  core.deleteShareRecord(share.token);
  assert.equal(core.getShareRecord(share.token), null);

  const packs = core.getDomainPacksState();
  assert.ok(packs.packs.length >= 1);

  const paired = core.pairLocalNode({ nodeId: 'mac-mini-1', nodeName: 'Home Runner' });
  assert.equal(paired.ok, true);
  assert.equal(core.getLocalNodeStatus().lease.valid, true);
  core.revokeLocalNode('mac-mini-1');
  assert.equal(core.getLocalNodeStatus().lease.valid, false);
});

test('Phase-4 P1: wrapDoSqlite.run reports actual rowsWritten and atomic push token consumption blocks replay', async () => {
  const { wrapDoSqlite } = await import('./edge-storage/sql-adapters.js');
  const mockDo = {
    exec(sqlStr: string) {
      if (sqlStr.includes('NOOP')) return { rowsWritten: 0, toArray: () => [] };
      if (sqlStr.includes('MULTI')) return { rowsWritten: 3, toArray: () => [] };
      return { toArray: () => [] };
    },
  };
  const doAdapter = wrapDoSqlite(mockDo);
  assert.equal(doAdapter.run('DELETE FROM t WHERE NOOP').changes, 0);
  assert.equal(doAdapter.run('UPDATE t SET MULTI').changes, 3);
  assert.equal(doAdapter.run('DELETE FROM t').changes, 0);

  const sql = createMemorySql();
  let txCount = 0;
  const countedSql = {
    ...sql,
    transaction<T>(fn: () => T): T {
      txCount += 1;
      return sql.transaction(fn);
    },
  };
  const core = createEdgeStateCore({
    sql: countedSql,
    getSigningSecret: () => 'push-signing-secret-1234567890',
    getSealKey: () => 'push-seal-key-1234567890123456',
  });
  const token = await core.issuePushActionToken({ jobId: 'job-1', approvalId: 'appr-1', runId: 'run-1' });
  const first = await core.verifyAndConsumePushActionToken(token, { expectedJobId: 'job-1', expectedApprovalId: 'appr-1' });
  assert.equal(first.ok, true);
  assert.equal(txCount, 1);
  const replay = await core.verifyAndConsumePushActionToken(token, { expectedJobId: 'job-1', expectedApprovalId: 'appr-1' });
  assert.equal(replay.ok, false);
  assert.equal(replay.reason, 'already_used');
  assert.equal(txCount, 2);
});

test('Phase-4 P1: recordPrewarmCacheHit parses prewarmEvidenceStateJson once and vaults refuse overwrite on decrypt failure', async () => {
  const sql = createMemorySql();
  let prewarmReads = 0;
  const trackedSql = {
    ...sql,
    get(query: string, ...params: any[]) {
      if (query.includes('workspace_meta') && params[0] === 'prewarmEvidenceStateJson') {
        prewarmReads += 1;
      }
      return sql.get(query, ...params);
    },
  };

  let activeSealKey = 'original-seal-key-12345678901234';
  const coreA = createEdgeStateCore({
    sql: trackedSql,
    getSigningSecret: () => 'signing-secret-123456789012345',
    getSealKey: () => activeSealKey,
  });

  coreA.savePrewarmState({ entries: [], statsPatch: { hits: 0, misses: 0 } }, 1_760_000_000_000);
  prewarmReads = 0;
  const afterMiss = coreA.recordPrewarmCacheHit([], 'query', 1_760_000_001_000);
  assert.equal(afterMiss.stats.misses, 1);
  assert.equal(prewarmReads, 1);

  // Seed both vaults with the original seal key
  assert.equal(
    (await coreA.upsertWorkspaceVaultTokensAsync([
      { slot: 'reasoning', accessToken: 'ya29.real-token-must-survive', expiresAtMs: Date.now() + 3_600_000 },
    ])).ok,
    true
  );
  assert.equal(
    (await coreA.upsertCredentialEntryAsync({
      id: 'cred-keep',
      label: 'Portal',
      allowedOrigins: ['https://portal.example.edu'],
      username: 'alice',
      password: 'secret-password-keep',
    })).ok,
    true
  );
  const origWsCipher = coreA.getMeta('workspaceTokenVaultEnc');
  const origCredCipher = coreA.getMeta('credentialVaultEnc');

  // Re-open with a mismatched seal key: loads return empty gracefully, writes throw instead of wiping ciphertext
  activeSealKey = 'wrong-rotated-key-09876543210987';
  const coreWrong = createEdgeStateCore({
    sql,
    getSigningSecret: () => 'signing-secret-123456789012345',
    getSealKey: () => activeSealKey,
  });
  await coreWrong.loadWorkspaceVaultAsync();
  await coreWrong.loadCredentialVaultAsync();
  await assert.rejects(
    () => coreWrong.upsertWorkspaceVaultTokensAsync([{ slot: 'reasoning', accessToken: 'ya29.overwrite-token-must-reject-123456', expiresAtMs: Date.now() + 3_600_000 }]),
    /refusing to overwrite/i
  );
  await assert.rejects(
    () => coreWrong.upsertCredentialEntryAsync({ id: 'cred-new', label: 'New', allowedOrigins: ['https://other.edu'], username: 'bob', password: 'pw' }),
    /refusing to overwrite/i
  );
  assert.equal(coreWrong.getMeta('workspaceTokenVaultEnc'), origWsCipher);
  assert.equal(coreWrong.getMeta('credentialVaultEnc'), origCredCipher);

  // Fallback seal key recovers ciphertext even when primary key returns null from decryptSecretPayloadAsync
  const coreFallback = createEdgeStateCore({
    sql,
    getSigningSecret: () => 'signing-secret-123456789012345',
    getSealKey: () => 'wrong-rotated-key-09876543210987',
    fallbackSealKeys: ['original-seal-key-12345678901234'],
  });
  const wsFallback = await coreFallback.loadWorkspaceVaultAsync();
  const credFallback = await coreFallback.loadCredentialVaultAsync();
  assert.equal(wsFallback.packs.sbi?.reasoning?.accessToken || Object.values(wsFallback.packs)[0]?.reasoning?.accessToken, 'ya29.real-token-must-survive');
  assert.equal(credFallback.entries.length, 1);
  assert.equal(credFallback.entries[0].id, 'cred-keep');

  // Restoring the original key recovers both vaults intact
  activeSealKey = 'original-seal-key-12345678901234';
  const wsRecovered = await coreWrong.loadWorkspaceVaultAsync();
  const credRecovered = await coreWrong.loadCredentialVaultAsync();
  assert.equal(wsRecovered.packs.sbi?.reasoning?.accessToken || Object.values(wsRecovered.packs)[0]?.reasoning?.accessToken, 'ya29.real-token-must-survive');
  assert.equal(credRecovered.entries.length, 1);
  assert.equal(credRecovered.entries[0].id, 'cred-keep');
});

test('Phase-4 P2: scheduler clamps, expired-lease heartbeat guard, followup failure transition, and archive/sandbox/web hardening', async () => {
  // 1. sql-adapters: clamped nextIntervalMs and explicit minSleepMs: 0
  const tick = planSchedulerTick({ nowMs: 100_000, dueCheckIntervalMs: 10, ingestIntervalMs: 500 });
  assert.equal(tick.nextIntervalMs, 5_000);
  const dl = computeNextWorkflowDeadlineMs({ nowMs: 10_000, minReminderMs: 9_000, minSleepMs: 0 });
  assert.equal(dl.delayMs, 0);

  // 2. edge-routines-shares: heartbeat must not resurrect lease_expired node; throwing followup transitions to failed
  const sql = createMemorySql();
  const broadcasts: any[] = [];
  const core = createEdgeStateCore({
    sql,
    emitBroadcast: (evt) => broadcasts.push(evt),
    hasGeminiKeys: () => true,
    dispatchFollowupTurn: async () => {
      throw new Error('simulated dispatch boom');
    },
  });
  const paired = core.pairLocalNode({ nodeId: 'node-exp', nodeName: 'Lap' }, 1_000);
  assert.equal(core.recordLocalNodeHeartbeat(paired.node.nodeId, 2_000), true);
  // Expire lease via status check far in future
  const expired = core.getLocalNodeStatus(paired.node.leaseExpiresAtMs + 60_000);
  assert.equal(expired.node?.status, 'lease_expired');
  assert.equal(core.recordLocalNodeHeartbeat(paired.node.nodeId, paired.node.leaseExpiresAtMs + 65_000), false);
  assert.equal(core.getLocalNodeStatus(paired.node.leaseExpiresAtMs + 65_000).node?.status, 'lease_expired');

  const fu = core.addFollowup({ id: 'fu-fail', prompt: 'Check', dueAtMs: Date.now() + 10_000 });
  await assert.rejects(() => core.triggerFollowupById(fu.id), /simulated dispatch boom/);
  const failedRows = core.listFollowups({ status: 'failed', limit: 10 });
  assert.equal(failedRows.length, 1);
  assert.equal(failedRows[0].id, 'fu-fail');

  // 3. sandbox-core: empty non-allowEmpty path returns null, SVG strips embed/object/vbscript/data-svg, NaN-safe LRU eviction
  assert.equal(normalizeWorkspaceRelPath(''), null);
  assert.equal(normalizeWorkspaceRelPath('', { allowEmpty: true }), '');
  const cleanSvg = sanitizeSvgMarkup(
    '<svg><object data="x"></object><embed src="y"/><a href="vbscript:msgbox(1)">v</a><a xlink:href="data:image/svg+xml,<svg/>">d</a><circle r="5"/></svg>'
  );
  assert.ok(!/<object|<embed|vbscript:|image\/svg\+xml/i.test(cleanSvg));
  assert.ok(cleanSvg.includes('<circle'));
  const victims = planOpfsScratchEviction(
    [
      { threadId: 't-nan', lastUsedMs: Number.NaN, bytes: Number.NaN },
      { threadId: 't-new', lastUsedMs: 1000, bytes: 10 },
      { threadId: 't-active', lastUsedMs: 500, bytes: 10 },
    ],
    { activeThreadId: 't-active', maxThreads: 2, maxTotalBytes: 100 }
  );
  assert.deepEqual(victims, ['t-nan']);

  // 4. sandbox-archive: preserves explicit mtimeMs: 0 and rejects non-octal header garbage
  const tar0 = buildUstarTar([{ path: 'a.txt', data: 'ok', mtimeMs: 0 }]);
  const rawMtimeField = new TextDecoder().decode(tar0.subarray(136, 147));
  assert.equal(rawMtimeField, '00000000000');
  const parsed0 = parseUstarTar(tar0);
  assert.equal(parsed0.length, 1);
  // Corrupt size field with non-octal tail "0000000001x\0" and recompute checksum
  const corrupt = new Uint8Array(tar0);
  const bad = new TextEncoder().encode('0000000001x\0');
  corrupt.set(bad, 124);
  for (let i = 148; i < 156; i++) corrupt[i] = 0x20;
  let csum = 0;
  for (let i = 0; i < 512; i++) csum += corrupt[i];
  const csumOct = csum.toString(8).padStart(6, '0');
  for (let i = 0; i < 6; i++) corrupt[148 + i] = csumOct.charCodeAt(i);
  corrupt[154] = 0;
  corrupt[155] = 0x20;
  assert.throws(() => parseUstarTar(corrupt), /size out of bounds|checksum/i);

  // 5. web-runner: benchmark/NAT64 SSRF blocks, astral/hex entities, tab-obfuscated scheme block, password link false-positive fix
  assert.equal(validatePublicWebUrl('http://198.18.0.1/').ok, false);
  assert.equal(validatePublicWebUrl('http://[64:ff9b::127.0.0.1]/').ok, false);
  const doc = extractReadableHtmlDocument(
    '<html><body><a href="java&#x09;script:alert(1)">bad</a><a href="https://example.org/p?q=&#128269;">good</a></body></html>',
    'https://example.org/'
  );
  assert.equal(doc.links.length, 1);
  assert.equal(doc.interactiveElements.length, 1);
  assert.equal(doc.interactiveElements[0].url, 'https://example.org/p?q=%F0%9F%94%8D');
  const noFalseWall = detectLoginOr2faWall({
    url: 'https://example.org/auth/help',
    title: 'Account Help',
    textMarkdown: 'Reset instructions for your account.',
    interactiveElements: [{ tag: 'a', type: 'link', label: 'Forgot password?', selector: 'a[href="/reset"]' }],
  });
  assert.equal(noFalseWall.detected, false);
});

test('Phase-4 P3: NaN-safe timestamps, clamped outbox limits, tar path deduplication, SVG base/meta strip, and named entity scheme block', () => {
  // 1. sql-adapters: NaN timestamps never produce NaN deadlines
  const tick = planSchedulerTick({ nowMs: Number.NaN, lastDueCheckMs: Number.NaN });
  assert.equal(Number.isFinite(tick.nextIntervalMs), true);
  const dl = computeNextWorkflowDeadlineMs({ nowMs: Number.NaN, lastIngestMs: Number.NaN });
  assert.equal(Number.isFinite(dl.wakeAtMs), true);
  assert.equal(Number.isFinite(dl.delayMs), true);

  // 2. edge-state & edge-routines-shares: non-finite nowMs doesn't throw RangeError; outbox limit clamped; empty routineId returns null
  const sql = createMemorySql();
  const core = createEdgeStateCore({ sql });
  const actTs = core.recordUserActivity(Number.POSITIVE_INFINITY);
  assert.equal(Number.isFinite(actTs), true);
  const savedBrief = core.savePrewarmedMorningBrief({ brief: { title: 'B' }, warmedAtMs: Number.POSITIVE_INFINITY });
  assert.equal(Number.isFinite(savedBrief?.warmedAtMs), true);
  assert.equal(core.getPrewarmedMorningBrief('all', { nowMs: Number.NaN, maxAgeMs: 60_000 }) !== null, true);

  core.addOutboxItem({ id: 'ob-1', title: 'One', summary: 'S1' });
  core.addOutboxItem({ id: 'ob-2', title: 'Two', summary: 'S2' });
  assert.equal(core.listOutboxItems({ limit: -1 }).length, 1);
  assert.equal(core.revealRoutineWebhookSecret('   '), null);
  assert.equal(core.rotateRoutineWebhookSecret(''), null);

  const paired = core.pairLocalNode({ nodeId: 'node-p3', nodeName: 'Desk' }, 1_000);
  const renewed = core.renewLocalNodeLease(paired.node.nodeId, Number.POSITIVE_INFINITY, Number.NaN);
  assert.equal(renewed.ok, true);
  assert.equal(Number.isFinite(renewed.node?.leaseExpiresAtMs), true);

  // 3. sandbox-core: SVG base/meta stripped, filesCreated deduped, markdown table cell newlines flattened
  const cleanSvg = sanitizeSvgMarkup('<svg><base href="https://evil.test/"/><meta http-equiv="refresh"/><rect width="5" height="5"/></svg>');
  assert.ok(!/<base\b|<meta\b/i.test(cleanSvg));
  assert.ok(cleanSvg.includes('<rect'));
  const sanitized = sanitizeSandboxResult({ ok: true, filesCreated: ['a.csv', './a.csv', 'b.csv'] });
  assert.deepEqual(sanitized.filesCreated, ['a.csv', 'b.csv']);
  const art = buildSavedSandboxArtifact({
    title: 'Table Test',
    result: { ok: true, tableData: { columns: ['Col'], rows: [['line1\nline2|x']] } },
  });
  assert.ok(art.content.includes('| line1 line2\\|x |'));

  // 4. sandbox-archive: duplicate normalized paths deduplicated (last wins)
  const dedupTar = buildUstarTar([
    { path: './dup.txt', data: 'first', mtimeMs: 0 },
    { path: 'dup.txt', data: 'second', mtimeMs: 0 },
  ]);
  const parsed = parseUstarTar(dedupTar);
  assert.equal(parsed.length, 1);
  assert.equal(new TextDecoder().decode(parsed[0].data), 'second');

  // 5. web-runner: &colon; / &newline; scheme bypass blocked & raw newlines escaped in CSS selectors
  const doc = extractReadableHtmlDocument(
    '<html><body><a href="javasc&newline;ript&colon;alert(1)">bad</a><input name="q&#10;r" type="text"/></body></html>',
    'https://example.org/'
  );
  assert.equal(doc.interactiveElements.some(el => el.tag === 'a'), false);
  const inputEl = doc.interactiveElements.find(el => el.tag === 'input');
  assert.ok(inputEl && !/[\r\n]/.test(inputEl.selector));
});

