/**
 * Pure, runtime-agnostic core engine for the standalone AI KB Code IDE (/code/).
 * Zero DOM or Node globals so it runs identically in Cloudflare static sites,
 * browsers, and `node --test`.
 */

export function escapeHtml(raw = "") {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function normalizePath(raw = "") {
  const cleaned = String(raw || "")
    .replace(/\\/g, "/")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .trim();
  if (!cleaned) return "";
  const parts = cleaned.split("/").filter(Boolean);
  const resolved = [];
  for (const part of parts) {
    if (part === ".") continue;
    if (part === "..") return "";
    resolved.push(part);
  }
  return resolved.join("/");
}

export function isValidWorkspacePath(raw = "") {
  const p = normalizePath(raw);
  return Boolean(p && p.length <= 240 && !/[<>:"|?*]/.test(p));
}

export function dirnamePath(raw = "") {
  const p = normalizePath(raw);
  const idx = p.lastIndexOf("/");
  return idx === -1 ? "" : p.slice(0, idx);
}

export function basenamePath(raw = "") {
  const p = normalizePath(raw);
  const idx = p.lastIndexOf("/");
  return idx === -1 ? p : p.slice(idx + 1);
}

export function detectLanguage(filePath = "") {
  const lower = String(filePath || "").toLowerCase();
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".")) : "";
  if (ext === ".ts" || ext === ".tsx" || ext === ".mts" || ext === ".cts") return "typescript";
  if (ext === ".js" || ext === ".jsx" || ext === ".mjs" || ext === ".cjs") return "javascript";
  if (ext === ".json" || ext === ".webmanifest") return "json";
  if (ext === ".html" || ext === ".htm") return "html";
  if (ext === ".css" || ext === ".scss") return "css";
  if (ext === ".md" || ext === ".markdown") return "markdown";
  if (ext === ".toml" || ext === ".ini") return "toml";
  if (ext === ".yaml" || ext === ".yml") return "yaml";
  if (ext === ".py") return "python";
  if (ext === ".sh" || ext === ".bash") return "shell";
  if (ext === ".sql") return "sql";
  if (ext === ".svg" || ext === ".xml") return "html";
  return "text";
}

export function buildFileTree(paths = []) {
  const root = { type: "dir", name: "", path: "", children: [] };
  const dirMap = new Map([["", root]]);
  const sorted = [...new Set(paths.map(normalizePath).filter(Boolean))].sort((a, b) => a.localeCompare(b));

  for (const fullPath of sorted) {
    const parts = fullPath.split("/");
    let curPath = "";
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const nextPath = curPath ? `${curPath}/${part}` : part;
      const isFile = i === parts.length - 1;
      const parent = dirMap.get(curPath);
      if (isFile) {
        parent.children.push({
          type: "file",
          name: part,
          path: nextPath,
          language: detectLanguage(nextPath),
        });
      } else if (!dirMap.has(nextPath)) {
        const dirNode = { type: "dir", name: part, path: nextPath, children: [] };
        dirMap.set(nextPath, dirNode);
        parent.children.push(dirNode);
      }
      curPath = nextPath;
    }
  }

  const sortNode = (node) => {
    node.children.sort((a, b) => {
      if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const child of node.children) {
      if (child.type === "dir") sortNode(child);
    }
  };
  sortNode(root);
  return root.children;
}

export function matchGlobPattern(filePath = "", pattern = "") {
  const clean = String(pattern || "").trim();
  if (!clean || clean === "*") return true;
  const escaped = clean
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "\u0000")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/\u0000/g, ".*");
  const rx = new RegExp(`(^|/)${escaped}$|${escaped}`, "i");
  return rx.test(String(filePath || ""));
}

export function grepFiles(files = {}, query = "", opts = {}) {
  const q = String(query || "").trim();
  if (!q) return [];
  const maxMatches = Math.max(1, Math.min(200, Number(opts.maxMatches) || 120));
  const useRegex = Boolean(opts.regex);
  const caseSensitive = Boolean(opts.caseSensitive);
  let matcher = null;
  if (useRegex) {
    try {
      matcher = new RegExp(q, caseSensitive ? "" : "i");
    } catch {
      return [];
    }
  }
  const needle = caseSensitive ? q : q.toLowerCase();
  const hits = [];
  const paths = Object.keys(files).sort((a, b) => a.localeCompare(b));
  for (const filePath of paths) {
    if (opts.glob && !matchGlobPattern(filePath, opts.glob)) continue;
    const lines = String(files[filePath] ?? "").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i];
      let col = -1;
      if (matcher) {
        const m = matcher.exec(lineText);
        if (m) col = m.index;
      } else {
        col = (caseSensitive ? lineText : lineText.toLowerCase()).indexOf(needle);
      }
      if (col >= 0) {
        hits.push({
          path: filePath,
          line: i + 1,
          column: col + 1,
          text: lineText.trim().slice(0, 180),
        });
        if (hits.length >= maxMatches) return hits;
      }
    }
  }
  return hits;
}

