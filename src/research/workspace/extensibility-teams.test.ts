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
  parseGitPluginSpec,
  parseHooksConfigJson,
  parsePluginManifestJson,
  parseServerSkillCommand,
  parseSkillMarkdown,
  quarantineProvenanceSubgraph,
  resolveServerSkillMatch,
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
          { id: 'bad-abs-path', matcher: '*', command: '/tmp/evil/node', args: ['-v'] },
          { id: 'bad-rel-path', matcher: '*', command: './attacker/git', args: ['status'] },
          { id: 'bad-win-path', matcher: '*', command: 'C:\\evil\\npm', args: ['test'] },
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
  assert.equal(parsed.rejected.length, 6);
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

test('parseGitPluginSpec strictly validates owner/repo[@ref] and rejects flags, traversal, and arbitrary URLs', () => {
  const simple = parseGitPluginSpec('acme/qa-toolkit');
  assert.equal(simple.ok, true);
  if (simple.ok) {
    assert.equal(simple.owner, 'acme');
    assert.equal(simple.repo, 'qa-toolkit');
    assert.equal(simple.ref, '');
    assert.equal(simple.cloneUrl, 'https://github.com/acme/qa-toolkit.git');
    assert.equal(simple.pluginDirName, 'acme__qa-toolkit');
  }

  const withRef = parseGitPluginSpec('acme/qa-toolkit@v1.2.3');
  assert.equal(withRef.ok, true);
  if (withRef.ok) assert.equal(withRef.ref, 'v1.2.3');

  const withOverride = parseGitPluginSpec('acme/qa-toolkit.git', 'release/2026');
  assert.equal(withOverride.ok, true);
  if (withOverride.ok) {
    assert.equal(withOverride.repo, 'qa-toolkit');
    assert.equal(withOverride.ref, 'release/2026');
  }

  assert.equal(parseGitPluginSpec('').ok, false);
  assert.equal(parseGitPluginSpec('--upload-pack=evil/repo').ok, false);
  assert.equal(parseGitPluginSpec('acme/../etc').ok, false);
  assert.equal(parseGitPluginSpec('https://evil.com/a/b.git').ok, false);
  assert.equal(parseGitPluginSpec('git@github.com:acme/repo.git').ok, false);
  assert.equal(parseGitPluginSpec('acme/repo;whoami').ok, false);
  assert.equal(parseGitPluginSpec('acme/repo@../bad').ok, false);
  assert.equal(parseGitPluginSpec('acme/repo@--flag').ok, false);
  assert.equal(parseGitPluginSpec('only-one-segment').ok, false);
  assert.equal(parseGitPluginSpec('a/b/c').ok, false);
});

test('parseServerSkillCommand and resolveServerSkillMatch route bundled server:skill commands deterministically', () => {
  const cmd = parseServerSkillCommand('/qa-kit:audit src/server');
  assert.equal(cmd.ok, true);
  if (cmd.ok) {
    assert.equal(cmd.server, 'qa-kit');
    assert.equal(cmd.skillName, 'audit');
    assert.equal(cmd.args, 'src/server');
    assert.equal(cmd.command, 'qa-kit:audit');
  }
  assert.equal(parseServerSkillCommand('no-colon').ok, false);
  assert.equal(parseServerSkillCommand(':missing-server').ok, false);
  assert.equal(parseServerSkillCommand('bad:cmd:extra').ok, false);

  const skillA = parseSkillMarkdown(
    '---\nname: audit\ndescription: Audit repository security and tests.\nserver: qa-kit\n---\n# Audit',
    '.claude/plugins/acme__qa-kit/skills/audit/SKILL.md',
    'plugin'
  );
  const skillB = parseSkillMarkdown(
    '---\nname: deploy\ndescription: Deploy checks for ops plugin.\n---\n# Deploy',
    '.claude/plugins/acme__ops-kit/skills/deploy/SKILL.md',
    'plugin'
  );
  const plugins = [
    { name: 'qa-kit', path: '.claude/plugins/acme__qa-kit/plugin.json', skills: ['skills/audit/SKILL.md'] },
    { name: 'ops-kit', path: '.claude/plugins/acme__ops-kit/plugin.json', skills: ['skills/deploy/SKILL.md'] },
  ];

  const matchA = resolveServerSkillMatch('/qa-kit:audit --strict', [skillA, skillB], plugins, [{ id: 'qa-kit' }]);
  assert.equal(matchA.ok, true);
  assert.equal(matchA.skill.path, skillA.path);
  assert.equal(matchA.args, '--strict');
  assert.equal(matchA.plugin.name, 'qa-kit');

  const matchShortRepo = resolveServerSkillMatch('ops-kit:deploy', [skillA, skillB], plugins, []);
  assert.equal(matchShortRepo.ok, true);
  assert.equal(matchShortRepo.skill.path, skillB.path);

  const missSkill = resolveServerSkillMatch('qa-kit:missing', [skillA, skillB], plugins, []);
  assert.equal(missSkill.ok, false);
  assert.match(missSkill.error, /Available: qa-kit:audit/);
});

