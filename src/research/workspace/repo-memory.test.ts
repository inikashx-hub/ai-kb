import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildDeterministicCompactionSummary,
  buildFocusedCompactionPrompt,
  buildPlanModePromptDirective,
  buildTurnCheckpointRecord,
  computeContextBreakdown,
  computeRewindPreview,
  createClearUndoBuffer,
  discoverSubdirChainForPath,
  isRepoRuleFilename,
  layerRepoRuleFiles,
  restoreClearedThread,
} from './repo-memory.js';
import {
  filterToolsForAutonomousAllowlist,
  filterToolsForPlanMode,
  isToolAllowedInPlanMode,
  parsePlanDraftFromResponse,
} from './coding-session.js';
import { evaluateStratumL1ProvenanceGate } from './stratum-memory.js';

test('isRepoRuleFilename recognizes base and local override rule files case-insensitively', () => {
  assert.equal(isRepoRuleFilename('CLAUDE.md'), true);
  assert.equal(isRepoRuleFilename('src/server/AGENTS.md'), true);
  assert.equal(isRepoRuleFilename('REVIEW.md'), true);
  assert.equal(isRepoRuleFilename('CLAUDE.local.md'), true);
  assert.equal(isRepoRuleFilename('sub/review.local.md'), true);
  assert.equal(isRepoRuleFilename('README.md'), false);
  assert.equal(isRepoRuleFilename('src/app.ts'), false);
  assert.equal(isRepoRuleFilename(''), false);
});

test('discoverSubdirChainForPath returns root-to-leaf directory ancestry', () => {
  assert.deepEqual(discoverSubdirChainForPath('src/server/routes/chat.ts'), [
    '',
    'src',
    'src/server',
    'src/server/routes',
  ]);
  assert.deepEqual(discoverSubdirChainForPath('README.md'), ['']);
  assert.deepEqual(discoverSubdirChainForPath('../escape/CLAUDE.md'), ['']);
  assert.deepEqual(discoverSubdirChainForPath('src/web'), ['', 'src', 'src/web']);
});

test('layerRepoRuleFiles orders root -> subdir -> local, prioritizes activePath, and caps total chars', () => {
  const res = layerRepoRuleFiles(
    [
      { path: 'other/AGENTS.md', scope: 'subdir', content: 'Other dir rule' },
      { path: 'src/api/CLAUDE.md', scope: 'subdir', content: 'API rule' },
      { path: 'CLAUDE.md', scope: 'root', content: 'Root CLAUDE rule' },
      { path: 'CLAUDE.local.md', scope: 'root', content: 'Local root override' },
    ],
    { activePath: 'src/api/handler.ts', maxChars: 2000 }
  );

  assert.deepEqual(
    res.files.map(f => f.path),
    ['CLAUDE.md', 'src/api/CLAUDE.md', 'CLAUDE.local.md']
  );
  assert.match(res.combinedPrompt, /Root CLAUDE rule/);
  assert.match(res.combinedPrompt, /API rule/);
  assert.match(res.combinedPrompt, /Local root override/);

  const capped = layerRepoRuleFiles(
    [
      { path: 'CLAUDE.md', scope: 'root', content: 'A'.repeat(400) },
      { path: 'AGENTS.md', scope: 'root', content: 'B'.repeat(400) },
    ],
    { maxChars: 450 }
  );
  assert.equal(capped.files.length, 1);
  assert.ok(capped.totalChars <= 500);
});

test('filterToolsForAutonomousAllowlist strictly restricts code_* tools while preserving non-code tools', () => {
  const decls = [
    { name: 'code_read_file' },
    { name: 'code_edit_file' },
    { name: 'code_git_pr' },
    { name: 'ptc_exec' },
    { name: 'search_kb_hybrid' },
  ];
  const filtered = filterToolsForAutonomousAllowlist(decls, ['code_read_file', 'code_edit_file']);
  assert.deepEqual(
    filtered.map(d => d.name),
    ['code_read_file', 'code_edit_file', 'ptc_exec', 'search_kb_hybrid']
  );
});

