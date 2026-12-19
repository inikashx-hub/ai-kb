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
  { cmd: "/fix", args: "<task>", desc: "3-phase localize -> repair -> validate mode" },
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
  return name === "edit_file" || name === "edit_symbol" || name === "write_file" || name === "delete_file";
}

function normalizeLineForMatch(line = "") {
  return String(line).replace(/\r$/, "").trim().replace(/\s+/g, " ");
}

function findUniqueNormalizedSpan(sourceLines, targetLines) {
  if (!targetLines.length || targetLines.every((l) => l === "")) return { index: -1, count: 0 };
  const normSrc = sourceLines.map(normalizeLineForMatch);
  let count = 0;
  let foundIdx = -1;
  for (let i = 0; i <= normSrc.length - targetLines.length; i++) {
    let match = true;
    for (let j = 0; j < targetLines.length; j++) {
      if (normSrc[i + j] !== targetLines[j]) {
        match = false;
        break;
      }
    }
    if (match) {
      count++;
      foundIdx = i;
      if (count > 1) return { index: -1, count };
    }
  }
  return { index: foundIdx, count };
}

export function applyExactEdit(source = "", oldText = "", newText = "") {
  const src = String(source ?? "");
  const target = String(oldText ?? "");
  const replacement = String(newText ?? "");
  if (!target) {
    return { ok: false, error: "old_text cannot be empty." };
  }
  const first = src.indexOf(target);
  if (first !== -1) {
    const second = src.indexOf(target, first + target.length);
    if (second !== -1) {
      return { ok: false, error: "old_text matched multiple locations. Include more surrounding context so it is unique." };
    }
    const next = src.slice(0, first) + replacement + src.slice(first + target.length);
    return { ok: true, content: next, matchKind: "exact" };
  }

  // Fallback (Diff-XYZ / resilient search-replace): unique whitespace-normalized line span
  const eol = src.includes("\r\n") ? "\r\n" : "\n";
  const srcLines = src.replace(/\r\n/g, "\n").split("\n");
  const targetLines = target.replace(/\r\n/g, "\n").split("\n").map(normalizeLineForMatch);
  const { index, count } = findUniqueNormalizedSpan(srcLines, targetLines);
  if (count === 1 && index >= 0) {
    const repLines = replacement.replace(/\r\n/g, "\n").split("\n");
    const nextLines = [...srcLines.slice(0, index), ...repLines, ...srcLines.slice(index + targetLines.length)];
    return { ok: true, content: nextLines.join(eol), matchKind: "whitespace-normalized" };
  }
  if (count > 1) {
    return {
      ok: false,
      error: "old_text matched multiple locations (after whitespace normalization). Include more surrounding context so it is unique.",
    };
  }
  return { ok: false, error: "old_text was not found in the file. Read the file first and match exact text." };
}

function escapeRegExp(str = "") {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function scanMatchingBrace(source, openBraceIdx) {
  let depth = 0;
  let quote = "";
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = openBraceIdx; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1] || "";
    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === "/" && next === "/") {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function findSymbolBlockRange(source = "", symbolName = "") {
  const src = String(source ?? "");
  const name = String(symbolName || "").trim();
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) {
    return { ok: false, error: `Invalid symbol name "${name}".` };
  }
  const esc = escapeRegExp(name);
  const patterns = [
    new RegExp(`^[ \\t]*(?:export\\s+(?:default\\s+)?)?(?:async\\s+)?function\\s+${esc}\\s*\\(`, "gm"),
    new RegExp(`^[ \\t]*(?:export\\s+(?:default\\s+)?)?class\\s+${esc}\\b`, "gm"),
    new RegExp(`^[ \\t]*(?:export\\s+)?(?:const|let|var)\\s+${esc}\\s*=\\s*(?:async\\s+)?(?:function\\b|\\([^)]*\\)\\s*=>|[A-Za-z_$][A-Za-z0-9_$]*\\s*=>)`, "gm"),
  ];

  const hits = [];
  for (const rx of patterns) {
    let m;
    while ((m = rx.exec(src)) !== null) {
      hits.push(m.index);
    }
  }
  if (!hits.length) {
    return { ok: false, error: `Symbol "${name}" was not found as a top-level function, class, or arrow handler.` };
  }
  const uniqueHits = [...new Set(hits)].sort((a, b) => a - b);
  if (uniqueHits.length > 1) {
    return { ok: false, error: `Symbol "${name}" matched ${uniqueHits.length} declarations. Use edit_file with surrounding context instead.` };
  }

  const startOffset = uniqueHits[0];
  const openBraceIdx = src.indexOf("{", startOffset);
  if (openBraceIdx === -1) {
    return { ok: false, error: `Could not locate opening "{" for symbol "${name}".` };
  }
  const closeBraceIdx = scanMatchingBrace(src, openBraceIdx);
  if (closeBraceIdx === -1) {
    return { ok: false, error: `Unclosed block for symbol "${name}".` };
  }
  // Include trailing semicolon if present right after closing brace
  const endOffset = src[closeBraceIdx + 1] === ";" ? closeBraceIdx + 2 : closeBraceIdx + 1;
  const startLine = src.slice(0, startOffset).split(/\r?\n/).length;
  const endLine = src.slice(0, endOffset).split(/\r?\n/).length;
  return {
    ok: true,
    startOffset,
    endOffset,
    startLine,
    endLine,
    originalText: src.slice(startOffset, endOffset),
  };
}