export function computeUnifiedDiff(filePath, beforeText = "", afterText = "") {
  const normBefore = String(beforeText ?? "").replace(/\r\n/g, "\n");
  const normAfter = String(afterText ?? "").replace(/\r\n/g, "\n");
  const a = normBefore === "" ? [] : normBefore.split("\n");
  const b = normAfter === "" ? [] : normAfter.split("\n");
  if (normBefore === normAfter) {
    return { path: filePath, additions: 0, deletions: 0, lines: [] };
  }

  // Cap LCS grid for very large files while keeping diffs accurate and instant
  const n = a.length;
  const m = b.length;
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) {
    suffix++;
  }

  const aMid = a.slice(prefix, n - suffix);
  const bMid = b.slice(prefix, m - suffix);
  const ops = [];

  const ctxStart = Math.max(0, prefix - 2);
  for (let i = ctxStart; i < prefix; i++) {
    ops.push({ type: "ctx", oldLine: i + 1, newLine: i + 1, text: a[i] });
  }

  if (aMid.length * bMid.length <= 160000) {
    const dp = Array.from({ length: aMid.length + 1 }, () => new Int32Array(bMid.length + 1));
    for (let i = aMid.length - 1; i >= 0; i--) {
      for (let j = bMid.length - 1; j >= 0; j--) {
        if (aMid[i] === bMid[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
        else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < aMid.length || j < bMid.length) {
      if (i < aMid.length && j < bMid.length && aMid[i] === bMid[j]) {
        ops.push({ type: "ctx", oldLine: prefix + i + 1, newLine: prefix + j + 1, text: aMid[i] });
        i++;
        j++;
      } else if (i < aMid.length && (j === bMid.length || dp[i + 1][j] >= dp[i][j + 1])) {
        ops.push({ type: "del", oldLine: prefix + i + 1, newLine: null, text: aMid[i] });
        i++;
      } else {
        ops.push({ type: "add", oldLine: null, newLine: prefix + j + 1, text: bMid[j] });
        j++;
      }
    }
  } else {
    for (let i = 0; i < aMid.length; i++) {
      ops.push({ type: "del", oldLine: prefix + i + 1, newLine: null, text: aMid[i] });
    }
    for (let j = 0; j < bMid.length; j++) {
      ops.push({ type: "add", oldLine: null, newLine: prefix + j + 1, text: bMid[j] });
    }
  }

  const tailCount = Math.min(2, suffix);
  for (let i = 0; i < tailCount; i++) {
    ops.push({
      type: "ctx",
      oldLine: n - suffix + i + 1,
      newLine: m - suffix + i + 1,
      text: a[n - suffix + i],
    });
  }

  let additions = 0;
  let deletions = 0;
  for (const op of ops) {
    if (op.type === "add") additions++;
    else if (op.type === "del") deletions++;
  }
  return { path: filePath, additions, deletions, lines: ops };
}

export function computeWorkspaceDiff(baseFiles = {}, currentFiles = {}) {
  const allPaths = [...new Set([...Object.keys(baseFiles), ...Object.keys(currentFiles)])].sort((a, b) =>
    a.localeCompare(b)
  );
  const files = [];
  let totalAdditions = 0;
  let totalDeletions = 0;

  for (const p of allPaths) {
    const inBase = Object.prototype.hasOwnProperty.call(baseFiles, p);
    const inCur = Object.prototype.hasOwnProperty.call(currentFiles, p);
    if (inBase && inCur && baseFiles[p] === currentFiles[p]) continue;
    const status = !inBase ? "added" : !inCur ? "deleted" : "modified";
    const diff = computeUnifiedDiff(p, inBase ? baseFiles[p] : "", inCur ? currentFiles[p] : "");
    totalAdditions += diff.additions;
    totalDeletions += diff.deletions;
    files.push({
      path: p,
      status,
      additions: diff.additions,
      deletions: diff.deletions,
      lines: diff.lines,
    });
  }

  return {
    changedCount: files.length,
    totalAdditions,
    totalDeletions,
    files,
  };
}

export function formatUnifiedPatch(diffResult) {
  if (!diffResult || !diffResult.files?.length) return "";
  const chunks = [];
  for (const f of diffResult.files) {
    const oldHeader = f.status === "added" ? "/dev/null" : `a/${f.path}`;
    const newHeader = f.status === "deleted" ? "/dev/null" : `b/${f.path}`;
    const body = f.lines
      .map((l) => (l.type === "add" ? `+${l.text}` : l.type === "del" ? `-${l.text}` : ` ${l.text}`))
      .join("\n");
    chunks.push(`diff --git a/${f.path} b/${f.path}\n--- ${oldHeader}\n+++ ${newHeader}\n@@ changes @@\n${body}`);
  }
  return chunks.join("\n\n");
}

function stripEsmSyntaxForParse(source = "") {
  return String(source || "")
    .replace(/^\s*import\s+[\s\S]*?\s+from\s+['"][^'"]+['"];?\s*$/gm, (m) => m.replace(/[^\n]/g, " "))
    .replace(/^\s*import\s+['"][^'"]+['"];?\s*$/gm, (m) => m.replace(/[^\n]/g, " "))
    .replace(/\bexport\s+default\s+/g, "const __default__ = ")
    .replace(/\bexport\s+(?=(?:async\s+)?function|class|const|let|var)/g, "")
    .replace(/^\s*export\s*\{[^}]*\}\s*(?:from\s+['"][^'"]+['"])?;?\s*$/gm, (m) => m.replace(/[^\n]/g, " "));
}

function checkBalancedDelimiters(source = "") {
  const stack = [];
  const pairs = { "(": ")", "[": "]", "{": "}" };
  const closers = { ")": "(", "]": "[", "}": "{" };
  let line = 1;
  let col = 0;
  let quote = "";
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1] || "";
    if (ch === "\n") {
      line++;
      col = 0;
      inLineComment = false;
      continue;
    }
    col++;
    if (inLineComment) continue;
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
        col++;
      }
      continue;
    }
    if (quote) {
      if (ch === "\\") {
        i++;
        col++;
      } else if (ch === quote) {
        quote = "";
      }
      continue;
    }
    if (ch === "/" && next === "/") {
      inLineComment = true;
      i++;
      col++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      col++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (pairs[ch]) {
      stack.push({ ch, line, col });
    } else if (closers[ch]) {
      const top = stack.pop();
      if (!top || top.ch !== closers[ch]) {
        return {
          line,
          column: col,
          message: top
            ? `Mismatched '${ch}' (expected '${pairs[top.ch]}' for opener at line ${top.line}).`
            : `Unexpected closing '${ch}'.`,
        };
      }
    }
  }
  if (quote) {
    return { line, column: Math.max(1, col), message: `Unterminated string literal (${quote}).` };
  }
  if (stack.length) {
    const unclosed = stack[stack.length - 1];
    return { line: unclosed.line, column: unclosed.col, message: `Unclosed '${unclosed.ch}'.` };
  }
  return null;
}

