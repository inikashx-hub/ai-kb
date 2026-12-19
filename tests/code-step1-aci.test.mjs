import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_READ_PAGE_LINES,
  readFileWindow,
  runStaticDiagnostics,
  searchWorkspaceFiles,
  summarizeSearchHits,
} from '../code/workspace-core.mjs';
import {
  DEFAULT_AGENT_MAX_STEPS,
  executeAgentToolCall,
  ensureNonEmptyToolOutput,
  formatToolCallLabel,
  parseRunCommandShim,
} from '../code/agent-core.mjs';

test('readFileWindow defaults to a 120-line numbered page with paging hints', () => {
  const lines = Array.from({ length: 200 }, (_, i) => `const line${i + 1} = ${i + 1};`);
  const page1 = readFileWindow(lines.join('\n'), { path: 'src/big.js' });
  assert.equal(page1.startLine, 1);
  assert.equal(page1.endLine, DEFAULT_READ_PAGE_LINES);
  assert.equal(page1.totalLines, 200);
  assert.equal(page1.hasMoreAfter, true);
  assert.equal(page1.nextStartLine, 121);
  assert.match(page1.output, /\[src\/big\.js lines 1-120 of 200\]/);
  assert.match(page1.output, /120\| const line120 = 120;/);
  assert.match(page1.output, /more lines: startLine=121/);

  const page2 = readFileWindow(lines.join('\n'), { path: 'src/big.js', startLine: 121, endLine: 160 });
  assert.equal(page2.startLine, 121);
  assert.equal(page2.endLine, 160);
  assert.equal(page2.hasMoreBefore, true);
  assert.equal(page2.hasMoreAfter, true);
  assert.match(page2.output, /earlier lines: startLine=1/);
});

test('readFileWindow returns an explicit non-empty message for empty files', () => {
  const res = readFileWindow('', { path: 'empty.js' });
  assert.equal(res.totalLines, 0);
  assert.ok(res.output.trim().length > 0);
  assert.match(res.output, /empty file/i);
});

test('searchWorkspaceFiles defaults to file-path list + hit counts and expands snippets on request', () => {
  const files = {
    'src/a.js': 'const route = 1;\nexport { route };\n',
    'src/b.js': 'route();\n',
  };
  const compact = searchWorkspaceFiles(files, { pattern: 'route' });
  assert.equal(compact.ok, true);
  assert.equal(compact.totalMatches, 3);
  assert.equal(compact.fileCount, 2);
  assert.match(compact.output, /src\/a\.js: 2 hit\(s\)/);
  assert.match(compact.output, /src\/b\.js: 1 hit\(s\)/);
  assert.doesNotMatch(compact.output, /const route = 1;/);

  const expanded = searchWorkspaceFiles(files, { pattern: 'route', includeSnippets: true });
  assert.match(expanded.output, /1\| const route = 1;/);
  assert.equal(expanded.files[0].snippets.length, 2);

  const zero = summarizeSearchHits([], { pattern: 'missingSymbol' });
  assert.ok(zero.output.trim().length > 0);
  assert.match(zero.output, /0 matches/);
});

test('ensureNonEmptyToolOutput never returns blank strings', () => {
  assert.equal(ensureNonEmptyToolOutput(''), 'OK: command succeeded with no output');
  assert.equal(ensureNonEmptyToolOutput('   \n\t  '), 'OK: command succeeded with no output');
  assert.equal(ensureNonEmptyToolOutput(null), 'OK: command succeeded with no output');
  assert.equal(ensureNonEmptyToolOutput(undefined), 'OK: command succeeded with no output');
  assert.equal(ensureNonEmptyToolOutput('hello'), 'hello');
});

