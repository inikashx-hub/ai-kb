import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildInlineReviewComment,
  buildShipChecklistSummary,
  computeRenamePreviewSummary,
  formatLspSymbolKind,
  getLspServerForPath,
  lineColFromOffset,
  offsetFromLineCol,
  parseLspConfigJson,
  runStaticSecurityAudit,
} from './code-intelligence.js';
import {
  evaluateGoalExitCondition,
  parseGoalCommandArg,
  parseLoopIntervalMs,
} from './repo-memory.js';

test('parseLspConfigJson validates safe commands, includes builtin TS server, and rejects unsafe entries', () => {
  const valid = parseLspConfigJson(
    JSON.stringify({
      python: {
        command: 'pyright-langserver',
        args: ['--stdio'],
        extensions: ['.py', '.pyi'],
      },
      badShell: {
        command: 'bash',
        args: ['-c', 'echo hi'],
        extensions: ['.rb'],
      },
      badSh: {
        command: 'sh',
        args: ['-lc', 'id'],
        extensions: ['.go'],
      },
      badTraversal: {
        command: '/usr/bin/evil',
        args: [],
        extensions: ['.rs'],
      },
    }),
    '.lsp.json'
  );
  assert.equal(valid.ok, true);
  assert.equal(valid.servers.length, 2);
  assert.equal(valid.servers[0].id, 'builtin-typescript');
  assert.equal(valid.servers[1].id, 'python');
  assert.deepEqual(valid.servers[1].extensions, ['.py', '.pyi']);
  assert.equal(valid.rejected.length, 3);
  assert.deepEqual(
    valid.rejected.map(r => r.id),
    ['badShell', 'badSh', 'badTraversal']
  );

  const matched = getLspServerForPath(valid, 'src/pkg/app.py');
  assert.equal(matched?.id, 'python');
  assert.equal(getLspServerForPath(valid, 'src/app.ts')?.id, 'builtin-typescript');
  assert.equal(getLspServerForPath(valid, 'README.md'), null);

  const invalid = parseLspConfigJson('{not-json', '.lsp.json');
  assert.equal(invalid.ok, false);
  assert.match(String(invalid.error), /Invalid JSON/);

  const empty = parseLspConfigJson('', '.lsp.json');
  assert.equal(empty.ok, true);
  assert.equal(empty.servers.length, 1);
  assert.equal(empty.servers[0].id, 'builtin-typescript');
});

test('position offset conversions, symbol kind formatting, and rename preview summary', () => {
  const src = 'alpha\nbeta gamma\ndelta';
  const off = offsetFromLineCol(src, 2, 6);
  assert.equal(src.slice(off, off + 5), 'gamma');
  assert.deepEqual(lineColFromOffset(src, off), { line: 2, column: 6 });

  assert.equal(formatLspSymbolKind('FunctionDeclaration'), 'function');
  assert.equal(formatLspSymbolKind('interface'), 'interface');
  assert.equal(formatLspSymbolKind('const'), 'constant');
  assert.equal(formatLspSymbolKind('class'), 'class');
  assert.equal(formatLspSymbolKind(12), 'function');

  const summary = computeRenamePreviewSummary(
    [
      { path: 'src/a.ts', line: 10, column: 3 },
      { path: 'src/a.ts', line: 2, column: 1 },
      { path: 'src/a.ts', line: 10, column: 8 },
      { path: 'src/b.ts', line: 5, column: 12 },
    ],
    'oldFn',
    'newFn'
  );
  assert.equal(summary.fileCount, 2);
  assert.equal(summary.locationCount, 4);
  assert.deepEqual(summary.files, ['src/a.ts', 'src/b.ts']);
  assert.match(summary.summary, /"oldFn" -> "newFn" across 2 file\(s\) \(4 reference\(s\)\)/);
});

test('runStaticSecurityAudit catches high-risk patterns and ignores clean code', () => {
  const fakePrivKey = ['-----BEGIN ', 'PRIVATE KEY-----'].join('');
  const fakeApiToken = ['sk-', 'proj-', 'AbCdEfGhIjKlMnOpQrStUv1234'].join('');

  const dirtyReport = runStaticSecurityAudit(
    [
      {
        path: 'src/vuln.ts',
        content: [
          `const pem = "${fakePrivKey}";`,
          `const key = "${fakeApiToken}";`,
          'const out = eval(userInput);',
          'const fn = new Function("return 1");',
          'el = <div dangerouslySetInnerHTML={{ __html: html }} />;',
          'execSync(`ls ${dir}`);',
          'const agent = { rejectUnauthorized: false };',
        ].join('\n'),
      },
      {
        path: 'src/clean.ts',
        content: [
          'export function add(a: number, b: number) {',
          '  return a + b;',
          '}',
          'const example = "AIza_placeholder_your_key_here";',
        ].join('\n'),
      },
    ],
    { scope: 'worktree' }
  );

  assert.equal(dirtyReport.ok, true);
  assert.equal(dirtyReport.passed, false);
  const ids = dirtyReport.findings.map(f => f.id.split(':')[0]);
  assert.ok(ids.includes('secret-private-key'));
  assert.ok(ids.includes('secret-openai-key'));
  assert.ok(ids.includes('danger-eval'));
  assert.ok(ids.includes('danger-new-function'));
  assert.ok(ids.includes('danger-innerhtml'));
  assert.ok(ids.includes('danger-child-exec'));
  assert.ok(ids.includes('danger-tls-disable'));
  assert.equal(dirtyReport.findings.some(f => f.path === 'src/clean.ts'), false);
});