export function runStaticDiagnostics(files = {}) {
  const issues = [];
  const paths = Object.keys(files).sort((a, b) => a.localeCompare(b));

  for (const filePath of paths) {
    const content = String(files[filePath] ?? "");
    const lang = detectLanguage(filePath);

    if (lang === "json") {
      try {
        JSON.parse(content);
      } catch (err) {
        const msg = String(err?.message || "Invalid JSON");
        const posMatch = /position\s+(\d+)/i.exec(msg);
        let line = 1;
        if (posMatch) {
          const offset = Math.min(content.length, Number(posMatch[1]) || 0);
          line = content.slice(0, offset).split("\n").length;
        }
        issues.push({ path: filePath, line, severity: "error", source: "json", message: msg });
      }
      continue;
    }

    if (lang === "javascript") {
      const bal = checkBalancedDelimiters(content);
      if (bal) {
        issues.push({ path: filePath, line: bal.line, severity: "error", source: "syntax", message: bal.message });
        continue;
      }
      try {
        const stripped = stripEsmSyntaxForParse(content);
        // eslint-disable-next-line no-new-func
        new Function(`return (async () => {\n${stripped}\n});`);
      } catch (err) {
        issues.push({
          path: filePath,
          line: 1,
          severity: "error",
          source: "js-parse",
          message: String(err?.message || "Syntax error"),
        });
      }
    } else if (lang === "typescript" || lang === "css") {
      const bal = checkBalancedDelimiters(content);
      if (bal) {
        issues.push({ path: filePath, line: bal.line, severity: "error", source: "syntax", message: bal.message });
      }
    }

    // Light hygiene warnings across code files
    if (lang === "javascript" || lang === "typescript" || lang === "html" || lang === "css") {
      const lines = content.split(/\r?\n/);
      lines.forEach((lineText, idx) => {
        if (/\bdebugger\s*;?/.test(lineText)) {
          issues.push({
            path: filePath,
            line: idx + 1,
            severity: "warning",
            source: "hygiene",
            message: "Leftover debugger statement.",
          });
        }
        if (/TODO:|FIXME:/.test(lineText)) {
          issues.push({
            path: filePath,
            line: idx + 1,
            severity: "info",
            source: "note",
            message: lineText.trim().slice(0, 120),
          });
        }
      });
    }
  }

  return issues;
}

