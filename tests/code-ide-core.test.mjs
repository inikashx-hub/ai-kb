import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFileTree,
  buildPreviewSrcdoc,
  buildStarterTemplates,
  computeUnifiedDiff,
  computeWorkspaceDiff,
  detectLanguage,
  extractCodeBlocks,
  formatUnifiedPatch,
  grepFiles,
  highlightCodeHtml,
  isValidWorkspacePath,
  normalizePath,
  parseTerminalCommand,
  runStaticDiagnostics,
} from "../code/workspace-core.mjs";

test("normalizePath and isValidWorkspacePath block traversal and clean separators", () => {
  assert.equal(normalizePath("./src\\utils//index.js"), "src/utils/index.js");
  assert.equal(normalizePath("../secret.env"), "");
  assert.equal(normalizePath("a/../../b"), "");
  assert.equal(isValidWorkspacePath("src/worker.js"), true);
  assert.equal(isValidWorkspacePath("../outside.js"), false);
  assert.equal(isValidWorkspacePath("bad<name>.js"), false);
});

test("buildFileTree sorts folders before files recursively", () => {
  const tree = buildFileTree(["README.md", "src/worker.js", "src/lib/router.js", "tests/a.test.js"]);
  assert.deepEqual(
    tree.map((n) => `${n.type}:${n.name}`),
    ["dir:src", "dir:tests", "file:README.md"]
  );
  assert.deepEqual(
    tree[0].children.map((n) => `${n.type}:${n.name}`),
    ["dir:lib", "file:worker.js"]
  );
});

test("grepFiles finds exact line numbers across workspace files", () => {
  const hits = grepFiles(
    {
      "src/a.js": "export function hello() {\n  return 'world';\n}",
      "src/b.js": "const greeting = hello();",
    },
    "hello"
  );
  assert.equal(hits.length, 2);
  assert.equal(hits[0].path, "src/a.js");
  assert.equal(hits[0].line, 1);
  assert.equal(hits[1].path, "src/b.js");
  assert.equal(hits[1].line, 1);
});

test("computeWorkspaceDiff computes additions, deletions, and unified patch", () => {
  const base = { "src/a.js": "line1\nline2\n", "src/old.js": "bye" };
  const next = { "src/a.js": "line1\nline2-edited\nline3\n", "src/new.js": "hi" };
  const diff = computeWorkspaceDiff(base, next);
  assert.equal(diff.changedCount, 3);
  const newFileDiff = diff.files.find((f) => f.path === "src/new.js");
  assert.equal(newFileDiff?.deletions, 0);
  assert.equal(newFileDiff?.additions, 1);
  assert.ok(diff.totalAdditions >= 3);
  assert.ok(diff.totalDeletions >= 2);
  const patch = formatUnifiedPatch(diff);
  assert.match(patch, /diff --git a\/src\/a\.js b\/src\/a\.js/);
  assert.match(patch, /\+line2-edited/);
  assert.match(patch, /-line2/);

  const identical = computeUnifiedDiff("x.js", "abc", "abc");
  assert.equal(identical.lines.length, 0);
});

test("runStaticDiagnostics detects JSON errors, JS unclosed braces, and passes clean ESM", () => {
  const issues = runStaticDiagnostics({
    "ok.js": "import { x } from './x.js';\nexport function f(a) { return a + 1; }\n",
    "bad.json": '{ "a": }',
    "unclosed.js": "function foo() { return 1;",
    "note.js": "// TODO: handle timeout\n",
  });
  assert.ok(issues.some((i) => i.path === "bad.json" && i.severity === "error"));
  assert.ok(issues.some((i) => i.path === "unclosed.js" && i.severity === "error"));
  assert.ok(issues.some((i) => i.path === "note.js" && i.severity === "info"));
  assert.ok(!issues.some((i) => i.path === "ok.js"));
});

test("highlightCodeHtml escapes raw HTML and highlights JS keywords", () => {
  const html = highlightCodeHtml(`const s = "<img src=x onerror=alert(1)>";`, "javascript");
  assert.ok(html.includes('<span class="tok-kw">const</span>'));
  assert.ok(!html.includes("<img src=x"));
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
});

test("parseTerminalCommand, extractCodeBlocks, detectLanguage, and buildPreviewSrcdoc", () => {
  assert.deepEqual(parseTerminalCommand('commit "fix edge route"'), ["commit", "fix edge route"]);
  assert.equal(detectLanguage("wrangler.toml"), "toml");
  assert.equal(detectLanguage("src/index.ts"), "typescript");

  const blocks = extractCodeBlocks("Try this:\n```js:src/util.js\nexport const n = 1;\n```");
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].suggestedPath, "src/util.js");
  assert.equal(blocks[0].code, "export const n = 1;");

  const templates = buildStarterTemplates();
  assert.ok(templates.length >= 3);
  const webTpl = templates.find((t) => t.id === "web-app");
  const srcdoc = buildPreviewSrcdoc(webTpl.files, "index.html");
  assert.ok(srcdoc.includes('<style data-file="styles.css">'));
  assert.ok(srcdoc.includes('<script data-file="app.js">'));
});
