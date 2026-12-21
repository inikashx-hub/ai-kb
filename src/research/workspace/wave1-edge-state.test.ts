import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createEdgeStateCore } from './edge-storage/edge-state.js';
import { wrapNodeSqlite } from './edge-storage/sql-adapters.js';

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