const JS_KEYWORDS = new Set([
  "async", "await", "break", "case", "catch", "class", "const", "continue", "default",
  "delete", "do", "else", "enum", "export", "extends", "false", "finally", "for",
  "from", "function", "if", "import", "in", "instanceof", "interface", "let", "new",
  "null", "of", "return", "static", "super", "switch", "this", "throw", "true",
  "try", "type", "typeof", "undefined", "var", "void", "while", "with", "yield",
]);

const PY_KEYWORDS = new Set([
  "and", "as", "assert", "async", "await", "break", "class", "continue", "def",
  "elif", "else", "except", "False", "finally", "for", "from", "if", "import",
  "in", "is", "lambda", "None", "not", "or", "pass", "raise", "return", "True",
  "try", "while", "with", "yield",
]);

export function highlightCodeHtml(code = "", lang = "text") {
  const src = String(code ?? "");
  if (!src) return "";
  if (lang === "text" || lang === "markdown") {
    if (lang === "markdown") {
      return src
        .split("\n")
        .map((line) => {
          const esc = escapeHtml(line);
          if (/^\s*#{1,6}\s/.test(line)) return `<span class="tok-kw">${esc}</span>`;
          if (/^\s*[-*]\s/.test(line)) return `<span class="tok-fn">${esc}</span>`;
          return esc.replace(/(`[^`]+`)/g, '<span class="tok-str">$1</span>');
        })
        .join("\n");
    }
    return escapeHtml(src);
  }

  const out = [];
  const len = src.length;
  let i = 0;

  while (i < len) {
    const ch = src[i];
    const next = src[i + 1] || "";

    // Comments
    if ((lang === "javascript" || lang === "typescript" || lang === "css" || lang === "json") && ch === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2);
      const slice = end === -1 ? src.slice(i) : src.slice(i, end + 2);
      out.push(`<span class="tok-com">${escapeHtml(slice)}</span>`);
      i += slice.length;
      continue;
    }
    if ((lang === "javascript" || lang === "typescript" || lang === "shell" || lang === "python" || lang === "toml" || lang === "yaml") &&
        ((ch === "/" && next === "/" && (lang === "javascript" || lang === "typescript")) ||
         (ch === "#" && (lang === "shell" || lang === "python" || lang === "toml" || lang === "yaml")))) {
      const end = src.indexOf("\n", i);
      const slice = end === -1 ? src.slice(i) : src.slice(i, end);
      out.push(`<span class="tok-com">${escapeHtml(slice)}</span>`);
      i += slice.length;
      continue;
    }
    if (lang === "html" && ch === "<" && src.slice(i, i + 4) === "<!--") {
      const end = src.indexOf("-->", i + 4);
      const slice = end === -1 ? src.slice(i) : src.slice(i, end + 3);
      out.push(`<span class="tok-com">${escapeHtml(slice)}</span>`);
      i += slice.length;
      continue;
    }

    // Strings
    if (ch === '"' || ch === "'" || (ch === "`" && (lang === "javascript" || lang === "typescript"))) {
      let j = i + 1;
      while (j < len) {
        if (src[j] === "\\") {
          j += 2;
          continue;
        }
        if (src[j] === ch) {
          j++;
          break;
        }
        if (ch !== "`" && src[j] === "\n") break;
        j++;
      }
      out.push(`<span class="tok-str">${escapeHtml(src.slice(i, j))}</span>`);
      i = j;
      continue;
    }

    // HTML tags
    if (lang === "html" && ch === "<") {
      const m = /^<\/?[A-Za-z][A-Za-z0-9-]*/.exec(src.slice(i));
      if (m) {
        out.push(`<span class="tok-kw">${escapeHtml(m[0])}</span>`);
        i += m[0].length;
        continue;
      }
    }

    // Numbers
    if (/\d/.test(ch) && (i === 0 || !/[A-Za-z0-9_]/.test(src[i - 1]))) {
      const m = /^\d+(?:\.\d+)?/.exec(src.slice(i));
      if (m) {
        out.push(`<span class="tok-num">${m[0]}</span>`);
        i += m[0].length;
        continue;
      }
    }

    // Identifiers & keywords
    if (/[A-Za-z_$]/.test(ch)) {
      const m = /^[A-Za-z_$][A-Za-z0-9_$-]*/.exec(src.slice(i));
      if (m) {
        const word = m[0];
        const after = src[i + word.length];
        if ((lang === "javascript" || lang === "typescript") && JS_KEYWORDS.has(word)) {
          out.push(`<span class="tok-kw">${word}</span>`);
        } else if (lang === "python" && PY_KEYWORDS.has(word)) {
          out.push(`<span class="tok-kw">${word}</span>`);
        } else if (lang === "json" && (word === "true" || word === "false" || word === "null")) {
          out.push(`<span class="tok-kw">${word}</span>`);
        } else if ((lang === "javascript" || lang === "typescript" || lang === "python") && after === "(") {
          out.push(`<span class="tok-fn">${escapeHtml(word)}</span>`);
        } else if (lang === "css" && after === ":") {
          out.push(`<span class="tok-prop">${escapeHtml(word)}</span>`);
        } else if (lang === "toml" && after === "=") {
          out.push(`<span class="tok-prop">${escapeHtml(word)}</span>`);
        } else {
          out.push(escapeHtml(word));
        }
        i += word.length;
        continue;
      }
    }

    out.push(escapeHtml(ch));
    i++;
  }

  return out.join("");
}

export function parseTerminalCommand(raw = "") {
  const src = String(raw || "").trim();
  const tokens = [];
  let cur = "";
  let quote = "";
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === "\\" && i + 1 < src.length) {
        cur += src[++i];
      } else if (ch === quote) {
        quote = "";
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (cur) tokens.push(cur);
  return tokens;
}

export function extractCodeBlocks(markdown = "") {
  const blocks = [];
  const rx = /```([^\n`]*)\n([\s\S]*?)```/g;
  let m;
  while ((m = rx.exec(String(markdown || ""))) !== null) {
    const info = String(m[1] || "").trim();
    const code = String(m[2] || "").replace(/\n$/, "");
    let suggestedPath = "";
    let language = info.split(/\s+/)[0] || "text";
    if (info.includes(":")) {
      const candidate = normalizePath(info.split(":").slice(1).join(":"));
      if (candidate) suggestedPath = candidate;
      language = info.split(":")[0].trim() || detectLanguage(suggestedPath);
    } else if (info.includes(".") && info.includes("/")) {
      const candidate = normalizePath(info);
      if (candidate) {
        suggestedPath = candidate;
        language = detectLanguage(candidate);
      }
    }
    if (!suggestedPath) {
      const firstLine = code.split("\n")[0] || "";
      const pathHint = /^(?:\/\/|#|<!--)\s*(?:file:\s*)?([A-Za-z0-9._/-]+\.[A-Za-z0-9]+)/.exec(firstLine.trim());
      if (pathHint) {
        suggestedPath = normalizePath(pathHint[1]);
      }
    }
    blocks.push({ language, suggestedPath, code });
  }
  return blocks;
}

export function buildPreviewSrcdoc(files = {}, entryPath = "index.html") {
  const rawHtml = files[entryPath] ?? files["index.html"] ?? "";
  if (!rawHtml) {
    return "<!doctype html><html><body style='font-family:system-ui;background:#0b111e;color:#e2e8f0;padding:24px'>No index.html found in this workspace. Switch to a Web App template or create index.html to preview.</body></html>";
  }

  const baseDir = dirnamePath(entryPath);
  const resolveRef = (ref) => {
    const clean = String(ref || "").split("?")[0].split("#")[0].replace(/^\.\//, "");
    if (/^(https?:|data:|mailto:|#)/i.test(ref)) return null;
    return normalizePath(baseDir ? `${baseDir}/${clean}` : clean) || normalizePath(clean);
  };

  let html = String(rawHtml);
  html = html.replace(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/gi, (full, href) => {
    const p = resolveRef(href);
    if (p && Object.prototype.hasOwnProperty.call(files, p)) {
      return `<style data-file="${escapeHtml(p)}">\n${files[p]}\n</style>`;
    }
    return full;
  });

  html = html.replace(/<script\b[^>]*src=["']([^"']+)["'][^>]*>\s*<\/script>/gi, (full, src) => {
    const p = resolveRef(src);
    if (p && Object.prototype.hasOwnProperty.call(files, p)) {
      const safeJs = String(files[p]).replace(/<\/script>/gi, "<\\/script>");
      return `<script data-file="${escapeHtml(p)}">\n${safeJs}\n<\/script>`;
    }
    return full;
  });

  const bridge = `<script>
    (function(){
      var send = function(level, args){
        try {
          parent.postMessage({ source: "aikb-code-preview", level: level, args: args.map(function(a){
            try { return typeof a === "object" ? JSON.stringify(a) : String(a); } catch { return String(a); }
          })}, "*");
        } catch {}
      };
      ["log","warn","error","info"].forEach(function(fn){
        var orig = console[fn];
        console[fn] = function(){
          send(fn, Array.prototype.slice.call(arguments));
          if (orig) orig.apply(console, arguments);
        };
      });
      window.addEventListener("error", function(ev){
        send("error", [ev.message + (ev.lineno ? " (line " + ev.lineno + ")" : "")]);
      });
    })();
  <\/script>`;

  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => `${m}\n${bridge}`);
  return `${bridge}\n${html}`;
}

export function buildJsRunnerSrcdoc(files = {}, entryPaths = [], mode = "run") {
  const payload = JSON.stringify({
    files,
    entries: Array.isArray(entryPaths) ? entryPaths : [entryPaths],
    mode,
  }).replace(/</g, "\\u003c");

  return `<!doctype html><html><body><script>
(async function(){
  var data = ${payload};
  var emit = function(type, payload){
    parent.postMessage({ source: "aikb-code-runner", type: type, payload: payload }, "*");
  };
  var fmt = function(v){
    if (v instanceof Error) return v.stack || v.message || String(v);
    if (typeof v === "object" && v !== null) {
      try { return JSON.stringify(v, null, 2); } catch { return String(v); }
    }
    return String(v);
  };
  var consoleShim = {
    log: function(){ emit("log", { level: "log", text: Array.prototype.slice.call(arguments).map(fmt).join(" ") }); },
    info: function(){ emit("log", { level: "info", text: Array.prototype.slice.call(arguments).map(fmt).join(" ") }); },
    warn: function(){ emit("log", { level: "warn", text: Array.prototype.slice.call(arguments).map(fmt).join(" ") }); },
    error: function(){ emit("log", { level: "error", text: Array.prototype.slice.call(arguments).map(fmt).join(" ") }); },
  };
  var assertShim = {
    equal: function(a, b, msg){ if (a !== b) throw new Error((msg ? msg + ": " : "") + "Expected " + fmt(a) + " === " + fmt(b)); },
    deepEqual: function(a, b, msg){ if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg ? msg + ": " : "") + "Expected " + fmt(a) + " deepEqual " + fmt(b)); },
    ok: function(v, msg){ if (!v) throw new Error(msg || "Expected truthy value"); },
    throws: function(fn, msg){ var threw = false; try { fn(); } catch { threw = true; } if (!threw) throw new Error(msg || "Expected function to throw"); },
  };
  var tests = [];
  var testShim = function(name, fn){ tests.push({ name: name, fn: fn }); };

  var norm = function(base, rel){
    var parts = (base ? base.split("/").slice(0, -1) : []).concat(String(rel || "").split("/"));
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (!p || p === ".") continue;
      if (p === "..") out.pop();
      else out.push(p);
    }
    return out.join("/");
  };

  var cache = {};
  var resolveFile = function(base, spec){
    var cand = norm(base, spec);
    if (Object.prototype.hasOwnProperty.call(data.files, cand)) return cand;
    var exts = [".js", ".mjs", ".ts"];
    for (var i = 0; i < exts.length; i++) {
      if (Object.prototype.hasOwnProperty.call(data.files, cand + exts[i])) return cand + exts[i];
    }
    return cand;
  };

  var transpileSimple = function(src){
    return String(src || "")
      .replace(/import\\s+\\{([^}]+)\\}\\s+from\\s+['"]([^'"]+)['"];?/g, function(_, names, spec){
        return "const {" + names + "} = await __require(" + JSON.stringify(spec) + ");";
      })
      .replace(/import\\s+(\\w+)\\s+from\\s+['"]([^'"]+)['"];?/g, function(_, name, spec){
        return "const " + name + " = (await __require(" + JSON.stringify(spec) + ")).default;";
      })
      .replace(/export\\s+default\\s+/g, "__exports.default = ")
      .replace(/export\\s+(async\\s+)?function\\s+(\\w+)/g, function(_, isAsync, name){
        return (isAsync || "") + "function " + name + " /*exp*/";
      })
      .replace(/export\\s+(const|let|var)\\s+(\\w+)\\s*=/g, function(_, kind, name){
        return kind + " " + name + " = __exports." + name + " =";
      });
  };

  var addFuncExports = function(src){
    var extra = [];
    var rx = /function\\s+(\\w+)\\s*\\/\\*exp\\*\\//g;
    var m;
    while ((m = rx.exec(src)) !== null) extra.push("__exports." + m[1] + " = " + m[1] + ";");
    return src.replace(/\\s*\\/\\*exp\\*\\//g, "") + (extra.length ? "\\n" + extra.join("\\n") : "");
  };

  var loadModule = async function(path){
    if (cache[path]) return cache[path];
    if (!Object.prototype.hasOwnProperty.call(data.files, path)) {
      throw new Error("Module not found in workspace: " + path);
    }
    var exportsObj = {};
    cache[path] = exportsObj;
    var code = addFuncExports(transpileSimple(data.files[path]));
    var AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
    var fn = new AsyncFunction("console", "assert", "test", "__require", "__exports", code);
    await fn(consoleShim, assertShim, testShim, function(spec){ return loadModule(resolveFile(path, spec)); }, exportsObj);
    return exportsObj;
  };

  var start = performance.now();
  try {
    for (var i = 0; i < data.entries.length; i++) {
      await loadModule(data.entries[i]);
    }
    if (data.mode === "test" || tests.length > 0) {
      var passed = 0;
      var failed = 0;
      for (var t = 0; t < tests.length; t++) {
        try {
          await tests[t].fn();
          passed++;
          emit("log", { level: "ok", text: "PASS  " + tests[t].name });
        } catch (err) {
          failed++;
          emit("log", { level: "error", text: "FAIL  " + tests[t].name + "\\n      " + fmt(err) });
        }
      }
      emit("done", { ok: failed === 0, passed: passed, failed: failed, ms: Math.round(performance.now() - start) });
    } else {
      emit("done", { ok: true, passed: 0, failed: 0, ms: Math.round(performance.now() - start) });
    }
  } catch (err) {
    emit("log", { level: "error", text: fmt(err) });
    emit("done", { ok: false, passed: 0, failed: 1, ms: Math.round(performance.now() - start) });
  }
})();
<\/script></body></html>`;
}

export function buildStarterTemplates() {
  return [
    {
      id: "cloudflare-worker",
      name: "Cloudflare Worker API",
      description: "Edge API router with JSON responses, wrangler.toml, and browser-runnable tests.",
      defaultOpen: "src/worker.js",
      files: {
        "src/router.js": `export function routeRequest(method, path) {
  const clean = String(path || "/").replace(/\\/+$/, "") || "/";
  if (method === "GET" && clean === "/api/health") {
    return { status: 200, body: { ok: true, runtime: "cloudflare-edge" } };
  }
  if (method === "GET" && clean.startsWith("/api/greet/")) {
    const name = decodeURIComponent(clean.slice("/api/greet/".length)) || "world";
    return { status: 200, body: { message: "Hello, " + name + "!" } };
  }
  return { status: 404, body: { error: "Route not found", method, path: clean } };
}
`,
        "src/worker.js": `import { routeRequest } from "./router.js";

