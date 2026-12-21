import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import {
  buildShipChecklistSummary,
  compileRepoPolicies,
  evaluateRepoPolicies,
} from '../web/lib/coding-session-core.mjs';
import { createCodingSessionManager, discoverRepoRulesFromDir } from '../server-coding.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function initGitRepo(dir, files = {}) {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'ignore' });
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'chore: initial commit'], { cwd: dir, stdio: 'ignore' });
}

test('compileRepoPolicies parses fenced JSON, directives, natural language, and PR template headings', () => {
  const ruleFiles = [
    {
      path: 'AGENTS.md',
      content: [
        '# Repository Rules',
        '- Do not modify secrets/** or config/prod.json',
        '- Require tests when changing src/**',
        '- Use conventional commits for all PRs',
        '- Include an AI disclosure in the PR description',
        '- No console.log in production diffs',
        '- No TODO comments in added code',
        'file_naming: kebab-case',
        'required_lint: npm run lint',
        '```aikb-policy',
        JSON.stringify({
          forbidden_paths: ['infra/terraform/**'],
          required_test_files: ['tests/smoke.test.mjs'],
          pr_sections: ['Risk Assessment'],
        }),
        '```',
      ].join('\n'),
    },
  ];
  const prTemplateContent = [
    '## Summary',
    'Describe your change.',
    '## Testing',
    'How did you test?',
  ].join('\n');

  const compiled = compileRepoPolicies(ruleFiles, { prTemplateContent });
  assert.ok(compiled.forbiddenPaths.includes('secrets/**'));
  assert.ok(compiled.forbiddenPaths.includes('config/prod.json'));
  assert.ok(compiled.forbiddenPaths.includes('infra/terraform/**'));
  assert.ok(compiled.requireTestsWhenChanging.includes('src/**'));
  assert.ok(compiled.requiredTestFiles.includes('tests/smoke.test.mjs'));
  assert.equal(compiled.fileNaming, 'kebab-case');
  assert.equal(compiled.forbidConsoleLog, true);
  assert.equal(compiled.forbidTodo, true);
  assert.equal(compiled.requireLintCheck, true);
  assert.equal(compiled.requireConventionalCommit, true);
  assert.equal(compiled.requireAiDisclosure, true);
  assert.ok(compiled.requiredPrSections.includes('Summary'));
  assert.ok(compiled.requiredPrSections.includes('Testing'));
  assert.ok(compiled.requiredPrSections.includes('Risk Assessment'));
  assert.ok(compiled.ruleCount >= 8);
});

test('evaluateRepoPolicies detects violations with actionable diffs and only checks added diff lines', () => {
  const policy = compileRepoPolicies([
    {
      path: 'AGENTS.md',
      content: [
        '```aikb-policy',
        JSON.stringify({
          forbidden_paths: ['secrets/**'],
          require_tests_when_changing: ['src/**'],
          file_naming: 'kebab-case',
          forbid_console_log: true,
          forbid_todo: true,
          require_lint_check: true,
          require_conventional_commit: true,
          pr_sections: ['Summary', 'Testing'],
          require_ai_disclosure: true,
        }),
        '```',
      ].join('\n'),
    },
  ]);

  const diffWithRemovedOnly = [
    'diff --git a/src/my-helper.js b/src/my-helper.js',
    '--- a/src/my-helper.js',
    '+++ b/src/my-helper.js',
    '-console.log("old debug");',
    '-// TODO: remove old note',
    ' export const ok = true;',
    '+export const fixed = true;',
  ].join('\n');

  const failing = evaluateRepoPolicies(policy, {
    changedFiles: ['secrets/api.key', 'src/BadName.js'],
    diffText: [
      'diff --git a/src/BadName.js b/src/BadName.js',
      '+++ b/src/BadName.js',
      '+console.log("added debug");',
      '+// TODO: finish later',
    ].join('\n'),
    commitMessage: 'quick patch',
    prBody: 'Just changed stuff.',
    diagnostics: { ok: false, errorCount: 2 },
  });

  assert.equal(failing.ok, false);
  assert.equal(failing.failedCount, 9);
  assert.match(failing.actionableDiff, /\[forbidden_paths\]/);
  assert.match(failing.actionableDiff, /\[required_tests\]/);
  assert.match(failing.actionableDiff, /\[file_naming\]/);
  assert.match(failing.actionableDiff, /\[no_console_log\]/);
  assert.match(failing.actionableDiff, /\[no_todo\]/);
  assert.match(failing.actionableDiff, /\[required_lint\]/);
  assert.match(failing.actionableDiff, /\[commit_template\]/);
  assert.match(failing.actionableDiff, /\[pr_template\]/);
  assert.match(failing.actionableDiff, /\[ai_disclosure\]/);

  const passing = evaluateRepoPolicies(policy, {
    changedFiles: ['src/my-helper.js', 'tests/my-helper.test.js'],
    diffText: diffWithRemovedOnly,
    commitMessage: 'fix(helper): remove legacy debug logging',
    prBody: [
      '## Summary',
      'Removed debug output.',
      '## Testing',
      'Unit test added.',
      'AI-assisted: prepared with a coding agent and verified.',
    ].join('\n'),
    diagnostics: { ok: true, errorCount: 0 },
  });

  assert.equal(passing.ok, true);
  assert.equal(passing.failedCount, 0);
  assert.equal(passing.passedCount, 9);
  assert.equal(passing.actionableDiff, '');
});

