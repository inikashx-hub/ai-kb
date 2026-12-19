/**
 * Pure, runtime-agnostic Claude Code–style agent engine for /code/.
 * Zero DOM or Node globals — fully unit-testable with `node --test`.
 */

import { escapeHtml, normalizePath } from "./workspace-core.mjs";

export const PERMISSION_MODES = [
  { id: "plan", label: "Plan mode", shortLabel: "Plan", desc: "Read-only analysis & plan proposals (edits blocked)" },
  { id: "ask", label: "Ask before edits", shortLabel: "Ask", desc: "Shows inline diff card with Accept / Reject before modifying files" },
  { id: "auto", label: "Auto-accept edits", shortLabel: "Auto", desc: "Applies agent edits automatically with full checkpoint undo" },
];

export function cyclePermissionMode(currentId = "ask") {
  const idx = PERMISSION_MODES.findIndex((m) => m.id === currentId);
  const next = PERMISSION_MODES[(idx + 1) % PERMISSION_MODES.length];
  return next.id;
}

export function getPermissionModeMeta(id = "ask") {
  return PERMISSION_MODES.find((m) => m.id === id) || PERMISSION_MODES[1];
}

export const SLASH_COMMANDS = [
  { cmd: "/import", args: "<owner/repo> [branch] [path]", desc: "Import full GitHub repository (up to 5,000 text files)" },
  { cmd: "/files", args: "[glob]", desc: "List workspace files matching optional pattern" },
  { cmd: "/read", args: "<path>", desc: "Read file contents inline into transcript" },
  { cmd: "/grep", args: "<pattern>", desc: "Search text across all workspace files" },
  { cmd: "/diff", args: "", desc: "Show current unified diff summary and open Diff pane" },
  { cmd: "/test", args: "", desc: "Run *.test.js suite inside sandbox" },
  { cmd: "/run", args: "[file]", desc: "Run active JS file or preview HTML app" },
  { cmd: "/check", args: "", desc: "Run static syntax & JSON diagnostics across repo" },
  { cmd: "/commit", args: "<message>", desc: "Save a named checkpoint snapshot" },
  { cmd: "/undo", args: "", desc: "Restore workspace to the previous checkpoint" },
  { cmd: "/plan", args: "[task]", desc: "Switch to read-only Plan mode (optional task prompt)" },
  { cmd: "/mode", args: "<plan|ask|auto>", desc: "Set edit permission mode (or press Shift+Tab)" },
  { cmd: "/compact", args: "", desc: "Summarize older turns to free context window" },
  { cmd: "/clear", args: "", desc: "Clear conversation transcript" },
  { cmd: "/help", args: "", desc: "Show all slash commands and keyboard shortcuts" },
];

export function matchSlashCommands(input = "") {
  const trimmed = String(input || "");
  if (!trimmed.startsWith("/") || trimmed.includes(" ")) return [];
  const q = trimmed.toLowerCase();
  return SLASH_COMMANDS.filter((item) => item.cmd.startsWith(q));
}

export function matchAtFileMentions(input = "", cursorPos = -1, filePaths = []) {
  const text = String(input || "");
  const pos = cursorPos >= 0 ? Math.min(text.length, cursorPos) : text.length;
  const before = text.slice(0, pos);
  const m = /(?:^|\s)@([A-Za-z0-9._/-]*)$/.exec(before);
  if (!m) return { active: false, query: "", start: -1, end: pos, items: [] };
  const query = m[1].toLowerCase();
  const start = pos - m[1].length - 1;
  const items = filePaths
    .filter((p) => !query || p.toLowerCase().includes(query))
    .slice(0, 14);
  return { active: true, query, start, end: pos, items };
}

export function extractMentionedPaths(text = "", filePaths = []) {
  const valid = new Set(filePaths);
  const found = [];
  const rx = /(?:^|\s)@([A-Za-z0-9._/-]+)/g;
  let m;
  while ((m = rx.exec(String(text || ""))) !== null) {
    const cand = normalizePath(m[1]);
    if (cand && valid.has(cand) && !found.includes(cand)) {
      found.push(cand);
    }
  }
  return found;
}

export function estimateTokens(text = "") {
  const len = String(text || "").length;
  return len ? Math.max(1, Math.ceil(len / 4)) : 0;
}