export function handleRequest(request) {
  const url = new URL(request.url || "https://example.workers.dev/api/health");
  const result = routeRequest(request.method || "GET", url.pathname);
  return {
    status: result.status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(result.body, null, 2),
  };
}

// Local sandbox smoke run
if (typeof console !== "undefined") {
  console.log("GET /api/health ->", handleRequest({ method: "GET", url: "https://site.workers.dev/api/health" }).body);
  console.log("GET /api/greet/Cloudflare ->", handleRequest({ method: "GET", url: "https://site.workers.dev/api/greet/Cloudflare" }).body);
}
`,
        "tests/router.test.js": `import { routeRequest } from "../src/router.js";

test("health route returns 200 ok", () => {
  const res = routeRequest("GET", "/api/health");
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
});

test("greet route decodes name parameter", () => {
  const res = routeRequest("GET", "/api/greet/Edge%20Dev");
  assert.equal(res.status, 200);
  assert.equal(res.body.message, "Hello, Edge Dev!");
});

test("unknown route returns 404", () => {
  const res = routeRequest("GET", "/api/missing");
  assert.equal(res.status, 404);
});
`,
        "wrangler.toml": `name = "my-edge-api"
main = "src/worker.js"
compatibility_date = "2026-12-01"

[vars]
ENVIRONMENT = "production"
`,
        "README.md": `# Cloudflare Worker API

