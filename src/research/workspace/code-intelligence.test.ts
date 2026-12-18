import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildInlineReviewComment,
  buildShipChecklistSummary,
  computeRenamePreviewSummary,
  evaluateGoalExitCondition,
  formatLspSymbolKind,
  getLspServerForPath,
  lineColFromOffset,
  offsetFromLineCol,
  parseGoalCommandArg,
  parseLoopIntervalMs,
  parseLspConfigJson,
  parseStackedCommitLog,
  runStaticSecurityAudit,
} from './code-intelligence.js';

test('parseLspConfigJson validates safe commands, supports extensionToLanguage, and rejects unsafe entries', () => {
  const valid = parseLspConfigJson(
    JSON.stringify({
      typescript: {
        command: 'typescript-language-server',
        args: ['--stdio'],
        extensions: ['ts', '.tsx'],
        languages: ['typescript'],
      },
      python: {
        command: 'pyright-langserver',
        args: ['--stdio'],
        extensionToLanguage: { '.py': 'python', '.pyi': 'python' },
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
  assert.deepEqual(valid.servers[0].extensions, ['.ts', '.tsx']);
  assert.deepEqual(valid.servers[1].extensions, ['.py', '.pyi']);
  assert.deepEqual(valid.servers[1].languages, ['python']);
  assert.equal(valid.rejected.length, 3);
  assert.deepEqual(
    valid.rejected.map(r => r.id),
    ['badShell', 'badSh', 'badTraversal']
  );

  const matched = getLspServerForPath(valid, 'src/pkg/app.py');
  assert.equal(matched?.id, 'python');
  assert.equal(getLspServerForPath(valid, 'README.md'), null);

  const invalid = parseLspConfigJson('{not-json', '.lsp.json');
  assert.equal(invalid.ok, false);
  assert.match(String(invalid.error), /Invalid JSON/);

  const empty = parseLspConfigJson('', '.lsp.json');
  assert.equal(empty.ok, true);
  assert.equal(empty.servers.length, 0);
});

test('position offset conversions, symbol kind formatting, and rename preview summary', () => {
  const src = 'alpha\nbeta gamma\ndelta';
  const off = offsetFromLineCol(src, 2, 6);
  assert.equal(src.slice(off, off + 5), 'gamma');
  assert.deepEqual(lineColFromOffset(src, off), { line: 2, column: 6 });

  assert.equal(formatLspSymbolKind('FunctionDeclaration'), 'fn');
  assert.equal(formatLspSymbolKind('interface'), 'interface');
  assert.equal(formatLspSymbolKind('const'), 'var');
  assert.equal(formatLspSymbolKind('class'), 'class');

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
  assert.equal(summary.occurrenceCount, 4);
  assert.deepEqual(summary.files[0].lines, [2, 10]);
  assert.match(summary.summary, /"oldFn" -> "newFn": 4 occurrence\(s\) across 2 file\(s\)/);
});

test('runStaticSecurityAudit catches high-risk patterns and ignores clean code and comments', () => {
  const fakePrivKey = ['-----BEGIN ', 'PRIVATE KEY-----'].join('');
  const fakeApiToken = ['sk-', 'proj-', 'AbCdEfGhIjKlMnOpQrStUv1234'].join('');

  const dirtyReport = runStaticSecurityAudit(
    [
      {
        path: 'src/vuln.ts',
        content: [
          '// safe comment with eval(x)',
          `const pem = "${fakePrivKey}";`,
          `const key = "${fakeApiToken}";`,
          'spawn("ls", [], { shell: true });',
          'const out = eval(userInput);',
          'el = <div dangerouslySetInnerHTML={{ __html: html }} />;',
          'const q = `SELECT * FROM users WHERE id = ${id}`;',
          'const agent = { rejectUnauthorized: false };',
          'obj["__proto__"] = payload;',
          'res.setHeader("Access-Control-Allow-Origin", "*");',
          'execSync(cmd);',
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
  assert.equal(dirtyReport.filesScanned, 2);
  assert.equal(dirtyReport.passed, false);
  const rules = new Set(dirtyReport.findings.map(f => f.ruleId));
  assert.ok(rules.has('hardcoded-private-key'));
  assert.ok(rules.has('hardcoded-api-key'));
  assert.ok(rules.has('command-injection-shell-true'));
  assert.ok(rules.has('dynamic-code-eval'));
  assert.ok(rules.has('unsafe-html-injection'));
  assert.ok(rules.has('sql-string-interpolation'));
  assert.ok(rules.has('tls-verify-disabled'));
  assert.ok(rules.has('proto-pollution-access'));
  assert.ok(rules.has('wildcard-cors-credentials'));
  assert.ok(rules.has('raw-exec-call'));
  assert.equal(dirtyReport.findings.some(f => f.path === 'src/clean.ts'), false);
  assert.equal(dirtyReport.findings.some(f => f.line === 1 && f.path === 'src/vuln.ts'), false);
});

test('stacked commit log parser and inline review comment builder', () => {
  const raw = [
    '\x1eaaaa1111bbbb2222\x1ffeat: add lsp core\x1fAlice\x1f2026-12-18T00:00:00Z\x1f2\x1f120\x1f4',
    '\x1ecccc3333dddd4444\x1ffix: harden rules\x1fBob\x1f2026-12-18T01:00:00Z\x1f1\x1f18\x1f3',
  ].join('\n');
  const layers = parseStackedCommitLog(raw);
  assert.equal(layers.length, 2);
  assert.equal(layers[0].shortSha, 'aaaa111');
  assert.equal(layers[0].filesChanged, 2);
  assert.equal(layers[1].subject, 'fix: harden rules');

  const badComment = buildInlineReviewComment({ path: '../secret', line: 1, body: 'nope' });
  assert.equal(badComment.ok, false);

  const okComment = buildInlineReviewComment({
    path: 'src/app.ts',
    line: 42,
    severity: 'blocker',
    body: 'Validate path confinement before reading.',
    layerSha: 'aaaa1111bbbb2222',
  });
  assert.equal(okComment.ok, true);
  if (okComment.ok) {
    assert.equal(okComment.comment.severity, 'blocker');
    assert.equal(okComment.comment.line, 42);
    assert.equal(okComment.comment.path, 'src/app.ts');
  }
});

test('goal loop interval clamping, command parser, and exit evaluation', () => {
  assert.equal(parseLoopIntervalMs('1s'), 10_000);
  assert.equal(parseLoopIntervalMs('5m'), 300_000);
  assert.equal(parseLoopIntervalMs('3h'), 3_600_000);

  const diagGoal = parseGoalCommandArg('diagnostics --max 4 --every 2m');
  assert.equal(diagGoal.mode, 'diagnostics');
  assert.equal(diagGoal.maxIterations, 4);
  assert.equal(diagGoal.intervalMs, 120_000);

  const cmdGoal = parseGoalCommandArg('npm test --max=3');
  assert.equal(cmdGoal.mode, 'command');
  assert.equal(cmdGoal.condition, 'npm test');
  assert.equal(cmdGoal.maxIterations, 3);

  const promptGoal = parseGoalCommandArg('make auth tests pass');
  assert.equal(promptGoal.mode, 'prompt');
  assert.equal(parseGoalCommandArg('make test').mode, 'command');
  assert.equal(parseGoalCommandArg('go test ./...').mode, 'command');
  assert.equal(parseGoalCommandArg('go fix login flow').mode, 'prompt');

  assert.equal(evaluateGoalExitCondition({ mode: 'diagnostics', errorCount: 0, iteration: 1, maxIterations: 3 }).green, true);
  assert.equal(evaluateGoalExitCondition({ mode: 'diagnostics', errorCount: 2, iteration: 1, maxIterations: 3 }).done, false);
  const exhausted = evaluateGoalExitCondition({ mode: 'command', exitCode: 1, iteration: 3, maxIterations: 3 });
  assert.equal(exhausted.done, true);
  assert.equal(exhausted.green, false);
});

test('buildShipChecklistSummary reports ready vs blockers accurately', () => {
  const ready = buildShipChecklistSummary({
    diagnostics: { ok: true, errorCount: 0, warningCount: 0 },
    security: {
      ok: true,
      scope: 'worktree',
      filesScanned: 4,
      findings: [],
      counts: { critical: 0, high: 0, medium: 0, low: 0 },
      score: 100,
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
  assert.equal(ready.blockers.length, 0);

  const blocked = buildShipChecklistSummary({
    diagnostics: { ok: true, errorCount: 2, warningCount: 1 },
    security: {
      ok: true,
      scope: 'worktree',
      filesScanned: 2,
      findings: [],
      counts: { critical: 1, high: 0, medium: 0, low: 0 },
      score: 70,
      passed: false,
      summary: 'Critical',
    },
    stackLayers: [],
    dirtyFilesCount: 0,
    testRun: { ok: false, exitCode: 1, command: 'npm test' },
  });
  assert.equal(blocked.readyToShip, false);
  assert.equal(blocked.blockers.length, 3);
});
