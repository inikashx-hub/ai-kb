export const DEFAULT_READ_PAGE_LINES = 120;
export const MAX_READ_PAGE_LINES = 250;

export function normalizeWorkspacePath(raw = '') {
  return String(raw || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
}

export function createWorkspaceSnapshot(files = []) {
  return {
    files: Array.isArray(files)
      ? files.map(f => normalizeWorkspacePath(typeof f === 'string' ? f : f?.path)).filter(Boolean)
      : [],
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Windowed, line-numbered reader for agent read_file calls (SWE-agent ACI).
 * Defaults to a 120-line page instead of dumping whole files.
 */
export function readFileWindow(content = '', options = {}) {
  const pathLabel = normalizeWorkspacePath(options?.path || '');
  const raw = String(content ?? '').replace(/\r\n/g, '\n');

  if (raw.length === 0) {
    const label = pathLabel || 'file';
    return {
      path: pathLabel,
      totalLines: 0,
      startLine: 0,
      endLine: 0,
      pageLines: 0,
      truncated: false,
      hasMoreBefore: false,
      hasMoreAfter: false,
      nextStartLine: null,
      rawSlice: '',
      numberedContent: '',
      output: `(empty file: ${label} — 0 lines)`,
    };
  }

  const allLines = raw.split('\n');
  const totalLines = allLines.length;
  const reqStart = Number(options?.startLine);
  const startLine = Number.isFinite(reqStart) && reqStart >= 1
    ? Math.min(Math.floor(reqStart), totalLines)
    : 1;

  const rawPage = Number(options?.pageLines);
  const pageSize = Number.isFinite(rawPage) && rawPage >= 1
    ? Math.min(Math.floor(rawPage), MAX_READ_PAGE_LINES)
    : DEFAULT_READ_PAGE_LINES;

  const reqEnd = Number(options?.endLine);
  const uncappedEnd = Number.isFinite(reqEnd) && reqEnd >= startLine
    ? Math.min(Math.floor(reqEnd), startLine + MAX_READ_PAGE_LINES - 1)
    : startLine + pageSize - 1;
  const endLine = Math.min(totalLines, uncappedEnd);

  const slice = allLines.slice(startLine - 1, endLine);
  const width = Math.max(3, String(endLine).length);
  const numberedContent = slice
    .map((line, idx) => `${String(startLine + idx).padStart(width, ' ')}| ${line}`)
    .join('\n');

  const hasMoreBefore = startLine > 1;
  const hasMoreAfter = endLine < totalLines;
  const truncated = hasMoreBefore || hasMoreAfter;
  const nextStartLine = hasMoreAfter ? endLine + 1 : null;

  const header = pathLabel
    ? `[${pathLabel} lines ${startLine}-${endLine} of ${totalLines}]`
    : `[lines ${startLine}-${endLine} of ${totalLines}]`;
  const hints = [];
  if (hasMoreBefore) hints.push(`earlier lines: startLine=1`);
  if (hasMoreAfter) hints.push(`more lines: startLine=${nextStartLine}, endLine=${Math.min(totalLines, nextStartLine + pageSize - 1)}`);
  const footer = hints.length ? `\n... (${hints.join('; ')})` : '';

  return {
    path: pathLabel,
    totalLines,
    startLine,
    endLine,
    pageLines: slice.length,
    truncated,
    hasMoreBefore,
    hasMoreAfter,
    nextStartLine,
    rawSlice: slice.join('\n'),
    numberedContent,
    output: `${header}\n${numberedContent}${footer}`,
  };
}

/**
 * Compact search_files formatter: defaults to file-path list + hit counts.
 * Expands line snippets only when includeSnippets is explicitly true.
 */
export function summarizeSearchHits(matches = [], options = {}) {
  const list = Array.isArray(matches) ? matches : [];
  const pattern = String(options?.pattern || '').trim();
  const includeSnippets = Boolean(options?.includeSnippets);
  const maxFiles = Math.max(1, Math.min(200, Number(options?.maxFiles) || 50));
  const maxSnippetsPerFile = Math.max(1, Math.min(20, Number(options?.maxSnippetsPerFile) || 3));

  if (list.length === 0) {
    const label = pattern ? ` for "${pattern}"` : '';
    return {
      totalMatches: 0,
      fileCount: 0,
      includeSnippets,
      files: [],
      truncated: false,
      output: `OK: search_files found 0 matches${label}.`,
    };
  }

  const byFile = new Map();
  for (const hit of list) {
    const rel = normalizeWorkspacePath(hit?.path || '');
    if (!rel) continue;
    let bucket = byFile.get(rel);
    if (!bucket) {
      bucket = { path: rel, hitCount: 0, lines: [], snippets: [] };
      byFile.set(rel, bucket);
    }
    bucket.hitCount += 1;
    const lineNo = Number(hit?.line) || 0;
    if (lineNo > 0 && bucket.lines.length < 12 && !bucket.lines.includes(lineNo)) {
      bucket.lines.push(lineNo);
    }
    if (includeSnippets && bucket.snippets.length < maxSnippetsPerFile) {
      bucket.snippets.push({
        line: lineNo,
        text: String(hit?.text || '').trim().slice(0, 180),
      });
    }
  }

  const allFiles = Array.from(byFile.values()).sort(
    (a, b) => b.hitCount - a.hitCount || a.path.localeCompare(b.path)
  );
  const truncated = allFiles.length > maxFiles;
  const files = allFiles.slice(0, maxFiles);

  const lines = [];
  const label = pattern ? ` for "${pattern}"` : '';
  lines.push(`${list.length} match(es) across ${allFiles.length} file(s)${label}:`);
  for (const f of files) {
    const lineHint = f.lines.length ? ` (lines ${f.lines.slice(0, 6).join(', ')}${f.hitCount > 6 ? ', ...' : ''})` : '';
    lines.push(`- ${f.path}: ${f.hitCount} hit(s)${lineHint}`);
    if (includeSnippets) {
      for (const s of f.snippets) {
        lines.push(`    ${s.line}| ${s.text}`);
      }
    }
  }
  if (truncated) {
    lines.push(`... (${allFiles.length - maxFiles} more file(s) omitted; narrow glob or pattern)`);
  } else if (!includeSnippets) {
    lines.push('(pass includeSnippets: true to expand matching lines)');
  }

  return {
    totalMatches: list.length,
    fileCount: allFiles.length,
    includeSnippets,
    files: files.map(f => ({
      path: f.path,
      hitCount: f.hitCount,
      lines: f.lines,
      ...(includeSnippets ? { snippets: f.snippets } : {}),
    })),
    truncated,
    output: lines.join('\n'),
  };
}

/**
 * Search plain workspace files map ({ [path]: content }) with regex or literal pattern.
 */
export function searchWorkspaceFiles(files = {}, options = {}) {
  const pattern = String(options?.pattern || '').trim();
  if (!pattern) {
    return {
      ok: false,
      error: 'Search pattern is required.',
      totalMatches: 0,
      fileCount: 0,
      files: [],
      output: 'ERROR: search_files requires a non-empty pattern.',
    };
  }
  const caseInsensitive = Boolean(options?.caseInsensitive);
  const flags = caseInsensitive ? 'i' : '';
  let rx;
  try {
    rx = new RegExp(pattern, flags);
  } catch {
    rx = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
  }

  const hits = [];
  const entries = files instanceof Map ? Array.from(files.entries()) : Object.entries(files || {});
  const maxRawHits = Math.max(10, Math.min(1000, Number(options?.maxRawHits) || 400));

  for (const [rawPath, rawContent] of entries) {
    const rel = normalizeWorkspacePath(rawPath);
    if (!rel) continue;
    const text = String(rawContent ?? '');
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      if (rx.test(lines[i])) {
        hits.push({ path: rel, line: i + 1, text: lines[i] });
        if (hits.length >= maxRawHits) break;
      }
    }
    if (hits.length >= maxRawHits) break;
  }

  const summary = summarizeSearchHits(hits, {
    pattern,
    includeSnippets: Boolean(options?.includeSnippets),
    maxFiles: options?.maxFiles,
    maxSnippetsPerFile: options?.maxSnippetsPerFile,
  });

  return { ok: true, ...summary };
}

/**
 * Pure exact-match edit helper. Fails clearly if oldText is missing or ambiguous.
 */
export function applyExactEdit(content = '', oldText = '', newText = '', options = {}) {
  const before = String(content ?? '').replace(/\r\n/g, '\n');
  const search = String(oldText ?? '').replace(/\r\n/g, '\n');
  const replace = String(newText ?? '').replace(/\r\n/g, '\n');
  const replaceAll = Boolean(options?.replaceAll);

  if (!search) {
    return { ok: false, before, after: before, count: 0, error: 'oldText must be non-empty.' };
  }

  let count = 0;
  let idx = before.indexOf(search);
  while (idx !== -1) {
    count += 1;
    idx = before.indexOf(search, idx + search.length);
  }

  if (count === 0) {
    return {
      ok: false,
      before,
      after: before,
      count: 0,
      error: 'oldText not found. Re-read the target line range with read_file to match exact text and whitespace.',
    };
  }
  if (count > 1 && !replaceAll) {
    return {
      ok: false,
      before,
      after: before,
      count,
      error: `oldText matched ${count} locations. Include more surrounding lines or pass replaceAll: true.`,
    };
  }

  const after = replaceAll
    ? before.split(search).join(replace)
    : before.replace(search, () => replace);

  return { ok: true, before, after, count, error: '' };
}

function getFileExt(filePath = '') {
  const clean = normalizeWorkspacePath(filePath).toLowerCase();
  const dot = clean.lastIndexOf('.');
  return dot >= 0 ? clean.slice(dot) : '';
}

function indexToLineCol(src, idx) {
  const clamped = Math.max(0, Math.min(src.length, idx));
  let line = 1;
  let lastNl = -1;
  for (let i = 0; i < clamped; i += 1) {
    if (src.charCodeAt(i) === 10) {
      line += 1;
      lastNl = i;
    }
  }
  return { line, col: clamped - lastNl };
}

const REGEX_PREV_KEYWORDS = new Set([
  'return', 'throw', 'case', 'in', 'of', 'typeof', 'void', 'delete', 'new', 'await', 'yield', 'else',
]);

function scanJsLikeSyntax(src) {
  const diagnostics = [];
  const stack = [];
  const templateBraceDepths = [];
  const openers = { '(': ')', '[': ']', '{': '}' };
  const closers = { ')': '(', ']': '[', '}': '{' };

  let i = 0;
  let line = 1;
  let col = 1;
  let prevNonWs = '';
  let prevIdent = '';
  let canStartRegex = true;

  const advance = (count = 1) => {
    for (let k = 0; k < count; k += 1) {
      if (src[i] === '\n') {
        line += 1;
        col = 1;
      } else {
        col += 1;
      }
      i += 1;
    }
  };

  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      advance(1);
      continue;
    }

    // Line comment
    if (ch === '/' && next === '/') {
      advance(2);
      while (i < src.length && src[i] !== '\n') advance(1);
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      const startLine = line;
      const startCol = col;
      advance(2);
      let closed = false;
      while (i < src.length) {
        if (src[i] === '*' && src[i + 1] === '/') {
          advance(2);
          closed = true;
          break;
        }
        advance(1);
      }
      if (!closed) {
        diagnostics.push({
          severity: 'error',
          line: startLine,
          col: startCol,
          code: 'unclosed-comment',
          message: 'Unclosed block comment /* ... */.',
        });
      }
      continue;
    }

    // Single or double quoted string
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const startLine = line;
      const startCol = col;
      advance(1);
      let closed = false;
      while (i < src.length) {
        const c = src[i];
        if (c === '\\') {
          advance(Math.min(2, src.length - i));
          continue;
        }
        if (c === quote) {
          advance(1);
          closed = true;
          break;
        }
        if (c === '\n') break;
        advance(1);
      }
      if (!closed) {
        diagnostics.push({
          severity: 'error',
          line: startLine,
          col: startCol,
          code: 'unclosed-string',
          message: `Unclosed ${quote === '"' ? 'double' : 'single'}-quoted string literal.`,
        });
        break;
      }
      prevNonWs = quote;
      prevIdent = '';
      canStartRegex = false;
      continue;
    }

    // Template literal (supports nested ${ ... })
    if (ch === '`') {
      const startLine = line;
      const startCol = col;
      advance(1);
      let closed = false;
      while (i < src.length) {
        const c = src[i];
        if (c === '\\') {
          advance(Math.min(2, src.length - i));
          continue;
        }
        if (c === '$' && src[i + 1] === '{') {
          stack.push({ ch: '{', line, col, isTemplateExpr: true });
          templateBraceDepths.push(stack.length);
          advance(2);
          canStartRegex = true;
          prevNonWs = '{';
          prevIdent = '';
          closed = true; // resumes when matching } closes
          break;
        }
        if (c === '`') {
          advance(1);
          closed = true;
          prevNonWs = '`';
          prevIdent = '';
          canStartRegex = false;
          break;
        }
        advance(1);
      }
      if (!closed) {
        diagnostics.push({
          severity: 'error',
          line: startLine,
          col: startCol,
          code: 'unclosed-template',
          message: 'Unclosed template literal backtick (`).',
        });
        break;
      }
      continue;
    }

    // Regex literal heuristic (avoids misreading regex quotes/braces as syntax errors)
    if (ch === '/' && canStartRegex) {
      let j = i + 1;
      let inClass = false;
      let foundEnd = false;
      while (j < src.length) {
        const rc = src[j];
        if (rc === '\\') {
          j += 2;
          continue;
        }
        if (rc === '\n') break;
        if (rc === '[') inClass = true;
        else if (rc === ']') inClass = false;
        else if (rc === '/' && !inClass) {
          foundEnd = true;
          break;
        }
        j += 1;
      }
      if (foundEnd) {
        advance(j - i + 1);
        while (i < src.length && /[a-z]/i.test(src[i])) advance(1);
        prevNonWs = '/';
        prevIdent = '';
        canStartRegex = false;
        continue;
      }
    }

    // Opening delimiters
    if (openers[ch]) {
      stack.push({ ch, line, col, isTemplateExpr: false });
      advance(1);
      prevNonWs = ch;
      prevIdent = '';
      canStartRegex = true;
      continue;
    }

    // Closing delimiters
    if (closers[ch]) {
      const top = stack.pop();
      if (!top) {
        diagnostics.push({
          severity: 'error',
          line,
          col,
          code: 'unexpected-closer',
          message: `Unexpected closing "${ch}" with no matching opening "${closers[ch]}".`,
        });
        advance(1);
        continue;
      }
      if (openers[top.ch] !== ch) {
        diagnostics.push({
          severity: 'error',
          line,
          col,
          code: 'mismatched-delimiter',
          message: `Mismatched delimiter: expected "${openers[top.ch]}" (opened at ${top.line}:${top.col}), found "${ch}".`,
        });
        advance(1);
        continue;
      }
      if (ch === '}' && top.isTemplateExpr && templateBraceDepths.length) {
        templateBraceDepths.pop();
        const tplLine = line;
        const tplCol = col;
        advance(1);
        // Resume scanning template literal text after `${...}`
        let closedTpl = false;
        while (i < src.length) {
          const c = src[i];
          if (c === '\\') {
            advance(Math.min(2, src.length - i));
            continue;
          }
          if (c === '$' && src[i + 1] === '{') {
            stack.push({ ch: '{', line, col, isTemplateExpr: true });
            templateBraceDepths.push(stack.length);
            advance(2);
            canStartRegex = true;
            prevNonWs = '{';
            prevIdent = '';
            closedTpl = true;
            break;
          }
          if (c === '`') {
            advance(1);
            closedTpl = true;
            prevNonWs = '`';
            prevIdent = '';
            canStartRegex = false;
            break;
          }
          advance(1);
        }
        if (!closedTpl) {
          diagnostics.push({
            severity: 'error',
            line: tplLine,
            col: tplCol,
            code: 'unclosed-template',
            message: 'Unclosed template literal after interpolation expression.',
          });
          break;
        }
        continue;
      }

      advance(1);
      prevNonWs = ch;
      prevIdent = '';
      canStartRegex = ch === '}';
      continue;
    }

    // Identifiers / keywords
    if (/[A-Za-z_$]/.test(ch)) {
      let ident = '';
      while (i < src.length && /[A-Za-z0-9_$]/.test(src[i])) {
        ident += src[i];
        advance(1);
      }
      prevIdent = ident;
      prevNonWs = ident[ident.length - 1];
      canStartRegex = REGEX_PREV_KEYWORDS.has(ident);
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      while (i < src.length && /[0-9._xXbBoOa-fA-Fn]/.test(src[i])) advance(1);
      prevIdent = '';
      prevNonWs = '0';
      canStartRegex = false;
      continue;
    }

    // Operators / punctuation
    prevNonWs = ch;
    prevIdent = '';
    canStartRegex = /[=(,;:!?&|^~+\-*%<>]/.test(ch);
    advance(1);
  }

  for (const unclosed of stack) {
    diagnostics.push({
      severity: 'error',
      line: unclosed.line,
      col: unclosed.col,
      code: 'unclosed-delimiter',
      message: unclosed.isTemplateExpr
        ? 'Unclosed template interpolation "${".'
        : `Unclosed "${unclosed.ch}" (missing "${openers[unclosed.ch]}").`,
    });
  }

  return diagnostics;
}