test('runStaticDiagnostics validates JS/TS/JSON/CSS/HTML accurately without eval', () => {
  assert.equal(runStaticDiagnostics('const msg = `hi ${name}`; // }\nconst re = /["{]/g;', 'ok.js').ok, true);
  assert.equal(runStaticDiagnostics('{"ok": true}', 'config.json').ok, true);
  assert.equal(runStaticDiagnostics('.a { color: #fff; }', 'site.css').ok, true);
  assert.equal(runStaticDiagnostics('<script>const x = 1;</script>', 'index.html').ok, true);

  const badJs = runStaticDiagnostics('export function broken(a {\n  return a;\n', 'broken.js');
  assert.equal(badJs.ok, false);
  assert.ok(badJs.errorCount >= 1);
  assert.match(badJs.summary, /line 1:/);

  const badStr = runStaticDiagnostics('const s = "unterminated\n', 'str.js');
  assert.equal(badStr.ok, false);
  assert.equal(badStr.diagnostics[0].code, 'unclosed-string');

  const badJson = runStaticDiagnostics('{ bad json', 'broken.json');
  assert.equal(badJson.ok, false);

  const badCss = runStaticDiagnostics('.a { color: red;', 'broken.css');
  assert.equal(badCss.ok, false);

  const badHtml = runStaticDiagnostics('<script>const x = 1;', 'broken.html');
  assert.equal(badHtml.ok, false);
});

test('executeAgentToolCall gates invalid write_file and edit_file before mutating files', async () => {
  const files = new Map([['src/math.js', 'export function add(a, b) {\n  return a + b;\n}\n']]);
  let commits = 0;
  const ctx = {
    files,
    baseFiles: new Map(files),
    onCommitFile: (rel, content) => {
      commits += 1;
      files.set(rel, content);
    },
  };

  const badWrite = await executeAgentToolCall(
    { name: 'write_file', args: { path: 'src/bad.js', content: 'export const x = (\n' } },
    ctx
  );
  assert.equal(badWrite.ok, false);
  assert.equal(badWrite.gated, true);
  assert.equal(files.has('src/bad.js'), false);
  assert.equal(commits, 0);

  const badEdit = await executeAgentToolCall(
    {
      name: 'edit_file',
      args: { path: 'src/math.js', oldText: 'return a + b;', newText: 'return (a + b;' },
    },
    ctx
  );
  assert.equal(badEdit.ok, false);
  assert.equal(badEdit.gated, true);
  assert.match(files.get('src/math.js'), /return a \+ b;/);
  assert.equal(commits, 0);

  const goodEdit = await executeAgentToolCall(
    {
      name: 'edit_file',
      args: { path: 'src/math.js', oldText: 'return a + b;', newText: 'return Number(a) + Number(b);' },
    },
    ctx
  );
  assert.equal(goodEdit.ok, true);
  assert.equal(commits, 1);
  assert.match(goodEdit.output, /edited src\/math\.js/);
});

test('run_command shim maps run/test/check/diff and guarantees non-empty silent output', async () => {
  assert.equal(parseRunCommandShim('node server.js').action, 'run');
  assert.equal(parseRunCommandShim('npm test').action, 'test');
  assert.equal(parseRunCommandShim('lint').action, 'check');
  assert.equal(parseRunCommandShim('git diff').action, 'diff');
  assert.equal(parseRunCommandShim('rm -rf /').ok, false);

  const files = new Map([['src/ok.js', 'export const ok = true;\n']]);
  const baseFiles = new Map([['src/ok.js', 'export const ok = false;\n']]);

  const silentRun = await executeAgentToolCall(
    { name: 'run_command', args: { command: 'run' } },
    { files, baseFiles, onRun: async () => '' }
  );
  assert.equal(silentRun.ok, true);
  assert.equal(silentRun.output, 'OK: command "run" succeeded with no output');

  const checkRes = await executeAgentToolCall(
    { name: 'run_command', args: { command: 'check' } },
    { files, baseFiles }
  );
  assert.equal(checkRes.ok, true);
  assert.match(checkRes.output, /0 syntax errors/);

  const diffRes = await executeAgentToolCall(
    { name: 'run_command', args: { command: 'diff' } },
    { files, baseFiles }
  );
  assert.equal(diffRes.ok, true);
  assert.match(diffRes.output, /-export const ok = false;/);
  assert.match(diffRes.output, /\+export const ok = true;/);

  assert.equal(formatToolCallLabel('run_command', { command: 'check' }), 'run_command("check")');
  assert.ok(DEFAULT_AGENT_MAX_STEPS > 6);
});