test('evaluateRepoPolicies handles camelCase, snake_case, and pathological glob inputs safely', () => {
  const camelPolicy = compileRepoPolicies([{ path: 'AGENTS.md', content: 'file_naming: camelCase' }]);
  assert.equal(evaluateRepoPolicies(camelPolicy, { changedFiles: ['src/userService.ts'] }).ok, true);
  assert.equal(evaluateRepoPolicies(camelPolicy, { changedFiles: ['src/user-service.ts'] }).ok, false);

  const snakePolicy = compileRepoPolicies([{ path: 'AGENTS.md', content: 'file_naming: snake_case' }]);
  assert.equal(evaluateRepoPolicies(snakePolicy, { changedFiles: ['src/user_service.py'] }).ok, true);
  assert.equal(evaluateRepoPolicies(snakePolicy, { changedFiles: ['src/UserService.py'] }).ok, false);

  const globPolicy = {
    forbiddenPaths: ['a/**/**/b/**/**/c/**/**/d'],
  };
  const start = Date.now();
  const res = evaluateRepoPolicies(globPolicy, {
    changedFiles: [`${'a/'.repeat(60)}x.txt`],
  });
  assert.equal(res.ok, true);
  assert.ok(Date.now() - start < 250, 'Safe glob matching must complete without ReDoS backtracking');
});

test('buildShipChecklistSummary includes repo_policy when provided and stays backward-compatible when omitted', () => {
  const baseInput = {
    diagnostics: { ok: true, errorCount: 0, warnCount: 0 },
    security: { ok: true, highCount: 0, mediumCount: 0, findingCount: 0 },
    stackLayers: [],
    dirtyFilesCount: 1,
    testRun: { ok: true, skipped: true },
  };
  const legacy = buildShipChecklistSummary(baseInput);
  assert.equal(legacy.checks.some(i => i.id === 'repo_policy'), false);
  assert.equal(legacy.ready, true);

  const withFail = buildShipChecklistSummary({
    ...baseInput,
    policyReport: {
      ok: false,
      passedCount: 1,
      failedCount: 1,
      totalCount: 2,
      summary: '1 repo policy violation(s) found (1/2 passed).',
    },
  });
  assert.equal(withFail.ready, false);
  const failItem = withFail.checks.find(i => i.id === 'repo_policy');
  assert.equal(failItem?.ok, false);
  assert.equal(failItem?.status, 'fail');

  const withPass = buildShipChecklistSummary({
    ...baseInput,
    policyReport: {
      ok: true,
      passedCount: 2,
      failedCount: 0,
      totalCount: 2,
      summary: '2/2 repo policy check(s) passed.',
    },
  });
  assert.equal(withPass.ready, true);
  const passItem = withPass.checks.find(i => i.id === 'repo_policy');
  assert.equal(passItem?.ok, true);
  assert.equal(passItem?.status, 'pass');
});

