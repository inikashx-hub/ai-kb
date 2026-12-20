import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatLineNumbered,
  isReadOnlyExecCommand,
  parseGithubSlug,
  parseNumstatDiff,
  parseTscOutputLines,
  sanitizeRelPath,
} from '../lib/coding-worktree-helpers.mjs';
import { renderShareHtml, escapeHtml } from '../workers/worker-workspace/lib/share-html.mjs';

test('sanitizeRelPath normalizes valid paths and blocks traversal or .git', () => {
  assert.equal(sanitizeRelPath('src\\web\\app.ts'), 'src/web/app.ts');
  assert.equal(sanitizeRelPath('/lib/helpers.mjs'), 'lib/helpers.mjs');
  assert.equal(sanitizeRelPath(''), '');
  assert.throws(() => sanitizeRelPath('../etc/passwd'));
  assert.throws(() => sanitizeRelPath('foo/.git/config'));
  assert.throws(() => sanitizeRelPath('bad\0path'));
});

test('isReadOnlyExecCommand allows read-only checks and rejects mutating commands', () => {
  assert.equal(isReadOnlyExecCommand('ls', ['-la']), true);
  assert.equal(isReadOnlyExecCommand('git', ['status']), true);
  assert.equal(isReadOnlyExecCommand('git', ['branch', '--show-current']), true);
  assert.equal(isReadOnlyExecCommand('node', ['--version']), true);
  assert.equal(isReadOnlyExecCommand('git', ['push']), false);
  assert.equal(isReadOnlyExecCommand('git', ['branch', '-D', 'old']), false);
  assert.equal(isReadOnlyExecCommand('rm', ['-rf', 'dist']), false);
});

test('formatLineNumbered, parseNumstatDiff, parseGithubSlug, and parseTscOutputLines behave deterministically', () => {
  const numbered = formatLineNumbered('a\nb\nc\nd', 2, 3);
  assert.equal(numbered.totalLines, 4);
  assert.equal(numbered.hasMoreBefore, true);
  assert.equal(numbered.hasMoreAfter, true);
  assert.equal(numbered.nextStartLine, 4);
  assert.equal(numbered.numberedContent, '  2| b\n  3| c');

  const diff = parseNumstatDiff('12\t3\tsrc/a.ts\n-\t-\tlogo.png\n');
  assert.equal(diff.totalFiles, 2);
  assert.equal(diff.totalAdditions, 12);
  assert.equal(diff.totalDeletions, 3);

  assert.deepEqual(parseGithubSlug('git@github.com:org/repo.git'), { owner: 'org', repo: 'repo' });
  assert.deepEqual(parseGithubSlug('https://github.com/org/repo'), { owner: 'org', repo: 'repo' });
  assert.equal(parseGithubSlug('https://example.com/org/repo'), null);

  const tsc = parseTscOutputLines('src/app.ts(10,5): error TS2304: Cannot find name x', '/repo');
  assert.equal(tsc.length, 1);
  assert.equal(tsc[0].code, 'TS2304');
  assert.equal(tsc[0].line, 10);
  assert.equal(tsc[0].column, 5);
});

test('renderShareHtml escapes untrusted content and sandboxes HTML artifacts', () => {
  assert.equal(escapeHtml('<a href="x">\'&</a>'), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&lt;/a&gt;');
  const html = renderShareHtml({
    title: '<script>alert(1)</script>',
    role: 'coordinator',
    nodes: [{ role: 'user', text: 'Hi\n<b>world</b>' }],
    artifacts: [{ type: 'html', title: 'Demo', content: '<div>ok</div>' }],
  });
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /Hi<br>&lt;b&gt;world&lt;\/b&gt;/);
  assert.match(html, /sandbox="allow-scripts"/);
});