test('Phase-5 P2 fixes: BFS provenance quarantine across deep chains and repeated wildcard glob matching', () => {
  const board = {
    tasks: [
      { id: 't0', status: 'done', provenanceId: [] },
      { id: 't1', status: 'open', blockedBy: ['t0'], provenanceId: [] },
      { id: 't2', status: 'open', provenanceId: ['t1'] },
      { id: 't3', status: 'open', blockedBy: ['m1'], provenanceId: [] },
      { id: 'clean', status: 'open', provenanceId: [] },
    ],
    messages: [
      { id: 'm0', taskId: 't2', provenanceId: [] },
      { id: 'm1', replyToId: 'm0', provenanceId: [] },
      { id: 'mClean', taskId: 'clean', provenanceId: [] },
    ],
  };

  const res = quarantineProvenanceSubgraph(board, 't0', { nowIso: '2026-01-01T00:00:00.000Z' });
  assert.equal(res.ok, true);
  assert.deepEqual(res.quarantinedTaskIds.sort(), ['t0', 't1', 't2', 't3']);
  assert.deepEqual(res.quarantinedMessageIds.sort(), ['m0', 'm1']);
  assert.deepEqual(res.untouchedTaskIds, ['clean']);
  assert.deepEqual(res.untouchedMessageIds, ['mClean']);

  // Repeated wildcards collapse cleanly without backtracking stalls
  assert.equal(matchHookToolPattern('code_***_file', 'code_write_file'), true);
  assert.equal(matchHookToolPattern('code_***_file', 'search_kb'), false);
});

test('Phase-5 P3 fixes: backslash skill fallback, NUL/drive plugin skill rejection, and null board entries', () => {
  const winSkill = parseSkillMarkdown('# Body', 'skills\\audit\\SKILL.md');
  assert.equal(winSkill.name, 'audit');

  const manifest = parsePluginManifestJson(
    JSON.stringify({
      name: 'p',
      skills: ['skills/ok/SKILL.md', 'C:\\evil\\SKILL.md', 'skills/nul\0/SKILL.md'],
    }),
    'plugin.json'
  );
  assert.equal(manifest.ok, true);
  assert.deepEqual(manifest.skills, ['skills/ok/SKILL.md']);
  assert.equal(manifest.rejected.length, 2);

  const qRes = quarantineProvenanceSubgraph(
    { tasks: [null, { id: 't0', status: 'done' }], messages: [null, { id: 'm0', taskId: 't0' }] },
    't0',
    { nowIso: '2026-01-01T00:00:00.000Z' }
  );
  assert.equal(qRes.ok, true);
  assert.deepEqual(qRes.quarantinedTaskIds, ['t0']);
  assert.deepEqual(qRes.quarantinedMessageIds, ['m0']);
});

test('Phase-5 P2 regressions: block-traversal inspects all path-like fields and canClaimTeamTask resolves indexed blockers', () => {
  for (const key of ['filePath', 'targetPath', 'dirPath', 'source', 'dest', 'destination']) {
    const res = runBuiltinPreToolHook('block-traversal', {
      toolName: 'code_move_file',
      args: { [key]: '../secret/.env' },
    });
    assert.equal(res.blocked, true, `Expected ${key} traversal to be blocked`);
  }
  const clean = runBuiltinPreToolHook('block-traversal', {
    toolName: 'code_move_file',
    args: { filePath: 'src/ok.ts', dest: 'src/renamed.ts' },
  });
  assert.equal(clean.ok, true);

  const tasks = [
    { id: 'dep-open', status: 'todo' },
    { id: 'dep-done', status: 'done' },
  ];
  assert.equal(canClaimTeamTask({ id: 'child-1', blockedBy: ['dep-open'] }, tasks).ok, false);
  assert.equal(canClaimTeamTask({ id: 'child-2', blockedBy: ['dep-done'] }, tasks).ok, true);
});

test('Phase-5 P3 regressions: hook timeoutMs is truncated to finite integer', () => {
  const parsed = parseHooksConfigJson(
    JSON.stringify({
      hooks: {
        PreToolUse: [
          { id: 'b1', builtin: 'block-secrets', timeoutMs: 1234.9 },
          { id: 'c1', command: 'echo', args: ['ok'], timeoutMs: Number.POSITIVE_INFINITY },
        ],
      },
    })
  );
  assert.equal(parsed.hooks[0].timeoutMs, 1234);
  assert.equal(parsed.hooks[1].timeoutMs, 10_000);
});