test('Plan Mode read-only gate blocks mutating coding/workspace/MCP-write tools and keeps read tools', () => {
  assert.equal(isToolAllowedInPlanMode('code_read_file'), true);
  assert.equal(isToolAllowedInPlanMode('code_glob'), true);
  assert.equal(isToolAllowedInPlanMode('code_grep'), true);
  assert.equal(isToolAllowedInPlanMode('code_diagnostics'), true);
  assert.equal(isToolAllowedInPlanMode('code_diff'), true);
  assert.equal(isToolAllowedInPlanMode('search_kb_hybrid'), true);

  for (const blocked of [
    'code_write_file',
    'code_edit_file',
    'code_apply_patch',
    'code_exec',
    'code_rollback',
    'code_git_pr',
    'vm_write_file',
    'ws_gmail_send_draft',
    'ws_drive_delete_file',
  ]) {
    assert.equal(isToolAllowedInPlanMode(blocked), false, `${blocked} must be blocked in Plan Mode`);
  }

  assert.equal(isToolAllowedInPlanMode('mcp_custom_tool', 'write'), false);
  assert.equal(isToolAllowedInPlanMode('mcp_custom_tool', 'read'), true);

  const decls = [
    { name: 'code_read_file' },
    { name: 'code_edit_file' },
    { name: 'code_exec' },
    { name: 'mcp_issue_create' },
  ];
  const lookup = new Map([['mcp_issue_create', { accessLevel: 'write' }]]);
  const filtered = filterToolsForPlanMode(decls, lookup);
  assert.deepEqual(
    filtered.map(d => d.name),
    ['code_read_file']
  );

  const directive = buildPlanModePromptDirective({ codingSessionActive: true });
  assert.match(directive, /<kb-plan title=/);
  assert.match(directive, /Approve & Exit Plan Mode/);
});

test('parsePlanDraftFromResponse extracts <kb-plan> blocks cleanly from surrounding prose', () => {
  const md = [
    'I analyzed the repository in read-only mode.',
    '',
    '<kb-plan title="Add Auth Guard">',
    '1. Update `src/server/auth.ts`',
    '2. Add unit tests',
    '</kb-plan>',
    '',
    'Click **Approve & Exit Plan Mode** when ready.',
  ].join('\n');

  const parsed = parsePlanDraftFromResponse(md);
  assert.equal(parsed.plans.length, 1);
  assert.equal(parsed.plans[0].title, 'Add Auth Guard');
  assert.match(parsed.plans[0].body, /src\/server\/auth\.ts/);
  assert.doesNotMatch(parsed.cleanText, /<kb-plan/);
  assert.match(parsed.cleanText, /I analyzed the repository/);
});

test('computeContextBreakdown calculates category tokens, thresholds, and top heavy turns', () => {
  const okReport = computeContextBreakdown({
    maxTokens: 48_000,
    systemPrompt: 'S'.repeat(400),
    repoRulesText: 'R'.repeat(800),
    repoRuleCount: 2,
    projectMemory: 'M'.repeat(200),
    messages: [
      { role: 'user', text: 'short question' },
      { role: 'model', text: 'L'.repeat(1600) },
    ],
    compactionSummary: '<session-summary>kept</session-summary>',
    sources: [{ title: 'Doc', text: 'Z'.repeat(400) }],
    toolDeclarations: [{ name: 'code_read_file', description: 'Read file' }],
  });

  assert.equal(okReport.status, 'ok');
  assert.equal(okReport.categories.length, 7);
  assert.equal(okReport.usedTokens + okReport.remainingTokens, 48_000);

  const warnReport = computeContextBreakdown({
    maxTokens: 4096,
    messages: [{ role: 'user', text: 'x'.repeat(11_500) }],
  });
  assert.equal(warnReport.status, 'warn');

  const dangerReport = computeContextBreakdown({
    maxTokens: 4096,
    messages: [{ role: 'user', text: 'x'.repeat(15_000) }],
  });
  assert.equal(dangerReport.status, 'danger');
});