Starter workspace for building and verifying edge routes directly in the browser.

## Quick Actions
- Click **Run** to execute the active JavaScript file in an isolated sandbox.
- Click **Test** (or run \`test\` in Terminal) to execute \`tests/*.test.js\`.
- Click **Checkpoint** to snapshot your files and review line-by-line diffs.
`,
      },
    },
    {
      id: "web-app",
      name: "Web App (Live Preview)",
      description: "HTML, CSS, and JavaScript app with instant sandboxed preview.",
      defaultOpen: "index.html",
      files: {
        "index.html": `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Edge Latency Budget Calculator</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="card">
    <h1>Latency Budget Calculator</h1>
    <p class="sub">Split a target p99 request budget across edge, API, and DB hops.</p>
    <label>Total Budget (ms) <input id="total" type="number" value="150" min="10" /></label>
    <label>Edge &amp; TLS (ms) <input id="edge" type="number" value="25" min="0" /></label>
    <label>Database Query (ms) <input id="db" type="number" value="65" min="0" /></label>
    <div class="result" id="out"></div>
  </main>
  <script src="app.js"></script>
</body>
</html>
`,
        "styles.css": `* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  background: #0b111e;
  color: #edf2ff;
  font-family: system-ui, sans-serif;
  padding: 20px;
}
.card {
  width: min(440px, 100%);
  background: #131c2e;
  border: 1px solid #26334d;
  border-radius: 10px;
  padding: 24px;
}
h1 { margin: 0 0 6px; font-size: 1.25rem; }
.sub { margin: 0 0 18px; color: #94a3b8; font-size: 0.9rem; }
label { display: flex; justify-content: space-between; align-items: center; margin: 10px 0; font-size: 0.9rem; }
input { width: 110px; padding: 6px 10px; border-radius: 6px; border: 1px solid #334155; background: #0b111e; color: #fff; font-variant-numeric: tabular-nums; }
.result { margin-top: 18px; padding-top: 14px; border-top: 1px solid #26334d; font-size: 0.95rem; font-variant-numeric: tabular-nums; }
.ok { color: #34d399; }
.warn { color: #fbbf24; }
`,
        "app.js": `function update() {
  const total = Number(document.getElementById("total").value) || 0;
  const edge = Number(document.getElementById("edge").value) || 0;
  const db = Number(document.getElementById("db").value) || 0;
  const remaining = total - edge - db;
  const out = document.getElementById("out");
  out.className = "result " + (remaining >= 20 ? "ok" : "warn");
  out.textContent = "Remaining app compute budget: " + remaining + " ms";
  console.log("Calculated budget:", { total, edge, db, remaining });
}
["total", "edge", "db"].forEach((id) => {
  document.getElementById(id).addEventListener("input", update);
});
update();
`,
      },
    },
    {
      id: "js-algorithms",
      name: "Algorithms & Unit Tests",
      description: "Minimal pure-JS module workspace for rapid prototyping and tests.",
      defaultOpen: "src/index.js",
      files: {
        "src/index.js": `export function groupBy(items, keyFn) {
  const map = {};
  for (const item of items) {
    const k = String(keyFn(item));
    if (!map[k]) map[k] = [];
    map[k].push(item);
  }
  return map;
}

export function median(nums) {
  if (!nums.length) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

console.log("Median of [12, 4, 8, 20]:", median([12, 4, 8, 20]));
`,
        "tests/index.test.js": `import { groupBy, median } from "../src/index.js";

test("median handles odd and even lengths", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([10, 2, 4, 8]), 6);
  assert.equal(median([]), 0);
});

test("groupBy buckets records by key", () => {
  const grouped = groupBy([{ t: "a", v: 1 }, { t: "b", v: 2 }, { t: "a", v: 3 }], (x) => x.t);
  assert.deepEqual(grouped.a.map((x) => x.v), [1, 3]);
  assert.equal(grouped.b.length, 1);
});
`,
      },
    },
  ];
}