export function applySymbolEdit(source = "", symbolName = "", newCode = "") {
  const src = String(source ?? "");
  const replacement = String(newCode ?? "").replace(/\s+$/, "");
  if (!replacement.trim()) {
    return { ok: false, error: "content cannot be empty for edit_symbol." };
  }
  const range = findSymbolBlockRange(src, symbolName);
  if (!range.ok) return range;
  const next = src.slice(0, range.startOffset) + replacement + src.slice(range.endOffset);
  return {
    ok: true,
    content: next,
    startLine: range.startLine,
    endLine: range.endLine,
    matchKind: "symbol-block",
  };
}

export function recommendEditFormat(fileLineCount = 0, estimatedChangedLines = 0) {
  const lines = Math.max(0, Number(fileLineCount) || 0);
  const changed = Math.max(0, Number(estimatedChangedLines) || 0);
  if (lines > 0 && (lines < 120 || changed / lines > 0.4)) return "write_file";
  return "edit_symbol_or_edit_file";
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

export const DEFAULT_OBSERVATION_KEEP_RECENT = 4;

export function isToolResultMessage(msg) {
  if (!msg || typeof msg !== "object") return false;
  if (msg.kind === "tool_result") return true;
  return msg.role === "user" && /^Tool results:\n/i.test(String(msg.content || ""));
}

function extractObservationLabels(content = "", labels = []) {
  if (Array.isArray(labels) && labels.length) {
    return labels.map((l) => String(l || "").trim()).filter(Boolean).slice(0, 6);
  }
  const found = [];
  const rx = /^(?:read_file|list_files|search_files|run_tests|run_diagnostics|run_command|edit_file|write_file|delete_file)\b[^\n]{0,60}/gm;
  let m;
  while ((m = rx.exec(String(content || ""))) !== null) {
    const label = m[0].replace(/:\s*$/, "").trim();
    if (label && !found.includes(label)) found.push(label);
    if (found.length >= 6) break;
  }
  return found;
}

export function maskObservationText(content = "", opts = {}) {
  const raw = String(content ?? "");
  const minChars = Math.max(80, Number(opts.minChars) || 240);
  if (raw.length < minChars) return { text: raw, masked: false, savedChars: 0 };
  if (/^\[Observation masked:/i.test(raw.trim())) return { text: raw, masked: false, savedChars: 0 };

  const labels = extractObservationLabels(raw, opts.labels);
  const labelSummary = labels.length ? labels.join(", ") : "tool output";
  const lineCount = raw.split(/\r?\n/).length;
  const placeholder = `[Observation masked: ${labelSummary} — ${lineCount} lines / ${raw.length} chars omitted; re-read or re-run if needed.]`;
  if (placeholder.length >= raw.length) {
    return { text: raw, masked: false, savedChars: 0 };
  }
  return {
    text: placeholder,
    masked: true,
    savedChars: raw.length - placeholder.length,
  };
}

export function applyObservationMasking(messages = [], opts = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const keepRecent = Math.max(0, Number.isFinite(Number(opts.keepRecentObservations)) ? Number(opts.keepRecentObservations) : DEFAULT_OBSERVATION_KEEP_RECENT);
  const minChars = Math.max(80, Number(opts.minChars) || 240);
  const maxMessages = Math.max(6, Number(opts.maxMessages) || 40);

  // Identify indices of all tool-observation messages so we keep the latest N verbatim
  const obsIndices = [];
  for (let i = 0; i < list.length; i++) {
    if (isToolResultMessage(list[i])) obsIndices.push(i);
  }
  const protectedObs = new Set(keepRecent > 0 ? obsIndices.slice(-keepRecent) : []);

  let maskedCount = 0;
  let savedChars = 0;
  const mapped = list.map((msg, idx) => {
    if (!msg || !msg.content) return msg;
    const content = String(msg.content);
    if (msg.compacted) {
      return { role: msg.role === "assistant" ? "assistant" : "user", content, compacted: true };
    }
    if (isToolResultMessage(msg) && !protectedObs.has(idx)) {
      const res = maskObservationText(content, { minChars, labels: msg.labels });
      if (res.masked) {
        maskedCount++;
        savedChars += res.savedChars;
        return { role: msg.role === "assistant" ? "assistant" : "user", content: res.text, masked: true };
      }
    }
    return { role: msg.role === "assistant" ? "assistant" : "user", content };
  });

  // Safety cap: if conversation exceeds maxMessages, preserve compacted spans, rules, and initial user task + latest tail
  let finalMessages = mapped;
  if (mapped.length > maxMessages) {
    const firstUserIdx = mapped.findIndex((m) => m && m.role === "user" && !m.compacted);
    const keepHead = firstUserIdx >= 0 ? [mapped[firstUserIdx]] : [];
    const tailBudget = Math.max(1, maxMessages - keepHead.length);
    const tail = mapped.slice(-tailBudget);
    finalMessages = keepHead.length && firstUserIdx < mapped.length - tailBudget ? [...keepHead, ...tail] : tail;
  }

  return { messages: finalMessages, maskedCount, savedChars };
}

const RULE_SIGNAL_RE = /\b(?:never|always|must(?:\s+not)?|do\s+not|don't|cannot|read[- ]only|only\s+(?:edit|modify|touch|change)|forbidden|constraint|strictly|without\s+modifying|do\s+not\s+touch|keep\s+.*\buntouched)\b/i;
const STATE_SIGNAL_RE = /\b(?:auto-applied|user accepted|user rejected|syntax blocked|run_tests\s*->|checkpoint|working tree|modified)\b/i;

function resolveMessageSource(msg) {
  if (!msg || typeof msg !== "object") return "user";
  if (msg.source === "tool" || msg.kind === "tool_result") return "tool";
  if (msg.source === "assistant" || msg.role === "assistant") return "assistant";
  if (msg.source === "system" || msg.compacted || msg.kind === "compacted_span") return "system";
  return msg.role === "user" && /^Tool results:\n/i.test(String(msg.content || "")) ? "tool" : "user";
}

export function classifyMessageBucket(msg) {
  if (!msg || typeof msg !== "object") return "log";
  if (msg.compacted || msg.kind === "compacted_span") return "state";
  const source = resolveMessageSource(msg);
  const content = String(msg.content || "");

  // Security rule (Compaction Laundering): ONLY user-authored turns can be promoted to "rule"
  if (source === "user" && (msg.bucket === "rule" || RULE_SIGNAL_RE.test(content))) {
    return "rule";
  }
  if (msg.bucket === "state" || STATE_SIGNAL_RE.test(content)) {
    return "state";
  }
  return "log";
}

function extractCompactFacts(msg) {
  const source = resolveMessageSource(msg);
  const content = String(msg.content || "");
  if (source === "tool") {
    const labels = extractObservationLabels(content, msg.labels);
    const lines = [];
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (
        /^(?:edit_file|write_file|delete_file)\([^)]+\)\s+(?:auto-applied|blocked)/i.test(line) ||
        /^User\s+(?:accepted|rejected)\s+/i.test(line) ||
        /^run_tests\s*->/i.test(line) ||
        /^Edit rejected by pre-commit syntax check/i.test(line)
      ) {
        lines.push(`[tool] ${line.slice(0, 140)}`);
      }
    }
    if (lines.length) return lines.slice(0, 6);
    return labels.length ? [`[tool] Ran ${labels.join(", ")}`] : [];
  }
  if (source === "assistant") {
    const { prose, calls } = parseAgentToolCalls(content);
    if (calls.length) {
      return [`[assistant] Called ${calls.map(formatToolCallLabel).join(", ")}`];
    }
    const firstLine = prose.split(/\r?\n/).find((l) => l.trim()) || "";
    return firstLine ? [`[assistant] ${firstLine.trim().slice(0, 120)}`] : [];
  }
  const firstLine = content.split(/\r?\n/).find((l) => l.trim()) || "";
  return firstLine ? [`[user] ${firstLine.trim().slice(0, 120)}`] : [];
}

export function compactMessagesTypeAware(messages = [], opts = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const keepRecent = Math.max(1, Number.isFinite(Number(opts.keepRecent)) ? Number(opts.keepRecent) : 4);
  const stateSnapshot = opts.stateSnapshot && typeof opts.stateSnapshot === "object" ? opts.stateSnapshot : null;

  if (list.length <= keepRecent) {
    return {
      messages: list.slice(),
      rulesPreserved: 0,
      stateFactsKept: 0,
      compactedCount: 0,
      priorSpansPreserved: list.filter((m) => m?.compacted).length,
      alreadyCompact: true,
    };
  }

  const splitIdx = Math.max(0, list.length - keepRecent);
  const older = list.slice(0, splitIdx);
  const recent = list.slice(splitIdx);

  const preservedRules = [];
  const priorSpans = [];
  const stateFacts = [];
  const logSummaries = [];
  let compactedCount = 0;

  for (const msg of older) {
    if (!msg || !msg.content) continue;
    // CliffCompaction invariant: never re-compact a prior compacted span
    if (msg.compacted || msg.kind === "compacted_span") {
      priorSpans.push(msg);
      continue;
    }
    const bucket = classifyMessageBucket(msg);
    if (bucket === "rule") {
      preservedRules.push({
        ...msg,
        role: "user",
        source: "user",
        bucket: "rule",
      });
      continue;
    }
    compactedCount++;
    const facts = extractCompactFacts(msg);
    if (bucket === "state") {
      for (const f of facts) {
        if (!stateFacts.includes(f)) stateFacts.push(f);
      }
    } else {
      for (const f of facts) {
        if (!logSummaries.includes(f)) logSummaries.push(f);
      }
    }
  }

  if (compactedCount === 0) {
    return {
      messages: list.slice(),
      rulesPreserved: preservedRules.length,
      stateFactsKept: 0,
      compactedCount: 0,
      priorSpansPreserved: priorSpans.length,
      alreadyCompact: true,
    };
  }

  const snapshotLines = [];
  if (stateSnapshot) {
    if (stateSnapshot.permissionMode) snapshotLines.push(`[system] Permission mode: ${stateSnapshot.permissionMode}`);
    if (Array.isArray(stateSnapshot.modifiedFiles) && stateSnapshot.modifiedFiles.length) {
      snapshotLines.push(`[system] Modified files: ${stateSnapshot.modifiedFiles.slice(0, 12).join(", ")}`);
    }
    if (Number.isFinite(Number(stateSnapshot.diagErrors))) {
      snapshotLines.push(`[system] Diagnostics errors: ${Number(stateSnapshot.diagErrors)}`);
    }
  }

  const sections = [
    `[Compacted span — ${compactedCount} older turn${compactedCount === 1 ? "" : "s"} folded; provenance preserved, no rules dropped]`,
  ];
  if (snapshotLines.length) {
    sections.push("State snapshot:\n" + snapshotLines.join("\n"));
  }
  if (stateFacts.length) {
    sections.push("Recorded actions & checks:\n" + stateFacts.slice(-16).join("\n"));
  }
  if (logSummaries.length) {
    sections.push("Earlier activity:\n" + logSummaries.slice(-10).join("\n"));
  }

  const newSpan = {
    role: "user",
    source: "system",
    kind: "compacted_span",
    bucket: "state",
    compacted: true,
    content: sections.join("\n"),
  };

  return {
    messages: [...priorSpans, ...preservedRules, newSpan, ...recent],
    rulesPreserved: preservedRules.length,
    stateFactsKept: stateFacts.length + snapshotLines.length,
    compactedCount,
    priorSpansPreserved: priorSpans.length,
    alreadyCompact: false,
  };
}

export const DEFAULT_READ_WINDOW_LINES = 120;

export function formatFileWindow(content = "", opts = {}) {
  const normalized = String(content ?? "").replace(/\r\n/g, "\n");
  const allLines = normalized === "" ? [""] : normalized.split("\n");
  const totalLines = allLines.length;
  const windowSize = Math.max(10, Math.min(400, Number(opts.windowSize) || DEFAULT_READ_WINDOW_LINES));
  const maxChars = Math.max(500, Math.min(32000, Number(opts.maxChars) || 12000));
  const reqStart = Number(opts.startLine);
  const startLine = Number.isFinite(reqStart) && reqStart >= 1 ? Math.min(totalLines, Math.floor(reqStart)) : 1;
  const reqEnd = Number(opts.endLine);
  const rawEnd =
    Number.isFinite(reqEnd) && reqEnd >= startLine
      ? Math.min(totalLines, Math.floor(reqEnd))
      : Math.min(totalLines, startLine + windowSize - 1);

  const width = Math.max(3, String(rawEnd).length);
  const bodyLines = [];
  let chars = 0;
  let endLine = startLine - 1;
  let charCapped = false;

  for (let ln = startLine; ln <= rawEnd; ln++) {
    const entry = `${String(ln).padStart(width, " ")}| ${allLines[ln - 1]}`;
    if (bodyLines.length > 0 && chars + entry.length + 1 > maxChars) {
      charCapped = true;
      break;
    }
    bodyLines.push(entry);
    chars += entry.length + 1;
    endLine = ln;
  }

  const truncatedAbove = startLine > 1;
  const truncatedBelow = endLine < totalLines;
  const header = `[Lines ${startLine}-${endLine} of ${totalLines}${charCapped ? " (truncated by size cap)" : ""}]`;
  const hints = [];
  if (truncatedAbove) hints.push(`Earlier lines exist (1-${startLine - 1}).`);
  if (truncatedBelow) hints.push(`Use read_file with start_line=${endLine + 1} to continue.`);
  const formatted = [header, ...bodyLines, ...(hints.length ? [`[${hints.join(" ")}]`] : [])].join("\n");

  return {
    startLine,
    endLine,
    totalLines,
    truncatedAbove,
    truncatedBelow,
    charCapped,
    summary: `lines ${startLine}-${endLine}/${totalLines}`,
    formatted,
  };
}

export function summarizeSearchHits(hits = [], opts = {}) {
  const list = Array.isArray(hits) ? hits : [];
  if (!list.length) {
    return {
      totalMatches: 0,
      fileCount: 0,
      summary: "0 matches",
      uiOutput: "No matches.",
      agentOutput: formatEmptyToolOutput("search_files", "No matches found."),
    };
  }

  const includeSnippets = Boolean(opts.includeSnippets);
  const maxFiles = Math.max(1, Math.min(100, Number(opts.maxFiles) || 40));
  const maxSnippets = Math.max(1, Math.min(60, Number(opts.maxSnippets) || 25));

  const byFile = new Map();
  for (const h of list) {
    if (!h || !h.path) continue;
    if (!byFile.has(h.path)) byFile.set(h.path, []);
    byFile.get(h.path).push(h);
  }

  const fileEntries = Array.from(byFile.entries());
  const fileCount = fileEntries.length;
  const totalMatches = list.length;

  const groupedLines = fileEntries.slice(0, maxFiles).map(([filePath, fileHits]) => {
    const lineNums = [...new Set(fileHits.map((x) => x.line))].slice(0, 8);
    const suffix = fileHits.length > lineNums.length ? ", ..." : "";
    return `${filePath} (${fileHits.length} match${fileHits.length === 1 ? "" : "es"}: line${lineNums.length === 1 ? "" : "s"} ${lineNums.join(", ")}${suffix})`;
  });
  if (fileCount > maxFiles) {
    groupedLines.push(`... (+${fileCount - maxFiles} more files)`);
  }

  if (!includeSnippets) {
    const text = groupedLines.join("\n");
    return {
      totalMatches,
      fileCount,
      summary: `${totalMatches} hits in ${fileCount} file${fileCount === 1 ? "" : "s"}`,
      uiOutput: text,
      agentOutput: `${text}\n[Use read_file with start_line or search_files with include_snippets=true to view lines.]`,
    };
  }

  const snippetLines = list.slice(0, maxSnippets).map((h) => `${h.path}:${h.line}: ${h.text}`);
  if (totalMatches > maxSnippets) {
    snippetLines.push(`... (+${totalMatches - maxSnippets} more matches)`);
  }
  const text = snippetLines.join("\n");
  return {
    totalMatches,
    fileCount,
    summary: `${totalMatches} hits in ${fileCount} file${fileCount === 1 ? "" : "s"}`,
    uiOutput: text,
    agentOutput: text,
  };
}

export function formatEmptyToolOutput(label = "command", detail = "") {
  const cleanLabel = String(label || "command").trim();
  const cleanDetail = String(detail || "").trim();
  return cleanDetail
    ? `OK: ${cleanLabel} succeeded with no output. ${cleanDetail}`
    : `OK: ${cleanLabel} succeeded with no output.`;
}

export function validateProposedEditSyntax(filePath, afterContent, runDiagnosticsFn, beforeContent = null) {
  if (typeof runDiagnosticsFn !== "function") {
    return { ok: true, blocked: false, errors: [], beforeErrorCount: 0, feedback: "" };
  }
  const afterIssues = runDiagnosticsFn({ [filePath]: String(afterContent ?? "") }) || [];
  const afterErrors = afterIssues.filter((i) => i && i.severity === "error");
  if (!afterErrors.length) {
    return { ok: true, blocked: false, errors: [], beforeErrorCount: 0, feedback: "" };
  }

  let beforeErrorCount = 0;
  if (beforeContent !== null && beforeContent !== undefined) {
    const beforeIssues = runDiagnosticsFn({ [filePath]: String(beforeContent) }) || [];
    beforeErrorCount = beforeIssues.filter((i) => i && i.severity === "error").length;
  }

  const formatted = afterErrors
    .slice(0, 8)
    .map((e) => `Line ${e.line || 1}: ${e.message}`)
    .join("\n");

  // Allow incremental fixes on already-broken files when total error count strictly drops
  if (beforeContent !== null && beforeErrorCount > 0 && afterErrors.length < beforeErrorCount) {
    return {
      ok: true,
      blocked: false,
      errors: afterErrors,
      beforeErrorCount,
      feedback: `Note: error count improved (${beforeErrorCount} -> ${afterErrors.length}) in ${filePath}, remaining:\n${formatted}`,
    };
  }

  return {
    ok: false,
    blocked: true,
    errors: afterErrors,
    beforeErrorCount,
    feedback: `Edit rejected by pre-commit syntax check in ${filePath} (file was NOT modified):\n${formatted}\nFix the syntax error and retry.`,
  };
}

export const SUPPORTED_BROWSER_COMMANDS = ["test", "check", "diff", "status", "ls", "cat", "grep", "run"];

export function parseBrowserRunCommand(rawCommand = "") {
  const raw = String(rawCommand || "").trim();
  if (!raw) {
    return { action: "unsupported", message: "Empty command. Supported: " + SUPPORTED_BROWSER_COMMANDS.join(", ") };
  }
  const parts = raw.split(/\s+/);
  const first = parts[0].toLowerCase();
  const second = (parts[1] || "").toLowerCase();
  const restAfterFirst = raw.slice(parts[0].length).trim();

  if (
    first === "test" ||
    first === "vitest" ||
    first === "jest" ||
    (first === "npm" && second === "test") ||
    (first === "node" && (second === "--test" || second === "test"))
  ) {
    return { action: "test" };
  }
  if (
    first === "check" ||
    first === "lint" ||
    first === "tsc" ||
    first === "diagnostics" ||
    (first === "npm" && second === "run" && /lint|check|build/.test(parts[2] || ""))
  ) {
    return { action: "diagnostics" };
  }
  if (first === "diff" || first === "status" || (first === "git" && (second === "diff" || second === "status"))) {
    return { action: "diff" };
  }
  if (first === "ls" || first === "find" || first === "files") {
    return { action: "list", glob: parts[1] || "*" };
  }
  if (first === "cat") {
    return parts[1]
      ? { action: "read", path: parts[1] }
      : { action: "unsupported", message: "Usage: cat <path>" };
  }
  if (first === "grep" || first === "rg") {
    return restAfterFirst
      ? { action: "search", query: restAfterFirst.replace(/^['"]|['"]$/g, "") }
      : { action: "unsupported", message: "Usage: grep <pattern>" };
  }
  if (first === "run" || (first === "node" && parts[1] && !parts[1].startsWith("-"))) {
    return { action: "run", target: parts[1] || "" };
  }
  return {
    action: "unsupported",
    message: `Command "${first}" is not available in browser sandbox mode. Supported: ${SUPPORTED_BROWSER_COMMANDS.join(", ")}.`,
  };
}

const LOCALIZE_STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "over", "under",
  "in", "on", "at", "to", "of", "is", "it", "be", "by", "as", "or", "an", "if",
  "so", "up", "no", "my", "we", "us", "me", "do", "go", "get", "set",
  "fix", "bug", "issue", "error", "code", "file", "files", "make", "update",
  "change", "add", "remove", "delete", "please", "help", "need", "want", "how",
  "why", "what", "when", "where", "does", "not", "are", "was", "were", "have",
  "has", "had", "can", "could", "should", "would", "will", "just", "also", "only",
  "all", "any", "new", "old", "use", "using", "used", "run", "test", "tests",
]);

function tokenizeCodeQuery(text = "") {
  const expanded = String(text || "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[^A-Za-z0-9_]+/g, " ")
    .toLowerCase();
  const rawTokens = expanded.split(/\s+/).filter(Boolean);
  const out = [];
  const seen = new Set();
  const push = (t) => {
    if (t.length < 2 || LOCALIZE_STOP_WORDS.has(t) || seen.has(t)) return;
    seen.add(t);
    out.push(t);
  };
  for (const tok of rawTokens) {
    push(tok);
    if (tok.includes("_")) {
      for (const part of tok.split("_")) push(part);
    }
  }
  return out;
}

function extractDeclaredSymbols(source = "", path = "") {
  const text = String(source || "");
  if (!text) return [];
  const ext = String(path || "").toLowerCase().split(".").pop() || "";
  const patterns =
    ext === "py"
      ? [/^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/gm, /^\s*class\s+([A-Za-z_][A-Za-z0-9_]*)\b/gm]
      : [
          /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s*\*?\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/gm,
          /^\s*(?:export\s+(?:default\s+)?)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/gm,
          /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/gm,
        ];
  const symbols = [];
  const seen = new Set();
  for (const rx of patterns) {
    rx.lastIndex = 0;
    let m;
    while ((m = rx.exec(text)) !== null) {
      const name = m[1];
      if (!name || seen.has(name)) continue;
      seen.add(name);
      symbols.push(name);
      if (symbols.length >= 40) return symbols;
    }
  }
  return symbols;
}

function extractLocalImportSpecifiers(source = "") {
  const text = String(source || "");
  if (!text) return [];
  const out = [];
  const seen = new Set();
  const patterns = [
    /(?:^|[\n;])\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["'](\.{1,2}\/[^"']+|\/[^"']+)["']/g,
    /\brequire\s*\(\s*["'](\.{1,2}\/[^"']+|\/[^"']+)["']\s*\)/g,
    /\bimport\s*\(\s*["'](\.{1,2}\/[^"']+|\/[^"']+)["']\s*\)/g,
  ];
  for (const rx of patterns) {
    rx.lastIndex = 0;
    let m;
    while ((m = rx.exec(text)) !== null) {
      const spec = m[1];
      if (!spec || seen.has(spec)) continue;
      seen.add(spec);
      out.push(spec);
    }
  }
  return out;
}

function resolveLocalImport(fromPath = "", specifier = "", pathSet = new Set()) {
  const spec = String(specifier || "").split("?")[0].split("#")[0];
  if (!spec) return "";
  let base = "";
  if (spec.startsWith("/")) {
    base = normalizePath(spec);
  } else {
    const dirParts = normalizePath(fromPath).split("/").slice(0, -1);
    const relParts = spec.split("/");
    const combined = [...dirParts];
    for (const part of relParts) {
      if (!part || part === ".") continue;
      if (part === "..") combined.pop();
      else combined.push(part);
    }
    base = combined.join("/");
  }
  if (!base) return "";
  const candidates = [
    base,
    `${base}.js`,
    `${base}.mjs`,
    `${base}.cjs`,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.jsx`,
    `${base}/index.js`,
    `${base}/index.mjs`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
  ];
  for (const cand of candidates) {
    if (pathSet.has(cand)) return cand;
  }
  return "";
}

export function buildCodeGraph(files = {}) {
  const entries = Object.entries(files || {});
  const normalizedPaths = entries.map(([p]) => normalizePath(p)).filter(Boolean);
  const pathSet = new Set(normalizedPaths);
  const nodes = {};

  for (const [rawPath, rawContent] of entries) {
    const p = normalizePath(rawPath);
    if (!p) continue;
    nodes[p] = {
      path: p,
      imports: [],
      importedBy: [],
      symbols: extractDeclaredSymbols(rawContent, p),
    };
  }

  let edgeCount = 0;
  for (const [rawPath, rawContent] of entries) {
    const from = normalizePath(rawPath);
    const node = nodes[from];
    if (!node) continue;
    const specs = extractLocalImportSpecifiers(rawContent);
    for (const spec of specs) {
      const target = resolveLocalImport(from, spec, pathSet);
      if (!target || target === from || !nodes[target]) continue;
      if (!node.imports.includes(target)) {
        node.imports.push(target);
        edgeCount += 1;
      }
      if (!nodes[target].importedBy.includes(from)) {
        nodes[target].importedBy.push(from);
      }
    }
  }

  return {
    nodes,
    fileCount: Object.keys(nodes).length,
    edgeCount,
  };
}

function countTokenOccurrences(haystackLower = "", token = "") {
  if (!haystackLower || !token) return 0;
  let count = 0;
  let idx = 0;
  while (count < 20) {
    const next = haystackLower.indexOf(token, idx);
    if (next === -1) break;
    count += 1;
    idx = next + token.length;
  }
  return count;
}

export function localizeRelevantFiles(files = {}, query = "", opts = {}) {
  const maxFiles = Math.max(1, Number(opts.maxFiles) || 5);
  const iterations = Math.max(1, Math.min(25, Number(opts.iterations) || 10));
  const damping = opts.damping >= 0 && opts.damping < 1 ? Number(opts.damping) : 0.5;
  const minScore = Number.isFinite(opts.minScore) ? Number(opts.minScore) : 0.05;

  const graph = buildCodeGraph(files);
  const paths = Object.keys(graph.nodes);
  const graphStats = { fileCount: graph.fileCount, edgeCount: graph.edgeCount };
  const queryTokens = tokenizeCodeQuery(query);
  if (!paths.length || !queryTokens.length) {
    return { results: [], graphStats, summary: "" };
  }

  const rawQueryLower = String(query || "").toLowerCase();
  const seedRaw = {};
  const matchedByPath = {};
  const symbolHitByPath = {};
  let totalSeed = 0;

  for (const p of paths) {
    const node = graph.nodes[p];
    const pathLower = p.toLowerCase();
    const baseLower = pathLower.split("/").pop() || pathLower;
    const contentLower = String(files[p] ?? "").toLowerCase();
    const symbolsLower = node.symbols.map((s) => ({ raw: s, lower: s.toLowerCase() }));

    let s = 0;
    const matched = [];
    const symHits = [];

    for (const tok of queryTokens) {
      let hit = false;
      if (pathLower.includes(tok)) {
        s += baseLower.includes(tok) ? 3.5 : 2.2;
        hit = true;
      }
      for (const sym of symbolsLower) {
        if (sym.lower.includes(tok)) {
          s += sym.lower === tok ? 5.0 : 3.2;
          if (!symHits.includes(sym.raw)) symHits.push(sym.raw);
          hit = true;
        }
      }
      const tf = countTokenOccurrences(contentLower, tok);
      if (tf > 0) {
        s += 1.5 * (tf / (tf + 1.5));
        hit = true;
      }
      if (hit) matched.push(tok);
    }

    for (const sym of symbolsLower) {
      if (sym.lower.length >= 4 && rawQueryLower.includes(sym.lower)) {
        s += 4.0;
        if (!symHits.includes(sym.raw)) symHits.push(sym.raw);
      }
    }

    seedRaw[p] = s;
    matchedByPath[p] = matched;
    symbolHitByPath[p] = symHits;
    totalSeed += s;
  }

  if (totalSeed <= 0) {
    return { results: [], graphStats, summary: "" };
  }

  const seedNorm = {};
  let ppr = {};
  for (const p of paths) {
    seedNorm[p] = seedRaw[p] / totalSeed;
    ppr[p] = seedNorm[p];
  }

  const neighborsByPath = {};
  for (const p of paths) {
    const node = graph.nodes[p];
    const uniq = new Set([...node.imports, ...node.importedBy]);
    neighborsByPath[p] = [...uniq];
  }

  for (let i = 0; i < iterations; i++) {
    const next = {};
    let dangling = 0;
    for (const p of paths) {
      next[p] = (1 - damping) * seedNorm[p];
      if (!neighborsByPath[p].length) dangling += ppr[p];
    }
    for (const p of paths) {
      const nbrs = neighborsByPath[p];
      if (!nbrs.length) continue;
      const share = (damping * ppr[p]) / nbrs.length;
      for (const n of nbrs) {
        next[n] += share;
      }
    }
    if (dangling > 0) {
      for (const p of paths) {
        next[p] += damping * dangling * seedNorm[p];
      }
    }
    ppr = next;
  }

  const ranked = paths
    .map((p) => {
      const node = graph.nodes[p];
      const seedScore = Number(seedRaw[p].toFixed(3));
      const graphScore = Number(ppr[p].toFixed(4));
      const score = Number((ppr[p] * 10).toFixed(3));
      const reasons = [];
      if (symbolHitByPath[p].length) {
        reasons.push(`symbol: ${symbolHitByPath[p].slice(0, 3).join(", ")}`);
      }
      if (matchedByPath[p].length) {
        reasons.push(`terms: ${matchedByPath[p].slice(0, 4).join(", ")}`);
      }
      if (seedRaw[p] <= 0 && ppr[p] > 0) {
        const linked = neighborsByPath[p]
          .filter((n) => seedRaw[n] > 0)
          .sort((a, b) => seedRaw[b] - seedRaw[a])[0];
        if (linked) {
          reasons.push(node.importedBy.includes(linked) ? `imported by ${linked}` : `imports ${linked}`);
        } else {
          reasons.push("graph neighbor");
        }
      }
      return {
        path: p,
        score,
        seedScore,
        graphScore,
        symbols: node.symbols.slice(0, 8),
        matchedTokens: matchedByPath[p],
        reasons,
      };
    })
    .filter((item) => item.score >= minScore && (item.seedScore > 0 || item.graphScore > 0))
    .sort((a, b) => b.score - a.score || b.seedScore - a.seedScore || a.path.localeCompare(b.path))
    .slice(0, maxFiles);

  const summary = ranked
    .map((r, i) => {
      const symText = r.symbols.length ? ` [${r.symbols.slice(0, 4).join(", ")}]` : "";
      const reasonText = r.reasons.length ? ` — ${r.reasons.join("; ")}` : "";
      return `${i + 1}. ${r.path}${symText}${reasonText}`;
    })
    .join("\n");

  return { results: ranked, graphStats, summary };
}

export function buildFixModeContext({ task = "", localized = null } = {}) {
  const results = localized?.results || [];
  const graphStats = localized?.graphStats || { fileCount: 0, edgeCount: 0 };
  const localizedBlock = results.length
    ? results
        .map((r, i) => {
          const symText = r.symbols?.length ? ` symbols: ${r.symbols.slice(0, 5).join(", ")}` : "";
          const why = r.reasons?.length ? ` (${r.reasons.join("; ")})` : "";
          return `${i + 1}. ${r.path}${symText}${why}`;
        })
        .join("\n")
    : "No strong lexical/graph hits; start with search_files or list_files.";

  return [
    "### /fix 3-Phase Mode (Localize -> Repair -> Validate)",
    `Task: ${String(task || "").trim()}`,
    `Phase 1 — Localize (pre-computed across ${graphStats.fileCount} files, ${graphStats.edgeCount} import edges):`,
    localizedBlock,
    "Phase 2 — Repair: Inspect only the relevant span(s) above, then apply the smallest fix using edit_symbol, edit_file, or write_file.",
    "Phase 3 — Validate: Run run_diagnostics and run_tests after editing. Stop once checks pass with no regressions.",
  ].join("\n");
}

export function formatToolCallLabel(call = {}) {
  const tool = String(call.tool || "tool");
  const a = call.args || {};
  if (tool === "read_file") {
    const start = Number(a.start_line || a.startLine);
    const end = Number(a.end_line || a.endLine);
    const range = start >= 1 ? `:${start}${end >= start ? `-${end}` : ""}` : "";
    return `Read(${a.path || ""}${range})`;
  }
  if (tool === "list_files") return `List(${a.glob || "*"})`;
  if (tool === "search_files") {
    const extra = a.include_snippets ? ", snippets" : "";
    return `Search("${String(a.query || "").slice(0, 40)}"${extra})`;
  }
  if (tool === "edit_file") return `Edit(${a.path || ""})`;
  if (tool === "edit_symbol") return `EditSymbol(${a.path || ""}#${a.symbol || ""})`;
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
      ? "You are in READ-ONLY PLAN MODE. Do NOT emit edit_file, edit_symbol, write_file, or delete_file calls. Inspect the codebase and present a concise, step-by-step plan."
      : mode === "auto"
        ? "You are in AUTO-ACCEPT mode. Keep edits minimal, exact, and verify with run_diagnostics or run_tests after modifying code."
        : "You are in ASK-BEFORE-EDITS mode. Emit minimal exact edit_file/edit_symbol/write_file tool calls; the user will review the inline diff before applying.";

  return [
    `You are AI KB Code, a crisp, pragmatic terminal-style coding agent operating on "${repoName}" (${fileCount} files).`,
    modeRule,
    activeFile ? `Active editor file: ${activeFile}` : "",
    diffSummary ? `Working diff: ${diffSummary}` : "",
    "",
    "When you need to inspect or modify the repository, emit one or more JSON tool calls wrapped in <tool_call> tags:",
    '<tool_call>{"tool":"list_files","args":{"glob":"src/*"}}</tool_call>',
    `<tool_call>{"tool":"read_file","args":{"path":"src/index.js","start_line":1,"end_line":${DEFAULT_READ_WINDOW_LINES}}}</tool_call>`,
    '<tool_call>{"tool":"search_files","args":{"query":"routeRequest","include_snippets":false}}</tool_call>',
    '<tool_call>{"tool":"edit_file","args":{"path":"src/index.js","old_text":"exact old","new_text":"exact new"}}</tool_call>',
    '<tool_call>{"tool":"edit_symbol","args":{"path":"src/index.js","symbol":"routeRequest","content":"export function routeRequest(...) { ... }"}}</tool_call>',
    '<tool_call>{"tool":"write_file","args":{"path":"tests/new.test.js","content":"..."}}</tool_call>',
    '<tool_call>{"tool":"delete_file","args":{"path":"old.js"}}</tool_call>',
    '<tool_call>{"tool":"run_diagnostics","args":{}}</tool_call>',
    '<tool_call>{"tool":"run_tests","args":{}}</tool_call>',
    '<tool_call>{"tool":"run_command","args":{"command":"test"}}</tool_call>',
    "",
    `Interface notes: read_file returns a ${DEFAULT_READ_WINDOW_LINES}-line window with line numbers—page with start_line/end_line as needed. search_files returns matching file paths & line numbers first (pass include_snippets:true only when needed). Adaptive editing: use write_file for short (<120 lines) or heavily rewritten files, edit_symbol to replace a named function/class without line offsets, and edit_file for surgical hunks. Edits are automatically syntax-checked before saving; if rejected, fix the reported line error and retry.`,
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
