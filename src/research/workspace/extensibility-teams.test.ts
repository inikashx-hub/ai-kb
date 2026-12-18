import test from 'node:test';
import assert from 'node:assert/strict';

import {
  canClaimTeamTask,
  createTeamMessageRecord,
  createTeamPermissionRequest,
  createTeamTaskRecord,
  diagnoseSkillsHealth,
  evaluateHookRunOutcome,
  evaluatePluginBundle,
  getHooksForEvent,
  matchHookToolPattern,
  parseHooksConfigJson,
  parsePluginManifestJson,
  parseSkillMarkdown,
  runBuiltinPreToolHook,
  summarizeTeamState,
} from './extensibility-teams.js';

test('parseHooksConfigJson validates safe commands, built-ins, and rejects unsafe shells or metacharacters', () => {
  const parsed = parseHooksConfigJson(
    JSON.stringify({
      hooks: {
        PreToolUse: [
          { id: 'sec-check', matcher: 'code_write_file|code_edit_file', builtin: 'block-secrets' },
          { id: 'bad-sh', matcher: '*', command: 'bash', args: ['-c', 'echo pwn'] },
          { id: 'bad-arg', matcher: '*', command: 'node', args: ['-e', 'x;whoami'] },
        ],
        PostToolUse: [
          { id: 'lint', matcher: 'code_*', command: 'npm', args: ['run', 'lint'], blocking: false },
        ],
        UnknownEvent: [{ id: 'nope', command: 'node' }],
      },
    }),
    '.hooks.json'
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.hooks.length, 2);
  assert.equal(parsed.rejected.length, 3);
  assert.equal(matchHookToolPattern('code_write_file|code_edit_file', 'code_edit_file'), true);
  assert.equal(matchHookToolPattern('code_*', 'code_diff'), true);
  assert.equal(matchHookToolPattern('code_*', 'search_kb'), false);

  const pre = getHooksForEvent(parsed, 'PreToolUse', 'code_write_file');
  assert.equal(pre.length, 1);
  assert.equal(pre[0].id, 'sec-check');
});

test('runBuiltinPreToolHook blocks secrets and path traversal cleanly', () => {
  const fakeKey = ['sk-', 'proj-', 'ZyXwVuTsRqPoNmLkJiHgFe9876'].join('');
  const secretHit = runBuiltinPreToolHook('block-secrets', {
    toolName: 'code_write_file',
    args: { path: 'src/a.ts', content: `const k = "${fakeKey}";` },
  });
  assert.equal(secretHit.blocked, true);

  const secretClean = runBuiltinPreToolHook('block-secrets', {
    toolName: 'code_write_file',
    args: { path: 'src/a.ts', content: 'export const ok = 1;' },
  });
  assert.equal(secretClean.ok, true);

  const travHit = runBuiltinPreToolHook('block-traversal', {
    toolName: 'code_read_file',
    args: { path: '../../etc/passwd' },
  });
  assert.equal(travHit.blocked, true);

  const outcome = evaluateHookRunOutcome('PreToolUse', [
    { hookId: 'h1', event: 'PreToolUse', type: 'builtin', ok: false, blocked: true, exitCode: 1, durationMs: 2, summary: 'blocked' },
  ]);
  assert.equal(outcome.blocked, true);
  assert.equal(outcome.passedCount, 0);
});

test('SKILL.md parser, /skill-doctor diagnostics, plugin.json parser, and plugin eval benchmark', () => {
  const goodSkill = parseSkillMarkdown(
    [
      '---',
      'name: security-audit',
      'description: Audit diffs for secrets, XSS, SQL injection, and command injection vulnerabilities.',
      'tags: security, audit, review',
      '---',
      '# Security Audit',
      'Follow the checklist carefully.',
    ].join('\n'),
    '.claude/skills/security-audit/SKILL.md'
  );
  assert.equal(goodSkill.name, 'security-audit');
  assert.equal(goodSkill.hasFrontmatter, true);
  assert.deepEqual(goodSkill.tags, ['security', 'audit', 'review']);
  assert.equal(goodSkill.headings[0], 'Security Audit');

  const badSkill = parseSkillMarkdown('plain text without frontmatter', '.claude/skills/bad/SKILL.md');
  assert.equal(badSkill.hasFrontmatter, false);

  const doctor = diagnoseSkillsHealth([goodSkill, badSkill]);
  assert.equal(doctor.total, 2);
  assert.equal(doctor.healthyCount, 1);
  assert.ok(doctor.issues.some(i => i.code === 'missing-frontmatter'));
  assert.ok(doctor.issues.some(i => i.code === 'weak-description'));

  const plugin = parsePluginManifestJson(
    JSON.stringify({
      name: 'dev-guard',
      version: '1.2.0',
      description: 'Security guardrails plugin',
      skills: ['.claude/skills/security-audit/SKILL.md', '../escape/SKILL.md'],
      hooks: '.hooks.json',
      evals: [{ id: 'e1', query: 'audit diffs for xss vulnerabilities', expectSkill: 'security-audit' }],
    }),
    '.claude/plugins/dev-guard/plugin.json'
  );
  assert.equal(plugin.ok, true);
  assert.equal(plugin.skills.length, 1);
  assert.equal(plugin.rejected.length, 1);

  const evalRes = evaluatePluginBundle(plugin, [goodSkill, badSkill], true);
  assert.equal(evalRes.ok, true);
  assert.equal(evalRes.passed, evalRes.total);
  assert.equal(evalRes.score, 100);
});

test('Agent Teams pure records, dependency gating, messaging, and permission summary', () => {
  const t1 = createTeamTaskRecord({ id: 't1', title: 'Write schema', priority: 'high' });
  const t2 = createTeamTaskRecord({ id: 't2', title: 'Add tests', blockedBy: ['t1'] });
  assert.equal(t1.ok, true);
  assert.equal(t2.ok, true);
  if (!t1.ok || !t2.ok) return;
  assert.equal(t2.task.status, 'blocked');

  const blockedCheck = canClaimTeamTask(t2.task, [t1.task, t2.task], 'worker-1');
  assert.equal(blockedCheck.ok, false);

  t1.task.status = 'done';
  const unblockedCheck = canClaimTeamTask(t2.task, [t1.task, t2.task], 'worker-1');
  assert.equal(unblockedCheck.ok, true);

  const msg = createTeamMessageRecord({ from: 'worker-1', to: 'coordinator', body: 'Schema is ready.' });
  assert.equal(msg.ok, true);
  const perm = createTeamPermissionRequest({ agentName: 'worker-2', toolName: 'code_exec', summary: 'Run tests', risk: 'low' });
  assert.equal(perm.ok, true);
  if (!msg.ok || !perm.ok) return;

  const summary = summarizeTeamState({
    tasks: [t1.task, t2.task],
    messages: [msg.message],
    permissions: [perm.request],
    viewerName: 'coordinator',
  });
  assert.equal(summary.doneTasks, 1);
  assert.equal(summary.openTasks, 1);
  assert.equal(summary.unreadMessages, 1);
  assert.equal(summary.pendingPermissions, 1);
});