test('discoverRepoRulesFromDir ignores symlinked PR templates escaping repo root', () => {
  const repoDir = makeTempDir('aikb-policy-sym-');
  const outsideDir = makeTempDir('aikb-policy-out-');
  try {
    const outsideFile = path.join(outsideDir, 'template.md');
    fs.writeFileSync(outsideFile, '## Leaked Section\nSecret template\n', 'utf8');
    fs.mkdirSync(path.join(repoDir, '.github'), { recursive: true });
    fs.symlinkSync(outsideFile, path.join(repoDir, '.github', 'PULL_REQUEST_TEMPLATE.md'));
    fs.writeFileSync(path.join(repoDir, 'AGENTS.md'), '- Use conventional commits\n', 'utf8');

    const discovered = discoverRepoRulesFromDir(repoDir);
    assert.equal(discovered.ok, true);
    assert.equal(discovered.prTemplatePath, undefined);
    assert.equal(discovered.policies.requiredPrSections.length, 0);
    assert.equal(discovered.policies.requireConventionalCommit, true);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('codingManager enforces pre-PR policy gate in runShipChecks and createPullRequestFromSession', async () => {
  const baseDir = makeTempDir('aikb-step5-base-');
  const repoDir = path.join(baseDir, 'ws-policy');
  const dataDir = makeTempDir('aikb-step5-data-');
  const manager = createCodingSessionManager({ dataDir, defaultBaseDir: baseDir });
  let sessionId = '';
  try {
    initGitRepo(repoDir, {
      'AGENTS.md': [
        '# Policies',
        '- Do not modify infra/**',
        '- Require tests when changing src/**',
        '- No console.log in diffs',
        '- Use conventional commits',
        '- Include an AI disclosure in the PR description',
      ].join('\n'),
      '.github/PULL_REQUEST_TEMPLATE.md': '## Summary\n\n## Verification\n',
      'src/calc.js': 'export function add(a, b) { return a + b; }\n',
      'infra/prod.json': '{"replicas":2}\n',
    });

    const created = await manager.startSession({
      workspaceId: 'ws-policy',
      title: 'Policy test',
    });
    assert.equal(created.ok, true);
    sessionId = created.session.sessionId;

    const rules = manager.discoverRepoRules({ workspaceId: 'ws-policy', sessionId });
    assert.equal(rules.ok, true);
    assert.equal(rules.prTemplatePath, '.github/PULL_REQUEST_TEMPLATE.md');
    assert.ok(rules.policies.forbiddenPaths.includes('infra/**'));
    assert.ok(rules.policies.requiredPrSections.includes('Verification'));

    // Mutate forbidden path + source without tests + untracked file with console.log
    const w1 = manager.writeFile({
      workspaceId: 'ws-policy',
      sessionId,
      path: 'infra/prod.json',
      content: '{"replicas":9}\n',
    });
    assert.equal(w1.ok, true);
    const w2 = manager.writeFile({
      workspaceId: 'ws-policy',
      sessionId,
      path: 'src/calc.js',
      content: 'export function add(a, b) { return a + b + 0; }\n',
    });
    assert.equal(w2.ok, true);
    const w3 = manager.writeFile({
      workspaceId: 'ws-policy',
      sessionId,
      path: 'src/new-helper.js',
      content: 'export function debug() { console.log("oops"); }\n',
    });
    assert.equal(w3.ok, true);

    const shipFail = await manager.runShipChecks({
      workspaceId: 'ws-policy',
      sessionId,
      commitMessage: 'bad message',
      prBody: 'Missing sections',
    });
    assert.equal(shipFail.ok, true);
    assert.equal(shipFail.repoPolicies.ok, false);
    assert.equal(shipFail.checklist.ready, false);
    assert.match(shipFail.repoPolicies.actionableDiff, /forbidden_paths/);
    assert.match(shipFail.repoPolicies.actionableDiff, /no_console_log/);

    const headBefore = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: created.session.worktreeDir,
      encoding: 'utf8',
    }).trim();

    const blockedPr = await manager.createPullRequestFromSession({
      workspaceId: 'ws-policy',
      sessionId,
      title: 'bad message',
      body: 'Missing sections',
      localCommitOnly: true,
    });
    assert.equal(blockedPr.ok, false);
    assert.equal(blockedPr.status, 422);
    assert.equal(blockedPr.policyBlocked, true);
    assert.ok(blockedPr.actionableDiff.length > 0);

    const headAfterBlock = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: created.session.worktreeDir,
      encoding: 'utf8',
    }).trim();
    assert.equal(headAfterBlock, headBefore, 'Blocked PR must not create a commit');

    // Fix all policy violations: revert infra/, clean untracked console.log, add test
    execFileSync('git', ['checkout', '--', 'infra/prod.json'], {
      cwd: created.session.worktreeDir,
      stdio: 'ignore',
    });
    manager.writeFile({
      workspaceId: 'ws-policy',
      sessionId,
      path: 'src/new-helper.js',
      content: 'export function debug() { return "clean"; }\n',
    });
    manager.writeFile({
      workspaceId: 'ws-policy',
      sessionId,
      path: 'tests/calc.test.js',
      content: 'import assert from "node:assert/strict"; assert.equal(1 + 1, 2);\n',
    });

    const prBody = [
      '## Summary',
      'Cleaned helper and added unit test.',
      '## Verification',
      'Verified with node:test.',
      'AI-assisted: changes prepared with a coding agent.',
    ].join('\n');

    const passedPr = await manager.createPullRequestFromSession({
      workspaceId: 'ws-policy',
      sessionId,
      title: 'feat(calc): add clean helper and tests',
      commitMessage: 'feat(calc): add clean helper and tests',
      body: prBody,
      localCommitOnly: true,
    });
    assert.equal(passedPr.ok, true);
    assert.equal(passedPr.commitCreated, true);
    assert.equal(passedPr.repoPolicies.ok, true);
  } finally {
    if (sessionId) {
      await manager.closeSession({ workspaceId: 'ws-policy', sessionId, removeBranch: true }).catch(() => {});
    }
    manager.dispose?.();
    fs.rmSync(baseDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