function scanCssSyntax(src) {
  const diagnostics = [];
  const stack = [];
  let i = 0;
  let line = 1;
  let col = 1;
  const advance = (n = 1) => {
    for (let k = 0; k < n; k += 1) {
      if (src[i] === '\n') { line += 1; col = 1; } else col += 1;
      i += 1;
    }
  };
  while (i < src.length) {
    const ch = src[i];
    if (ch === '/' && src[i + 1] === '*') {
      const sl = line;
      const sc = col;
      advance(2);
      let closed = false;
      while (i < src.length) {
        if (src[i] === '*' && src[i + 1] === '/') { advance(2); closed = true; break; }
        advance(1);
      }
      if (!closed) {
        diagnostics.push({ severity: 'error', line: sl, col: sc, code: 'unclosed-comment', message: 'Unclosed CSS comment /* ... */.' });
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      const sl = line;
      const sc = col;
      advance(1);
      let closed = false;
      while (i < src.length) {
        if (src[i] === '\\') { advance(Math.min(2, src.length - i)); continue; }
        if (src[i] === q) { advance(1); closed = true; break; }
        if (src[i] === '\n') break;
        advance(1);
      }
      if (!closed) {
        diagnostics.push({ severity: 'error', line: sl, col: sc, code: 'unclosed-string', message: 'Unclosed CSS string literal.' });
        break;
      }
      continue;
    }
    if (ch === '{') { stack.push({ line, col }); advance(1); continue; }
    if (ch === '}') {
      if (!stack.length) {
        diagnostics.push({ severity: 'error', line, col, code: 'unexpected-brace', message: 'Unexpected closing "}" in CSS.' });
      } else {
        stack.pop();
      }
      advance(1);
      continue;
    }
    advance(1);
  }
  for (const unclosed of stack) {
    diagnostics.push({ severity: 'error', line: unclosed.line, col: unclosed.col, code: 'unclosed-brace', message: 'Unclosed "{" block in CSS.' });
  }
  return diagnostics;
}

function scanHtmlSyntax(src) {
  const diagnostics = [];
  for (const tag of ['script', 'style']) {
    const openRe = new RegExp(`<${tag}\\b[^>]*>`, 'gi');
    const closeRe = new RegExp(`</${tag}\\s*>`, 'gi');
    const opens = src.match(openRe) || [];
    const closes = src.match(closeRe) || [];
    if (opens.length > closes.length) {
      const idx = src.toLowerCase().lastIndexOf(`<${tag}`);
      const pos = indexToLineCol(src, Math.max(0, idx));
      diagnostics.push({
        severity: 'error',
        line: pos.line,
        col: pos.col,
        code: `unclosed-${tag}`,
        message: `Unclosed <${tag}> tag (${opens.length} opened, ${closes.length} closed).`,
      });
    }
  }
  return diagnostics;
}

/**
 * Pure, zero-eval static syntax diagnostics gate for JS/TS/JSX/TSX/MJS/CJS, JSON, CSS, and HTML.
 * Run before saving or accepting edit_file/write_file changes so the agent self-corrects in-place.
 */
export function runStaticDiagnostics(content = '', filePath = '') {
  const cleanPath = normalizeWorkspacePath(filePath);
  const ext = getFileExt(cleanPath);
  const src = String(content ?? '').replace(/\r\n/g, '\n');
  let diagnostics = [];

  if (ext === '.json') {
    if (!src.trim()) {
      diagnostics.push({ severity: 'error', line: 1, col: 1, code: 'empty-json', message: 'JSON file cannot be empty.' });
    } else {
      try {
        JSON.parse(src);
      } catch (err) {
        const msg = String(err?.message || 'Invalid JSON syntax');
        const posMatch = msg.match(/position\s+(\d+)/i);
        const pos = posMatch ? indexToLineCol(src, Number(posMatch[1])) : { line: 1, col: 1 };
        diagnostics.push({ severity: 'error', line: pos.line, col: pos.col, code: 'json-syntax', message: msg });
      }
    }
  } else if (ext === '.css') {
    diagnostics = scanCssSyntax(src);
  } else if (ext === '.html' || ext === '.htm') {
    diagnostics = scanHtmlSyntax(src);
  } else if (['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx'].includes(ext) || !ext) {
    diagnostics = scanJsLikeSyntax(src);
  }

  const errorCount = diagnostics.filter(d => d.severity === 'error').length;
  const warningCount = diagnostics.filter(d => d.severity === 'warning').length;
  const ok = errorCount === 0;
  const label = cleanPath || 'file';
  const summary = ok
    ? `OK: static diagnostics passed for ${label} (0 errors${warningCount ? `, ${warningCount} warning(s)` : ''}).`
    : `Diagnostics failed for ${label}: ${errorCount} error(s) — ${diagnostics
        .filter(d => d.severity === 'error')
        .slice(0, 5)
        .map(d => `line ${d.line}:${d.col} ${d.message}`)
        .join('; ')}`;

  return { ok, path: cleanPath, errorCount, warningCount, diagnostics, summary };
}

/**
 * Lightweight line diff for browser-safe `run_command("diff")` and edit previews.
 */
export function computeLineDiff(beforeText = '', afterText = '', filePath = '') {
  const label = normalizeWorkspacePath(filePath) || 'file';
  const beforeLines = String(beforeText ?? '').replace(/\r\n/g, '\n').split('\n');
  const afterLines = String(afterText ?? '').replace(/\r\n/g, '\n').split('\n');
  if (beforeText === afterText) {
    return { changed: false, additions: 0, deletions: 0, diff: '' };
  }

  let prefix = 0;
  while (prefix < beforeLines.length && prefix < afterLines.length && beforeLines[prefix] === afterLines[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < beforeLines.length - prefix &&
    suffix < afterLines.length - prefix &&
    beforeLines[beforeLines.length - 1 - suffix] === afterLines[afterLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const delSlice = beforeLines.slice(prefix, beforeLines.length - suffix);
  const addSlice = afterLines.slice(prefix, afterLines.length - suffix);
  const ctxBefore = beforeLines.slice(Math.max(0, prefix - 2), prefix);
  const ctxAfter = afterLines.slice(beforeLines.length - suffix, Math.min(beforeLines.length, beforeLines.length - suffix + 2));

  const lines = [
    `--- a/${label}`,
    `+++ b/${label}`,
    `@@ -${Math.max(1, prefix + 1)},${delSlice.length} +${Math.max(1, prefix + 1)},${addSlice.length} @@`,
    ...ctxBefore.map(l => ` ${l}`),
    ...delSlice.map(l => `-${l}`),
    ...addSlice.map(l => `+${l}`),
    ...ctxAfter.map(l => ` ${l}`),
  ];

  return {
    changed: true,
    additions: addSlice.length,
    deletions: delSlice.length,
    diff: lines.join('\n'),
  };
}
