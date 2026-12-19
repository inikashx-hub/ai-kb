import test from "node:test";
import assert from "node:assert/strict";

import {
  PERMISSION_MODES,
  cyclePermissionMode,
  getPermissionModeMeta,
  matchSlashCommands,
  matchAtFileMentions,
  extractMentionedPaths,
  estimateTokens,
  formatTokenCount,
  isMutatingTool,
  applyExactEdit,
  parseAgentToolCalls,
  formatToolCallLabel,
  buildAgentSystemPrompt,
  renderMarkdownLite,
} from "../code/agent-core.mjs";

test("permission modes cycle cleanly plan -> ask -> auto -> plan", () => {
  assert.equal(PERMISSION_MODES.length, 3);
  assert.equal(cyclePermissionMode("plan"), "ask");
  assert.equal(cyclePermissionMode("ask"), "auto");
  assert.equal(cyclePermissionMode("auto"), "plan");
  assert.equal(getPermissionModeMeta("plan").shortLabel, "Plan");
});

test("matchSlashCommands filters commands and ignores multi-word args", () => {
  const imp = matchSlashCommands("/im");
  assert.equal(imp.length, 1);
  assert.equal(imp[0].cmd, "/import");
  assert.equal(matchSlashCommands("/import owner/repo").length, 0);
  assert.equal(matchSlashCommands("hello").length, 0);
  assert.ok(matchSlashCommands("/").length >= 10);
});

test("matchAtFileMentions and extractMentionedPaths work across workspace files", () => {
  const files = ["src/router.js", "src/worker.js", "tests/router.test.js", "README.md"];
  const m = matchAtFileMentions("fix bug in @rou", 15, files);
  assert.equal(m.active, true);
  assert.equal(m.query, "rou");
  assert.deepEqual(m.items, ["src/router.js", "tests/router.test.js"]);

  const refs = extractMentionedPaths("compare @src/router.js with @missing.js and @tests/router.test.js", files);
  assert.deepEqual(refs, ["src/router.js", "tests/router.test.js"]);
});

test("estimateTokens and formatTokenCount stay consistent", () => {
  assert.equal(estimateTokens(""), 0);
  assert.equal(estimateTokens("abcd"), 1);
  assert.equal(estimateTokens("a".repeat(400)), 100);
  assert.equal(formatTokenCount(850), "850");
  assert.equal(formatTokenCount(1460), "1.5k");
});

test("applyExactEdit handles success, missing text, and ambiguous matches", () => {
  const src = "const a = 1;\nconst b = 2;\n";
  const ok = applyExactEdit(src, "const b = 2;", "const b = 42;");
  assert.equal(ok.ok, true);
  assert.equal(ok.content, "const a = 1;\nconst b = 42;\n");

  const miss = applyExactEdit(src, "const z = 9;", "x");
  assert.equal(miss.ok, false);
  assert.match(miss.error, /not found/i);

  const dup = applyExactEdit("x\nx\n", "x", "y");
  assert.equal(dup.ok, false);
  assert.match(dup.error, /multiple/i);
});

test("parseAgentToolCalls extracts JSON tool calls and strips tags from prose", () => {
  const raw = [
    "Let me inspect the router first.",
    '<tool_call>{"tool":"read_file","args":{"path":"src/router.js"}}</tool_call>',
    '<tool_call>```json\n{"tool":"run_tests","args":{}}\n```</tool_call>',
    "Then I will check tests.",
  ].join("\n");
  const { prose, calls } = parseAgentToolCalls(raw);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].tool, "read_file");
  assert.equal(calls[0].args.path, "src/router.js");
  assert.equal(calls[1].tool, "run_tests");
  assert.equal(prose.includes("<tool_call>"), false);
  assert.equal(formatToolCallLabel(calls[0]), "Read(src/router.js)");
  assert.equal(isMutatingTool("edit_file"), true);
  assert.equal(isMutatingTool("read_file"), false);
});

test("buildAgentSystemPrompt enforces read-only plan mode and includes repo context", () => {
  const planPrompt = buildAgentSystemPrompt({ mode: "plan", repoName: "my-repo", fileCount: 120, activeFile: "src/app.js" });
  assert.match(planPrompt, /READ-ONLY PLAN MODE/);
  assert.match(planPrompt, /120 files/);
  assert.match(planPrompt, /src\/app\.js/);

  const autoPrompt = buildAgentSystemPrompt({ mode: "auto", repoName: "my-repo", fileCount: 12 });
  assert.match(autoPrompt, /AUTO-ACCEPT mode/);
});

test("renderMarkdownLite escapes raw HTML while rendering code blocks", () => {
  const md = "Hello <script>alert(1)</script> **bold** `code`\n```js\nconst x = <b>1</b>;\n```";
  const html = renderMarkdownLite(md);
  assert.equal(html.includes("<script>"), false);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<code class="cc-inline-code">code<\/code>/);
  assert.match(html, /cc-md-pre/);
});