export function formatTokenCount(tokens = 0) {
  const n = Math.max(0, Number(tokens) || 0);
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function isMutatingTool(name = "") {
  return name === "edit_file" || name === "write_file" || name === "delete_file";
}

export function applyExactEdit(source = "", oldText = "", newText = "") {
  const src = String(source ?? "");
  const target = String(oldText ?? "");
  if (!target) {
    return { ok: false, error: "old_text cannot be empty." };
  }
  const first = src.indexOf(target);
  if (first === -1) {
    return { ok: false, error: "old_text was not found in the file. Read the file first and match exact text." };
  }
  const second = src.indexOf(target, first + target.length);
  if (second !== -1) {
    return { ok: false, error: "old_text matched multiple locations. Include more surrounding context so it is unique." };
  }
  const next = src.slice(0, first) + String(newText ?? "") + src.slice(first + target.length);
  return { ok: true, content: next };
}

export function parseAgentToolCalls(rawText = "") {
  const text = String(rawText || "");
  const calls = [];
  const prose = text
    .replace(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi, (_full, body) => {
      try {
        const cleaned = String(body || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
        const parsed = JSON.parse(cleaned);
        if (parsed && typeof parsed === "object" && typeof parsed.tool === "string") {
          calls.push({
            id: `tc-${Date.now()}-${calls.length + 1}`,
            tool: parsed.tool.trim(),
            args: parsed.args && typeof parsed.args === "object" ? parsed.args : {},
          });
        }
      } catch {}
      return "";
    })
    .trim();
  return { prose, calls };
}

export function formatToolCallLabel(call = {}) {
  const tool = String(call.tool || "tool");
  const a = call.args || {};
  if (tool === "read_file") return `Read(${a.path || ""})`;
  if (tool === "list_files") return `List(${a.glob || "*"})`;
  if (tool === "search_files") return `Search("${String(a.query || "").slice(0, 40)}")`;
  if (tool === "edit_file") return `Edit(${a.path || ""})`;
  if (tool === "write_file") return `Write(${a.path || ""})`;
  if (tool === "delete_file") return `Delete(${a.path || ""})`;
  if (tool === "run_tests") return "Run(tests)";
  if (tool === "run_diagnostics") return "Check(diagnostics)";
  if (tool === "run_command") return `Bash(${String(a.command || "").slice(0, 48)})`;
  return `${tool}()`;
}

export function buildAgentSystemPrompt({ mode = "ask", repoName = "workspace", fileCount = 0, activeFile = "", diffSummary = "" } = {}) {
  const modeRule =
    mode === "plan"
      ? "You are in READ-ONLY PLAN MODE. Do NOT emit edit_file, write_file, or delete_file calls. Inspect the codebase and present a concise, step-by-step plan."
      : mode === "auto"
        ? "You are in AUTO-ACCEPT mode. Keep edits minimal, exact, and verify with run_diagnostics or run_tests after modifying code."
        : "You are in ASK-BEFORE-EDITS mode. Emit minimal exact edit_file/write_file tool calls; the user will review the inline diff before applying.";

  return [
    `You are AI KB Code, a crisp, pragmatic terminal-style coding agent operating on "${repoName}" (${fileCount} files).`,
    modeRule,
    activeFile ? `Active editor file: ${activeFile}` : "",
    diffSummary ? `Working diff: ${diffSummary}` : "",
    "",
    "When you need to inspect or modify the repository, emit one or more JSON tool calls wrapped in <tool_call> tags:",
    '<tool_call>{"tool":"list_files","args":{"glob":"src/*"}}</tool_call>',
    '<tool_call>{"tool":"read_file","args":{"path":"src/index.js"}}</tool_call>',
    '<tool_call>{"tool":"search_files","args":{"query":"routeRequest"}}</tool_call>',
    '<tool_call>{"tool":"edit_file","args":{"path":"src/index.js","old_text":"exact old","new_text":"exact new"}}</tool_call>',
    '<tool_call>{"tool":"write_file","args":{"path":"tests/new.test.js","content":"..."}}</tool_call>',
    '<tool_call>{"tool":"delete_file","args":{"path":"old.js"}}</tool_call>',
    '<tool_call>{"tool":"run_diagnostics","args":{}}</tool_call>',
    '<tool_call>{"tool":"run_tests","args":{}}</tool_call>',
    "",
    "Keep answers concise, direct, and grounded in files you actually read.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function renderMarkdownLite(raw = "") {
  const text = String(raw ?? "");
  if (!text) return "";

  const codeBlocks = [];
  const placeholdered = text.replace(/```([^\n`]*)\n([\s\S]*?)```/g, (_m, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push({ lang: String(lang || "").trim(), code: String(code || "").replace(/\n$/, "") });
    return `\u0000BLOCK_${idx}\u0000`;
  });

  const inline = (line) =>
    escapeHtml(line)
      .replace(/`([^`]+)`/g, '<code class="cc-inline-code">$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");

  const lines = placeholdered.split("\n");
  const out = [];
  for (const line of lines) {
    const blkMatch = /^\u0000BLOCK_(\d+)\u0000$/.exec(line.trim());
    if (blkMatch) {
      const b = codeBlocks[Number(blkMatch[1])];
      out.push(
        `<pre class="cc-md-pre"><div class="cc-md-pre-lang">${escapeHtml(b.lang || "text")}</div><code>${escapeHtml(b.code)}</code></pre>`
      );
      continue;
    }
    if (/^###\s+/.test(line)) {
      out.push(`<h4 class="cc-md-h">${inline(line.replace(/^###\s+/, ""))}</h4>`);
    } else if (/^##\s+/.test(line)) {
      out.push(`<h3 class="cc-md-h">${inline(line.replace(/^##\s+/, ""))}</h3>`);
    } else if (/^#\s+/.test(line)) {
      out.push(`<h3 class="cc-md-h">${inline(line.replace(/^#\s+/, ""))}</h3>`);
    } else if (/^\s*[-*]\s+/.test(line)) {
      out.push(`<div class="cc-md-li">• ${inline(line.replace(/^\s*[-*]\s+/, ""))}</div>`);
    } else if (line.trim() === "") {
      out.push(`<div class="cc-md-gap"></div>`);
    } else {
      out.push(`<p class="cc-md-p">${inline(line)}</p>`);
    }
  }

  return out.join("").replace(/\u0000BLOCK_(\d+)\u0000/g, (_m, i) => {
    const b = codeBlocks[Number(i)];
    return `<pre class="cc-md-pre"><code>${escapeHtml(b?.code || "")}</code></pre>`;
  });
}
