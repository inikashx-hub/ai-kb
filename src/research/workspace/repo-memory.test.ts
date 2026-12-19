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
  filterToolsForPlanMode,
  isRepoRuleFilename,
  isToolAllowedInPlanMode,
  layerRepoRuleFiles,
  parsePlanDraftFromResponse,
  restoreClearedThread,
} from './repo-memory.js';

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

test('layerRepoRuleFiles orders user -> root -> subdir, prioritizes activePath, skips unsafe paths, and caps size', () => {
  const res = layerRepoRuleFiles(
    [
      { path: 'other/AGENTS.md', scope: 'subdir', content: 'Other dir rule' },
      { path: 'src/api/CLAUDE.md', scope: 'subdir', content: 'API rule' },
      { path: '../secret/CLAUDE.md', scope: 'subdir', content: 'Should be ignored' },
      { path: '.git/CLAUDE.md', scope: 'subdir', content: 'Should be ignored too' },
      { path: 'README.md', scope: 'root', content: 'Not a rule file' },
      { path: 'CLAUDE.md', scope: 'root', content: 'Root CLAUDE rule' },
      { path: 'CLAUDE.local.md', scope: 'root', content: 'Local root override' },
      { path: 'CLAUDE.md', scope: 'user', content: 'Global user rule' },
    ],
    { activePath: 'src/api/handler.ts', maxFileChars: 300, maxTotalChars: 2000 }
  );

  assert.equal(res.byScope.user, 1);
  assert.equal(res.byScope.root, 2);
  assert.equal(res.byScope.subdir, 2);
  assert.deepEqual(
    res.files.map(f => `${f.scope}:${f.path}`),
    [
      'user:CLAUDE.md',
      'root:CLAUDE.md',
      'root:CLAUDE.local.md',
      'subdir:src/api/CLAUDE.md',
      'subdir:other/AGENTS.md',
    ]
  );
  assert.equal(res.files[2].isLocal, true);
  assert.match(res.promptBlock, /User Global/);
  assert.match(res.promptBlock, /Repo Root/);
  assert.match(res.promptBlock, /local override/);
  assert.match(res.promptBlock, /API rule/);

  // Budget truncation & dropping
  const capped = layerRepoRuleFiles(
    [
      { path: 'CLAUDE.md', scope: 'root', content: 'A'.repeat(1200) },
      { path: 'AGENTS.md', scope: 'root', content: 'B'.repeat(1200) },
    ],
    { maxFileChars: 400, maxTotalChars: 600, maxFiles: 2 }
  );
  assert.equal(capped.files[0].truncated, true);
  assert.equal(capped.files[1].truncated, true);
  assert.ok(capped.totalChars <= 620);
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
  assert.equal(okReport.repoRuleCount, 2);
  assert.equal(okReport.hasCompactionSummary, true);
  assert.equal(okReport.categories.length, 7);
  assert.equal(okReport.topHeavyTurns[0].role, 'model');
  assert.equal(okReport.usedTokens + okReport.freeTokens, 48_000);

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

  const highCap = computeContextBreakdown({
    maxTokens: 400_000,
    systemPrompt: 'hello',
  });
  assert.equal(highCap.usedTokens + highCap.freeTokens, 400_000);
});

test('focused compaction prompt and deterministic summary preserve focus and file paths', () => {
  const msgs = [
    { role: 'user', text: 'Investigate auth timeout bug in src/server/auth.ts' },
    { role: 'model', text: 'Found stale token check in src/server/auth.ts and tests/auth.test.mjs.' },
    { role: 'user', text: 'Also check css padding' },
  ];
  const prompt = buildFocusedCompactionPrompt(msgs, 'keep auth timeout details');
  assert.match(prompt, /USER FOCUS DIRECTIVE.*keep auth timeout details/);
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

  assert.equal(restoreClearedThread({ id: 'wrong' }, undo), false);
  assert.equal(restoreClearedThread(thread, undo), true);
  assert.equal(thread.nodes.length, 4);
  assert.equal(thread.compactionSummary, '<session-summary>x</session-summary>');
  assert.equal(thread.checkpoints.length, 1);
});