test('inline review comment builder rejects path traversal and accepts valid relative paths', () => {
  const badComment = buildInlineReviewComment({ path: '../secret', line: 1, body: 'nope' });
  assert.equal(badComment.ok, false);

  const absComment = buildInlineReviewComment({ path: '/etc/passwd', line: 1, body: 'nope' });
  assert.equal(absComment.ok, false);

  const okComment = buildInlineReviewComment({
    path: 'src/app.ts',
    line: 42,
    severity: 'blocker',
    body: 'Validate path confinement before reading.',
    layerSha: 'aaaa1111bbbb2222',
  });
  assert.equal(okComment.ok, true);
  if (okComment.ok && okComment.comment) {
    assert.equal(okComment.comment.severity, 'blocker');
    assert.equal(okComment.comment.line, 42);
    assert.equal(okComment.comment.path, 'src/app.ts');
  }
});

test('goal loop interval parsing, command parser, and exit evaluation', () => {
  assert.equal(parseLoopIntervalMs('10s'), 10_000);
  assert.equal(parseLoopIntervalMs('5m'), 300_000);
  assert.equal(parseLoopIntervalMs('3h'), 10_800_000);

  const diagGoal = parseGoalCommandArg('diagnostics --max 4 --every 2m');
  assert.equal(diagGoal.mode, 'diagnostics');
  assert.equal(diagGoal.maxIterations, 4);
  assert.equal(diagGoal.intervalMs, 120_000);

  const cmdGoal = parseGoalCommandArg('npm test --max 3');
  assert.equal(cmdGoal.mode, 'command');
  assert.equal(cmdGoal.condition, 'npm test');
  assert.equal(cmdGoal.maxIterations, 3);

  const promptGoal = parseGoalCommandArg('fix login flow');
  assert.equal(promptGoal.mode, 'prompt');
  assert.equal(parseGoalCommandArg('make test').mode, 'command');
  assert.equal(parseGoalCommandArg('go test ./...').mode, 'command');

  assert.equal(evaluateGoalExitCondition({ mode: 'diagnostics', errorCount: 0, iteration: 1, maxIterations: 3 }).green, true);
  assert.equal(evaluateGoalExitCondition({ mode: 'diagnostics', errorCount: 2, iteration: 1, maxIterations: 3 }).done, false);
  const exhausted = evaluateGoalExitCondition({ mode: 'command', exitCode: 1, iteration: 3, maxIterations: 3 });
  assert.equal(exhausted.done, true);
  assert.equal(exhausted.green, false);
});

test('buildShipChecklistSummary reports ready vs failing steps accurately', () => {
  const ready = buildShipChecklistSummary({
    diagnostics: { ok: true, errorCount: 0, warningCount: 0 },
    security: {
      ok: true,
      scope: 'worktree',
      filesScanned: 4,
      findings: [],
      counts: { critical: 0, high: 0, medium: 0, low: 0 },
      passed: true,
      summary: 'Clean',
    },
    stackLayers: [
      { index: 1, sha: 'abc1234', shortSha: 'abc1234', subject: 'init', author: 'dev', date: '', filesChanged: 1, insertions: 5, deletions: 0 },
    ],
    dirtyFilesCount: 1,
    testRun: { ok: true, exitCode: 0, command: 'npm test' },
  });
  assert.equal(ready.readyToShip, true);
  assert.equal(ready.steps.filter(s => s.status === 'fail').length, 0);

  const blocked = buildShipChecklistSummary({
    diagnostics: { ok: true, errorCount: 2, warningCount: 1 },
    security: {
      ok: true,
      scope: 'worktree',
      filesScanned: 2,
      findings: [],
      counts: { critical: 1, high: 0, medium: 0, low: 0 },
      passed: false,
      summary: 'Critical',
    },
    stackLayers: [],
    dirtyFilesCount: 0,
    testRun: { ok: false, exitCode: 1, command: 'npm test' },
  });
  assert.equal(blocked.readyToShip, false);
  assert.deepEqual(
    blocked.steps.filter(s => s.status === 'fail').map(s => s.id),
    ['diagnostics', 'security', 'tests']
  );
});
