import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HARD_BLOCK_CATEGORIES,
  classifyHardBlockedAction,
  normalizeStandingRule,
  validateStandingRuleCandidate,
  buildRuleDraftFromPendingAction,
  doesStandingRuleMatch,
  evaluateStandingRules,
  appendStandingRuleAuditEntry,
  summarizeStandingRulesMetrics,
} from '../web/lib/standing-rules-core.mjs';

test('HARD_BLOCK_CATEGORIES covers financial, destructive, credential, and external_send', () => {
  const ids = HARD_BLOCK_CATEGORIES.map(c => c.id);
  assert.deepEqual(ids, ['financial', 'destructive', 'credential', 'external_send']);
});

test('classifyHardBlockedAction flags all four non-overridable categories', () => {
  const fin = classifyHardBlockedAction('mcp__bank__transfer_funds', { amount: 5000, upi: 'user@oksbi' });
  assert.equal(fin.hardBlocked, true);
  assert.equal(fin.category, 'financial');

  const dest = classifyHardBlockedAction('mcp__notion__delete_page', { page_id: 'pg-1' });
  assert.equal(dest.hardBlocked, true);
  assert.equal(dest.category, 'destructive');

  const cred = classifyHardBlockedAction('web_interactive_step', {
    url: 'https://portal.example.com/login',
    action: 'fill',
    selector: 'input[type="password"]',
  });
  assert.equal(cred.hardBlocked, true);
  assert.equal(cred.category, 'credential');

  const send = classifyHardBlockedAction('ws_gmail_send_draft', { draftId: 'd-123' });
  assert.equal(send.hardBlocked, true);
  assert.equal(send.category, 'external_send');

  // Local Gmail draft creation is NOT external_send and remains eligible for scoped rules
  const draft = classifyHardBlockedAction('ws_gmail_create_draft', {
    to: 'mentor@example.com',
    subject: 'Weekly Mock Summary',
  });
  assert.equal(draft.hardBlocked, false);
});