test('focused compaction prompt and deterministic summary preserve focus and file paths', () => {
  const msgs = [
    { role: 'user', text: 'Investigate auth timeout bug in src/server/auth.ts' },
    { role: 'model', text: 'Found stale token check in src/server/auth.ts and tests/auth.test.mjs.' },
    { role: 'user', text: 'Also check css padding' },
  ];
  const prompt = buildFocusedCompactionPrompt(msgs, 'keep auth timeout details');
  assert.match(prompt, /Prioritize retaining details related to: keep auth timeout details/);
  assert.match(prompt, /src\/server\/auth\.ts/);

  const summary = buildDeterministicCompactionSummary(msgs, 'auth timeout');
  assert.match(summary, /^<session-summary>/);
  assert.match(summary, /Focus: auth timeout/);
  assert.match(summary, /src\/server\/auth\.ts/);
  assert.match(summary, /tests\/auth\.test\.mjs/);
  assert.match(summary, /<\/session-summary>$/);
});

test('rewind preview and clear/undo buffer restore thread state accurately', () => {
  const nodes = [
    { id: 'u1', role: 'user', text: 'turn 1' },
    { id: 'm1', role: 'model', text: 'ans 1' },
    { id: 'u2', role: 'user', text: 'turn 2' },
    { id: 'm2', role: 'model', text: 'ans 2' },
  ];
  const cp1 = buildTurnCheckpointRecord({
    checkpointId: 'cp_1',
    turnIndex: 1,
    nodeCount: 2,
    lastNodeId: 'm1',
    label: 'After turn 1',
    gitCommit: 'abcdef123456',
  });

  const preview = computeRewindPreview(nodes, [cp1], 'cp_1');
  assert.equal(preview.ok, true);
  assert.equal(preview.keptNodes.length, 2);
  assert.equal(preview.droppedCount, 2);
  assert.equal(preview.keptNodes[1].id, 'm1');

  const missing = computeRewindPreview(nodes, [cp1], 'cp_none');
  assert.equal(missing.ok, false);

  const thread = {
    id: 'th_1',
    title: 'Debug Thread',
    nodes,
    compactionSummary: '<session-summary>x</session-summary>',
    checkpoints: [cp1],
  };
  const undo = createClearUndoBuffer(thread);
  assert.ok(undo);
  thread.nodes = [];
  thread.compactionSummary = '';
  thread.checkpoints = [];

  assert.equal(restoreClearedThread(null, undo), false);
  assert.equal(restoreClearedThread(thread, undo), true);
  assert.equal(thread.nodes.length, 4);
  assert.equal(thread.compactionSummary, '<session-summary>x</session-summary>');
});

test('evaluateStratumL1ProvenanceGate blocks canonical rac-lineage poisoning fields and allows clean state', () => {
  const base = { title: 'Build command', content: 'Run npm test', source: 'internal_ship' };
  assert.equal(evaluateStratumL1ProvenanceGate({ ...base, racState: { poisoned: false, ddgPoisoned: false, taintSignals: [] } }).allowed, true);
  assert.equal(evaluateStratumL1ProvenanceGate({ ...base, racState: { poisoned: true } }).allowed, false);
  assert.equal(evaluateStratumL1ProvenanceGate({ ...base, racState: { ddgPoisoned: true } }).allowed, false);
  assert.equal(evaluateStratumL1ProvenanceGate({ ...base, racState: { taintSignals: ['indirect_injection'] } }).allowed, false);
  assert.equal(evaluateStratumL1ProvenanceGate({ ...base, racState: { poisonedNodeIds: ['node_1'] } }).allowed, false);
  assert.equal(evaluateStratumL1ProvenanceGate({ ...base, racState: { tainted: true } }).allowed, false);
  assert.equal(evaluateStratumL1ProvenanceGate({ ...base, racState: { quarantined: true } }).allowed, false);
});