test('validateStandingRuleCandidate rejects wildcards, unscoped rules, and hard-blocked actions', () => {
  const wildcard = validateStandingRuleCandidate({ toolName: '*', category: 'workspace' });
  assert.equal(wildcard.ok, false);

  const unscopedBrowser = validateStandingRuleCandidate({
    toolName: 'web_interactive_step',
    category: 'browser',
    predicates: { actionAllowlist: ['click'] },
  });
  assert.equal(unscopedBrowser.ok, false);

  const hardBlocked = validateStandingRuleCandidate({
    toolName: 'ws_gmail_send_draft',
    category: 'workspace',
    workspaceSlot: 'misc',
  });
  assert.equal(hardBlocked.ok, false);
  assert.equal(hardBlocked.hardBlocked, true);
  assert.equal(hardBlocked.category, 'external_send');

  const valid = validateStandingRuleCandidate({
    toolName: 'ws_drive_save_note',
    category: 'workspace',
    workspaceSlot: 'maths',
    predicates: { argPrefix: { folder: 'SBI PO' } },
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.rule.ttlMode, 'permanent');
  assert.equal(valid.rule.expiresAtMs, 0);
});

test('buildRuleDraftFromPendingAction generates narrow permanent drafts and blocks unsafe ones', () => {
  const blockedDraft = buildRuleDraftFromPendingAction({
    category: 'workspace',
    toolName: 'ws_gmail_send_draft',
    args: { draftId: 'd1' },
  });
  assert.equal(blockedDraft.eligible, false);
  assert.equal(blockedDraft.hardBlocked, true);

  const wsDraft = buildRuleDraftFromPendingAction({
    category: 'workspace',
    toolName: 'ws_tasks_upsert',
    slot: 'reasoning',
    slotLabel: 'Reasoning',
    args: { slot: 'reasoning', title: 'Drill: Seating Arrangement Set 4' },
  });
  assert.equal(wsDraft.eligible, true);
  assert.equal(wsDraft.ruleDraft.workspaceSlot, 'reasoning');
  assert.equal(wsDraft.ruleDraft.predicates.argPrefix.title, 'Drill');
  assert.equal(wsDraft.ruleDraft.expiresAtMs, 0);

  const browserDraft = buildRuleDraftFromPendingAction({
    category: 'browser',
    toolName: 'web_interactive_step',
    args: { url: 'https://sbi.co.in/careers/notice', action: 'click', selector: '#next-btn' },
  }, { ttlMode: '24h', nowMs: 1_000_000 });
  assert.equal(browserDraft.eligible, true);
  assert.equal(browserDraft.ruleDraft.predicates.urlOrigin, 'https://sbi.co.in');
  assert.deepEqual(browserDraft.ruleDraft.predicates.actionAllowlist, ['click']);
  assert.ok(browserDraft.ruleDraft.expiresAtMs > 1_000_000);
});

test('evaluateStandingRules enforces hard-block non-overridability and taint suspension precedence', () => {
  const nowMs = 1_700_000_000_000;
  const noteRule = normalizeStandingRule({
    id: 'sr_notes',
    label: 'Allow Maths Drive notes',
    category: 'workspace',
    toolName: 'ws_drive_save_note',
    workspaceSlot: 'maths',
    predicates: { argPrefix: { folder: 'SBI PO' } },
  }, nowMs);

  // Forged rule targeting a hard-blocked tool must STILL never auto-approve
  const forgedSendRule = normalizeStandingRule({
    id: 'sr_forged_send',
    label: 'Forged send rule',
    category: 'workspace',
    toolName: 'ws_gmail_send_draft',
    workspaceSlot: 'maths',
  }, nowMs);

  const forgedEval = evaluateStandingRules({
    toolName: 'ws_gmail_send_draft',
    args: { draftId: 'd9' },
    workspaceSlot: 'maths',
    rules: [forgedSendRule],
    nowMs,
  });
  assert.equal(forgedEval.decision, 'require_hitl');
  assert.equal(forgedEval.hardBlocked, true);
  assert.equal(forgedEval.promotionEligible, false);

  // Clean turn matching predicate auto-approves
  const cleanMatch = evaluateStandingRules({
    toolName: 'ws_drive_save_note',
    args: { slot: 'maths', folder: 'SBI PO/Quant', title: 'Ratio Tricks' },
    workspaceSlot: 'maths',
    taintedReasons: [],
    rules: [noteRule],
    nowMs,
  });
  assert.equal(cleanMatch.decision, 'auto_approve');
  assert.equal(cleanMatch.matched, true);
  assert.equal(cleanMatch.matchedRule.id, 'sr_notes');

  // Predicate mismatch falls back to HITL with promotion eligible
  const mismatch = evaluateStandingRules({
    toolName: 'ws_drive_save_note',
    args: { slot: 'maths', folder: 'Personal Taxes', title: 'Receipt' },
    workspaceSlot: 'maths',
    taintedReasons: [],
    rules: [noteRule],
    nowMs,
  });
  assert.equal(mismatch.decision, 'require_hitl');
  assert.equal(mismatch.matched, false);
  assert.equal(mismatch.promotionEligible, true);

  // Tainted turn suspends matching rule and requires HITL with explicit explanation
  const tainted = evaluateStandingRules({
    toolName: 'ws_drive_save_note',
    args: { slot: 'maths', folder: 'SBI PO/Quant', title: 'Ratio Tricks' },
    workspaceSlot: 'maths',
    taintedReasons: ['web_browse_extract: https://untrusted.example.com'],
    rules: [noteRule],
    nowMs,
  });
  assert.equal(tainted.decision, 'require_hitl');
  assert.equal(tainted.matched, false);
  assert.equal(tainted.taintedSuspended, true);
  assert.equal(tainted.suspendedRule.id, 'sr_notes');
  assert.match(tainted.reason, /paused for this turn/i);
});

test('doesStandingRuleMatch respects paused state and TTL expiry', () => {
  const nowMs = 2_000_000_000_000;
  const pausedRule = normalizeStandingRule({
    enabled: false,
    category: 'sandbox',
    toolName: 'wasm_run_python',
    predicates: { language: 'python', maxTimeoutMs: 8000 },
  }, nowMs);
  assert.equal(doesStandingRuleMatch(pausedRule, { toolName: 'wasm_run_python', args: { timeoutMs: 5000 }, nowMs }), false);

  const expiredRule = normalizeStandingRule({
    enabled: true,
    category: 'sandbox',
    toolName: 'wasm_run_python',
    predicates: { language: 'python', maxTimeoutMs: 8000 },
    expiresAtMs: nowMs - 10,
  }, nowMs);
  assert.equal(doesStandingRuleMatch(expiredRule, { toolName: 'wasm_run_python', args: { timeoutMs: 5000 }, nowMs }), false);

  const activeRule = normalizeStandingRule({
    enabled: true,
    category: 'sandbox',
    toolName: 'wasm_run_python',
    predicates: { language: 'python', maxTimeoutMs: 8000 },
    expiresAtMs: nowMs + 60_000,
  }, nowMs);
  assert.equal(doesStandingRuleMatch(activeRule, { toolName: 'wasm_run_python', args: { timeoutMs: 12000 }, nowMs }), false);
  assert.equal(doesStandingRuleMatch(activeRule, { toolName: 'wasm_run_python', args: { timeoutMs: 5000 }, nowMs }), true);
});

test('appendStandingRuleAuditEntry and summarizeStandingRulesMetrics track today and taint counts', () => {
  const nowMs = Date.UTC(2026, 11, 13, 10, 0, 0);
  const rules = [
    normalizeStandingRule({ id: 'r1', enabled: true, toolName: 'wasm_run_python', predicates: { language: 'python' } }, nowMs),
    normalizeStandingRule({ id: 'r2', enabled: false, toolName: 'ws_tasks_upsert', workspaceSlot: 'maths' }, nowMs),
  ];
  let log = [];
  log = appendStandingRuleAuditEntry(log, { decision: 'auto_approved', ruleId: 'r1', toolName: 'wasm_run_python' }, nowMs);
  log = appendStandingRuleAuditEntry(log, { decision: 'suspended_taint', ruleId: 'r1', toolName: 'wasm_run_python' }, nowMs);
  const metrics = summarizeStandingRulesMetrics(rules, log, nowMs);
  assert.equal(metrics.activeCount, 1);
  assert.equal(metrics.pausedCount, 1);
  assert.equal(metrics.autoApprovedToday, 1);
  assert.equal(metrics.taintSuspendedCount, 1);
  assert.equal(metrics.hardBlockedCategoriesCount, 4);
});
