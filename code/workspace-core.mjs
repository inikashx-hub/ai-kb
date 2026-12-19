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

export const SHORT_FILE_WRITE_THRESHOLD_LINES = 120;
export const HIGH_CHURN_WRITE_THRESHOLD_RATIO = 0.4;

export const ADAPTIVE_EDIT_SYSTEM_RULE = [
  'Adaptive editing policy:',
  '- Prefer write_file when a file is short (< 120 lines) or >40% of the file is changing.',
  '- Prefer edit_file (oldText/newText) for larger files with localized changes.',
  '- For JS/TS functions or classes in larger files, you may pass symbol (e.g., "replace function routeRequest") instead of counting line offsets.',
].join('\n');

/**
 * Recommends `write_file` for short (< 120 lines) or high-churn (>40% changed) files,
 * and `edit_file` (optionally symbol-anchored) for larger localized edits.
 */
export function recommendEditFormat(options = {}) {
  const lineCount = Math.max(0, Number(options?.lineCount) || 0);
  const changedLines = Math.max(0, Number(options?.changedLines) || 0);
  const rawRatio = Number(options?.changedRatio);
  const changedRatio = Number.isFinite(rawRatio)
    ? rawRatio
    : (lineCount > 0 ? changedLines / lineCount : 1);
  const hasSymbol = Boolean(options?.hasSymbol);

  if (lineCount === 0 || lineCount < SHORT_FILE_WRITE_THRESHOLD_LINES) {
    return {
      format: 'write_file',
      reason: `Short file (${lineCount} lines < ${SHORT_FILE_WRITE_THRESHOLD_LINES}); write_file is simpler and less error-prone.`,
      lineCount,
      changedRatio,
    };
  }
  if (changedRatio > HIGH_CHURN_WRITE_THRESHOLD_RATIO) {
    return {
      format: 'write_file',
      reason: `High churn (${Math.round(changedRatio * 100)}% > ${Math.round(HIGH_CHURN_WRITE_THRESHOLD_RATIO * 100)}%); write_file avoids brittle multi-hunk patches.`,
      lineCount,
      changedRatio,
    };
  }
  if (hasSymbol) {
    return {
      format: 'edit_file',
      strategy: 'symbol',
      reason: `Large file (${lineCount} lines) with localized change; use symbol-anchored edit_file to avoid line-offset drift.`,
      lineCount,
      changedRatio,
    };
  }
  return {
    format: 'edit_file',
    strategy: 'exact',
    reason: `Large file (${lineCount} lines) with localized change (${Math.round(changedRatio * 100)}%); prefer edit_file.`,
    lineCount,
    changedRatio,
  };
}

function normalizeLineWhitespace(line = '') {
  return String(line).replace(/[ \t]+/g, ' ').trim();
}

function findWhitespaceNormalizedRanges(beforeText, searchText) {
  const beforeLines = beforeText.split('\n');
  const searchLines = searchText.split('\n');
  // Strip outer blank-only lines from search only if multi-line and they match nothing? Keep exact line count.
  const normSearch = searchLines.map(normalizeLineWhitespace);
  const nonEmptyCount = normSearch.filter(Boolean).length;
  if (nonEmptyCount === 0 || searchLines.length > beforeLines.length) {
    return [];
  }

  // Build line start offsets in beforeText for exact index slicing.
  const lineStarts = [];
  let cursor = 0;
  for (let i = 0; i < beforeLines.length; i += 1) {
    lineStarts.push(cursor);
    cursor += beforeLines[i].length + 1;
  }

  const matches = [];
  const limit = beforeLines.length - searchLines.length;
  for (let start = 0; start <= limit; start += 1) {
    let ok = true;
    for (let offset = 0; offset < searchLines.length; offset += 1) {
      if (normalizeLineWhitespace(beforeLines[start + offset]) !== normSearch[offset]) {
        ok = false;
        break;
      }
    }
    if (ok) {
      const startIdx = lineStarts[start];
      const endLine = start + searchLines.length - 1;
      const endIdx = lineStarts[endLine] + beforeLines[endLine].length;
      matches.push({ startLine: start + 1, endLine: endLine + 1, startIdx, endIdx });
    }
  }
  return matches;
}

/**
 * Pure exact-match edit helper with a safe, unique whitespace-normalized fallback.
 * - Tries exact match first (`matchMode: 'exact'`).
 * - Only when exact match returns 0 hits, falls back to whitespace-normalized line matching
 *   if and only if the normalized block matches exactly 1 unique location (`matchMode: 'whitespace-normalized'`).
 */
export function applyExactEdit(content = '', oldText = '', newText = '', options = {}) {
  const before = String(content ?? '').replace(/\r\n/g, '\n');
  const search = String(oldText ?? '').replace(/\r\n/g, '\n');
  const replace = String(newText ?? '').replace(/\r\n/g, '\n');
  const replaceAll = Boolean(options?.replaceAll);
  const allowWhitespaceFallback = options?.allowWhitespaceFallback !== false;

  if (!search) {
    return { ok: false, before, after: before, count: 0, matchMode: 'none', error: 'oldText must be non-empty.' };
  }

  let count = 0;
  let idx = before.indexOf(search);
  while (idx !== -1) {
    count += 1;
    idx = before.indexOf(search, idx + search.length);
  }

  if (count === 1 || (count > 1 && replaceAll)) {
    const after = replaceAll
      ? before.split(search).join(replace)
      : before.replace(search, () => replace);
    return { ok: true, before, after, count, matchMode: 'exact', error: '' };
  }

  if (count > 1) {
    return {
      ok: false,
      before,
      after: before,
      count,
      matchMode: 'exact',
      error: `oldText matched ${count} locations. Include more surrounding lines or pass replaceAll: true.`,
    };
  }

  // Fallback: whitespace-normalized line-block match (only when unique)
  if (allowWhitespaceFallback) {
    const normMatches = findWhitespaceNormalizedRanges(before, search);
    if (normMatches.length === 1) {
      const m = normMatches[0];
      const after = before.slice(0, m.startIdx) + replace + before.slice(m.endIdx);
      return {
        ok: true,
        before,
        after,
        count: 1,
        matchMode: 'whitespace-normalized',
        startLine: m.startLine,
        endLine: m.endLine,
        error: '',
      };
    }
    if (normMatches.length > 1) {
      return {
        ok: false,
        before,
        after: before,
        count: normMatches.length,
        matchMode: 'whitespace-normalized',
        error: `oldText not found exactly, and whitespace-normalized fallback matched ${normMatches.length} ambiguous locations. Include more surrounding lines.`,
      };
    }
  }

  return {
    ok: false,
    before,
    after: before,
    count: 0,
    matchMode: 'none',
    error: 'oldText not found. Re-read the target line range with read_file or pass a symbol target (e.g. "replace function name").',
  };
}

/**
 * Parses optional structure-aware symbol headers such as:
 * - "replace function routeRequest"
 * - "replace async function fetchData"
 * - "replace class Router"
 * - "replace const handler"
 * - "routeRequest"
 */
export function parseSymbolHeader(rawSpec = '') {
  const raw = String(rawSpec || '').trim();
  if (!raw) return null;
  const headerMatch = raw.match(
    /^(?:replace|edit|update|symbol\s*:)?\s*(?:(async\s+function|function|class|const|let|var|method)\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*$/i
  );
  if (!headerMatch) return null;
  const kind = headerMatch[1] ? headerMatch[1].toLowerCase().replace(/\s+/g, ' ') : '';
  const name = headerMatch[2];
  return { raw, kind, name };
}

function findMatchingCloseBrace(src, openBraceIdx) {
  let depth = 0;
  let i = openBraceIdx;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      i += 1;
      while (i < src.length) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === q) { i += 1; break; }
        i += 1;
      }
      continue;
    }
    if (ch === '`') {
      i += 1;
      while (i < src.length) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === '`') { i += 1; break; }
        if (src[i] === '$' && src[i + 1] === '{') {
          const innerClose = findMatchingCloseBrace(src, i + 1);
          if (innerClose < 0) return -1;
          i = innerClose + 1;
          continue;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '{') {
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
      i += 1;
      continue;
    }
    i += 1;
  }
  return -1;
}

/**
 * Lightweight brace-matched JS/TS symbol lookup for function, class, and arrow-function const/let/var blocks.
 */
export function findSymbolBlock(content = '', symbolSpec = '') {
  const src = String(content ?? '').replace(/\r\n/g, '\n');
  const parsed = typeof symbolSpec === 'string' ? parseSymbolHeader(symbolSpec) : symbolSpec;
  if (!parsed || !parsed.name) {
    return { ok: false, found: false, matches: [], error: `Invalid symbol specification "${String(symbolSpec || '')}".` };
  }

  const esc = parsed.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const declRe = new RegExp(
    `(?:^|\\n)([ \\t]*(?:export\\s+(?:default\\s+)?)?(?:(async\\s+function|function|class|const|let|var)\\s+${esc}\\b[^\\n{]*))`,
    'g'
  );

  const matches = [];
  let m;
  while ((m = declRe.exec(src)) !== null) {
    const leadingNl = m[0].startsWith('\n') ? 1 : 0;
    const startIdx = m.index + leadingNl;
    const foundKind = m[2].toLowerCase().replace(/\s+/g, ' ');
    if (parsed.kind) {
      const wantBase = parsed.kind.replace(/^async\s+/, '');
      const gotBase = foundKind.replace(/^async\s+/, '');
      if (wantBase !== 'method' && wantBase !== gotBase) continue;
    }

    const openBraceIdx = src.indexOf('{', startIdx);
    if (openBraceIdx === -1) continue;
    const between = src.slice(startIdx, openBraceIdx);
    // Avoid jumping across unrelated statements for non-brace declarations.
    if (/;/.test(between)) continue;

    const closeBraceIdx = findMatchingCloseBrace(src, openBraceIdx);
    if (closeBraceIdx === -1) continue;
    let endIdx = closeBraceIdx + 1;
    if (src[endIdx] === ';') endIdx += 1;

    const startLine = src.slice(0, startIdx).split('\n').length;
    const endLine = src.slice(0, endIdx).split('\n').length;
    matches.push({
      name: parsed.name,
      kind: foundKind,
      startIdx,
      endIdx,
      startLine,
      endLine,
      blockText: src.slice(startIdx, endIdx),
    });
  }

  if (matches.length === 0) {
    return { ok: false, found: false, matches: [], error: `Symbol "${parsed.name}" not found.` };
  }
  if (matches.length > 1) {
    return {
      ok: false,
      found: false,
      matches,
      error: `Symbol "${parsed.name}" matched ${matches.length} declarations. Specify kind (function/class/const) or use oldText.`,
    };
  }
  return { ok: true, found: true, ...matches[0], matches };
}

/**
 * Replaces a matched JS/TS symbol block directly without line-number counting.
 */
export function applySymbolEdit(content = '', symbolSpec = '', newCode = '') {
  const before = String(content ?? '').replace(/\r\n/g, '\n');
  const replacement = String(newCode ?? '').replace(/\r\n/g, '\n');
  if (!replacement.trim()) {
    return { ok: false, before, after: before, count: 0, matchMode: 'symbol', error: 'newText must be non-empty for symbol replacement.' };
  }
  const sym = findSymbolBlock(before, symbolSpec);
  if (!sym.ok) {
    return { ok: false, before, after: before, count: sym.matches.length, matchMode: 'symbol', error: sym.error };
  }
  const after = before.slice(0, sym.startIdx) + replacement + before.slice(sym.endIdx);
  return {
    ok: true,
    before,
    after,
    count: 1,
    matchMode: 'symbol',
    symbol: { name: sym.name, kind: sym.kind, startLine: sym.startLine, endLine: sym.endLine },
    startLine: sym.startLine,
    endLine: sym.endLine,
    error: '',
  };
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

// ---------------------------------------------------------------------------
// Step 8: Zero-Cost Live Preview Self-Verification
// Papers: arXiv:2603.20358 (DOM Accessibility Tree Extraction),
//         arXiv:2609.33646 (Probe to Act)
// ---------------------------------------------------------------------------

export const PREVIEW_BRIDGE_SOURCE = '__aikb_preview_probe__';
const PREVIEW_RELEVANT_EXT_RE = /\.(?:html|htm|css|js|mjs|jsx|ts|tsx)$/i;

/**
 * Probe-to-Act trigger predicate: only probe preview on demand after web UI file edits.
 */
export function shouldAutoProbePreview(filePath = '') {
  const clean = normalizeWorkspacePath(filePath);
  return Boolean(clean && PREVIEW_RELEVANT_EXT_RE.test(clean));
}

function toFilesMap(filesInput) {
  if (filesInput instanceof Map) {
    const m = new Map();
    for (const [k, v] of filesInput.entries()) {
      const rel = normalizeWorkspacePath(k);
      if (rel) m.set(rel, String(v ?? ''));
    }
    return m;
  }
  const m = new Map();
  if (filesInput && typeof filesInput === 'object') {
    for (const [k, v] of Object.entries(filesInput)) {
      const rel = normalizeWorkspacePath(k);
      if (rel) m.set(rel, String(v ?? ''));
    }
  }
  return m;
}

function escapeScriptClose(src = '') {
  return String(src ?? '').replace(/<\/(script)/gi, '<\\/$1');
}

function escapeStyleClose(src = '') {
  return String(src ?? '').replace(/<\/(style)/gi, '<\\/$1');
}

function resolveRelativeAssetPath(entryPath, rawHref) {
  const clean = String(rawHref || '').trim().split(/[?#]/)[0];
  if (!clean || /^(?:https?:|data:|blob:|\/\/)/i.test(clean)) return '';
  const baseDir = entryPath.includes('/') ? entryPath.slice(0, entryPath.lastIndexOf('/')) : '';
  const combined = clean.startsWith('/') ? clean.slice(1) : (baseDir ? `${baseDir}/${clean}` : clean);
  const parts = combined.split('/');
  const out = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return normalizeWorkspacePath(out.join('/'));
}

function buildProbeBridgeScript(nonce, maxNodes = 80) {
  const safeNonce = JSON.stringify(String(nonce || 'probe-0'));
  const safeMax = Math.max(10, Math.min(200, Math.floor(Number(maxNodes) || 80)));
  return `(function () {
  var SOURCE = ${JSON.stringify(PREVIEW_BRIDGE_SOURCE)};
  var NONCE = ${safeNonce};
  var MAX_NODES = ${safeMax};
  var consoleErrors = [];
  var uncaughtErrors = [];

  function pushLimited(arr, msg) {
    var text = String(msg == null ? '' : msg).replace(/\\s+/g, ' ').trim().slice(0, 240);
    if (!text) return;
    if (arr.length < 25) arr.push(text);
  }

  var origError = console.error;
  console.error = function () {
    try {
      var parts = [];
      for (var i = 0; i < arguments.length; i++) {
        var a = arguments[i];
        parts.push(a && a.message ? a.message : (typeof a === 'object' ? JSON.stringify(a) : String(a)));
      }
      pushLimited(consoleErrors, parts.join(' '));
    } catch (_) {}
    if (typeof origError === 'function') {
      try { origError.apply(console, arguments); } catch (_) {}
    }
  };

  window.addEventListener('error', function (ev) {
    var loc = ev && ev.filename ? ' (' + ev.filename + ':' + (ev.lineno || 0) + ')' : '';
    pushLimited(uncaughtErrors, ((ev && ev.message) || 'Uncaught error') + loc);
  });

  window.addEventListener('unhandledrejection', function (ev) {
    var reason = ev && ev.reason;
    var msg = reason && reason.message ? reason.message : String(reason || 'Unhandled promise rejection');
    pushLimited(uncaughtErrors, 'UnhandledRejection: ' + msg);
  });

  function inferRole(el) {
    var explicit = el.getAttribute && el.getAttribute('role');
    if (explicit) return explicit.trim().toLowerCase();
    var tag = (el.tagName || '').toLowerCase();
    if (tag === 'button') return 'button';
    if (tag === 'a' && el.hasAttribute('href')) return 'link';
    if (tag === 'input') {
      var t = (el.getAttribute('type') || 'text').toLowerCase();
      if (t === 'checkbox') return 'checkbox';
      if (t === 'radio') return 'radio';
      if (t === 'submit' || t === 'button' || t === 'reset') return 'button';
      return 'textbox';
    }
    if (tag === 'select') return 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (/^h[1-6]$/.test(tag)) return 'heading';
    if (tag === 'nav') return 'navigation';
    if (tag === 'main') return 'main';
    if (tag === 'header') return 'banner';
    if (tag === 'footer') return 'contentinfo';
    if (tag === 'section' || tag === 'aside') return 'region';
    if (tag === 'form') return 'form';
    if (tag === 'ul' || tag === 'ol') return 'list';
    if (tag === 'li') return 'listitem';
    if (tag === 'img') return 'img';
    if (tag === 'table') return 'table';
    return '';
  }

  function isInteractiveTag(el, role) {
    var tag = (el.tagName || '').toLowerCase();
    if (tag === 'button' || tag === 'a' || tag === 'input' || tag === 'select' || tag === 'textarea') return true;
    return role === 'button' || role === 'link' || role === 'textbox' || role === 'checkbox' || role === 'radio' || role === 'combobox';
  }

  function getAccessibleLabel(el) {
    var aria = el.getAttribute && el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria.trim().slice(0, 80);
    var id = el.getAttribute && el.getAttribute('id');
    if (id) {
      var lbl = document.querySelector('label[for="' + id.replace(/"/g, '\\\\"') + '"]');
      if (lbl && lbl.textContent && lbl.textContent.trim()) return lbl.textContent.trim().slice(0, 80);
    }
    var alt = el.getAttribute && el.getAttribute('alt');
    if (alt && alt.trim()) return alt.trim().slice(0, 80);
    var title = el.getAttribute && el.getAttribute('title');
    if (title && title.trim()) return title.trim().slice(0, 80);
    var ph = el.getAttribute && el.getAttribute('placeholder');
    if (ph && ph.trim()) return ph.trim().slice(0, 80);
    return '';
  }

  function isHidden(el) {
    if (!el || el.hidden) return true;
    if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return true;
    try {
      var cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return true;
    } catch (_) {}
    return false;
  }

  function buildSnapshot() {
    var nodes = [];
    var interactive = [];
    var zeroSizeInteractive = [];
    var all = document.body ? document.body.querySelectorAll('*') : [];

    for (var i = 0; i < all.length && nodes.length < MAX_NODES; i++) {
      var el = all[i];
      var tag = (el.tagName || '').toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'meta' || tag === 'link') continue;
      if (isHidden(el)) continue;

      var role = inferRole(el);
      var testId = (el.getAttribute && el.getAttribute('data-testid')) || '';
      var ariaLabel = getAccessibleLabel(el);
      var rawText = '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        rawText = String(el.value || '');
      } else if (role === 'button' || role === 'link' || role === 'heading' || role === 'listitem' || testId || ariaLabel) {
        rawText = String(el.textContent || '');
      }
      var text = rawText.replace(/\\s+/g, ' ').trim().slice(0, 80);
      if (!role && !testId && !ariaLabel) continue;

      var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { x: 0, y: 0, width: 0, height: 0 };
      var box = {
        x: Math.round(rect.x || 0),
        y: Math.round(rect.y || 0),
        w: Math.round(rect.width || 0),
        h: Math.round(rect.height || 0),
      };

      var node = {
        role: role || tag,
        tag: tag,
        ariaLabel: ariaLabel,
        testId: testId,
        text: text,
        disabled: Boolean(el.disabled),
        rect: box,
      };
      nodes.push(node);

      if (isInteractiveTag(el, role)) {
        interactive.push({ el: el, node: node });
        if (box.w === 0 || box.h === 0) {
          zeroSizeInteractive.push({
            role: node.role,
            label: node.ariaLabel || node.testId || node.text || node.tag,
            rect: box,
          });
        }
      }
    }

    var overlappingInteractive = [];
    for (var a = 0; a < interactive.length && overlappingInteractive.length < 10; a++) {
      for (var b = a + 1; b < interactive.length && overlappingInteractive.length < 10; b++) {
        var ea = interactive[a].el;
        var eb = interactive[b].el;
        if (ea.contains(eb) || eb.contains(ea)) continue;
        var ra = interactive[a].node.rect;
        var rb = interactive[b].node.rect;
        if (ra.w === 0 || ra.h === 0 || rb.w === 0 || rb.h === 0) continue;
        var ox = Math.min(ra.x + ra.w, rb.x + rb.w) - Math.max(ra.x, rb.x);
        var oy = Math.min(ra.y + ra.h, rb.y + rb.h) - Math.max(ra.y, rb.y);
        if (ox > 4 && oy > 4) {
          overlappingInteractive.push({
            a: interactive[a].node.ariaLabel || interactive[a].node.testId || interactive[a].node.text || interactive[a].node.role,
            b: interactive[b].node.ariaLabel || interactive[b].node.testId || interactive[b].node.text || interactive[b].node.role,
            overlapW: ox,
            overlapH: oy,
          });
        }
      }
    }

    var bodyText = document.body ? String(document.body.innerText || document.body.textContent || '').replace(/\\s+/g, ' ').trim() : '';
    var blankRender = nodes.length === 0 && bodyText.length === 0;

    return {
      title: String(document.title || ''),
      nodeCount: nodes.length,
      interactiveCount: interactive.length,
      blankRender: blankRender,
      bodyTextPreview: bodyText.slice(0, 160),
      nodes: nodes,
      layoutIssues: {
        zeroSizeInteractive: zeroSizeInteractive,
        overlappingInteractive: overlappingInteractive,
      },
      consoleErrors: consoleErrors.slice(),
      uncaughtErrors: uncaughtErrors.slice(),
      capturedAt: new Date().toISOString(),
    };
  }

  function postSnapshot() {
    try {
      window.parent.postMessage({ source: SOURCE, nonce: NONCE, type: 'snapshot', snapshot: buildSnapshot() }, '*');
    } catch (_) {}
  }

  window.addEventListener('message', function (ev) {
    if (!ev || !ev.data) return;
    if (ev.data.source === SOURCE && ev.data.nonce === NONCE && ev.data.type === 'probe') {
      postSnapshot();
    }
  });

  if (document.readyState === 'complete') {
    setTimeout(postSnapshot, 10);
  } else {
    window.addEventListener('load', function () {
      setTimeout(postSnapshot, 10);
    });
  }
})();`;
}

/**
 * Builds a sandboxed preview srcdoc HTML string from workspace files with an
 * embedded zero-cost Accessibility Tree + layout/error postMessage bridge.
 */
export function buildPreviewSrcdoc(filesInput, options = {}) {
  const filesMap = toFilesMap(filesInput);
  const nonce = String(
    options?.nonce ||
    `pv_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`
  );
  const maxNodes = Number(options?.maxNodes) || 80;

  const requestedEntry = normalizeWorkspacePath(options?.entryPath || '');
  let entryPath = '';
  if (requestedEntry && filesMap.has(requestedEntry)) {
    entryPath = requestedEntry;
  } else if (filesMap.has('index.html')) {
    entryPath = 'index.html';
  } else {
    entryPath = Array.from(filesMap.keys()).find(p => /\.html?$/i.test(p)) || '';
  }

  const hasHtml = Boolean(entryPath);
  const inlinedFiles = [];
  let html = '';

  if (hasHtml) {
    html = String(filesMap.get(entryPath) || '');
    // Inline local CSS <link rel="stylesheet" href="...">
    html = html.replace(
      /<link\b([^>]*?)\bhref=["']([^"']+)["']([^>]*)>/gi,
      (full, pre, href, post) => {
        if (!/rel=["']?stylesheet["']?/i.test(pre + ' ' + post)) return full;
        const resolved = resolveRelativeAssetPath(entryPath, href);
        if (!resolved || !filesMap.has(resolved)) return full;
        inlinedFiles.push(resolved);
        return `<style data-inlined="${resolved}">\n${escapeStyleClose(filesMap.get(resolved))}\n</style>`;
      }
    );
    // Inline local <script src="..."> (preserve type="module" if specified)
    html = html.replace(
      /<script\b([^>]*?)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
      (full, pre, src, post) => {
        const resolved = resolveRelativeAssetPath(entryPath, src);
        if (!resolved || !filesMap.has(resolved)) return full;
        inlinedFiles.push(resolved);
        const typeMatch = (pre + ' ' + post).match(/\btype=["']([^"']+)["']/i);
        const typeAttr = typeMatch ? ` type="${typeMatch[1]}"` : '';
        return `<script${typeAttr} data-inlined="${resolved}">\n${escapeScriptClose(filesMap.get(resolved))}\n</script>`;
      }
    );
  } else {
    const cssFiles = Array.from(filesMap.keys()).filter(p => /\.css$/i.test(p));
    const styles = cssFiles.map(p => {
      inlinedFiles.push(p);
      return `<style data-inlined="${p}">\n${escapeStyleClose(filesMap.get(p))}\n</style>`;
    }).join('\n');
    html = [
      '<!doctype html>',
      '<html lang="en">',
      '<head><meta charset="utf-8" /><title>Preview</title>',
      styles,
      '</head>',
      '<body></body>',
      '</html>',
    ].join('\n');
  }

  const probeTag = `<script data-preview-probe="true">\n${escapeScriptClose(buildProbeBridgeScript(nonce, maxNodes))}\n</script>`;
  // Inject probe before first <script> (or </head> / start of doc) so early errors are captured.
  if (/<head\b[^>]*>/i.test(html)) {
    html = html.replace(/<head\b[^>]*>/i, m => `${m}\n${probeTag}`);
  } else {
    html = `${probeTag}\n${html}`;
  }

  return {
    ok: true,
    entryPath: entryPath || '(generated)',
    hasHtml,
    nonce,
    inlinedFiles,
    srcdoc: html,
  };
}

function previewNodeKey(node = {}) {
  return [
    String(node.role || ''),
    String(node.testId || ''),
    String(node.ariaLabel || ''),
    String(node.text || ''),
  ].join('|');
}

/**
 * Computes a deterministic DOM/accessibility/error diff between two preview snapshots.
 */
export function diffPreviewSnapshots(prevSnapshot, nextSnapshot) {
  if (!prevSnapshot || typeof prevSnapshot !== 'object' || !nextSnapshot || typeof nextSnapshot !== 'object') {
    return {
      changed: false,
      addedNodes: [],
      removedNodes: [],
      newConsoleErrors: [],
      resolvedConsoleErrors: [],
      layoutDelta: { zeroSizeDelta: 0, overlapDelta: 0, blankChanged: false },
      summary: '',
    };
  }

  const prevNodes = Array.isArray(prevSnapshot.nodes) ? prevSnapshot.nodes : [];
  const nextNodes = Array.isArray(nextSnapshot.nodes) ? nextSnapshot.nodes : [];
  const prevSet = new Set(prevNodes.map(previewNodeKey));
  const nextSet = new Set(nextNodes.map(previewNodeKey));

  const addedNodes = nextNodes.filter(n => !prevSet.has(previewNodeKey(n)));
  const removedNodes = prevNodes.filter(n => !nextSet.has(previewNodeKey(n)));

  const prevErrors = new Set([
    ...(Array.isArray(prevSnapshot.consoleErrors) ? prevSnapshot.consoleErrors : []),
    ...(Array.isArray(prevSnapshot.uncaughtErrors) ? prevSnapshot.uncaughtErrors : []),
  ]);
  const nextErrors = new Set([
    ...(Array.isArray(nextSnapshot.consoleErrors) ? nextSnapshot.consoleErrors : []),
    ...(Array.isArray(nextSnapshot.uncaughtErrors) ? nextSnapshot.uncaughtErrors : []),
  ]);

  const newConsoleErrors = Array.from(nextErrors).filter(e => !prevErrors.has(e));
  const resolvedConsoleErrors = Array.from(prevErrors).filter(e => !nextErrors.has(e));

  const prevZero = prevSnapshot.layoutIssues?.zeroSizeInteractive?.length || 0;
  const nextZero = nextSnapshot.layoutIssues?.zeroSizeInteractive?.length || 0;
  const prevOverlap = prevSnapshot.layoutIssues?.overlappingInteractive?.length || 0;
  const nextOverlap = nextSnapshot.layoutIssues?.overlappingInteractive?.length || 0;
  const blankChanged = Boolean(prevSnapshot.blankRender) !== Boolean(nextSnapshot.blankRender);

  const layoutDelta = {
    zeroSizeDelta: nextZero - prevZero,
    overlapDelta: nextOverlap - prevOverlap,
    blankChanged,
  };

  const changed = Boolean(
    addedNodes.length ||
    removedNodes.length ||
    newConsoleErrors.length ||
    resolvedConsoleErrors.length ||
    layoutDelta.zeroSizeDelta !== 0 ||
    layoutDelta.overlapDelta !== 0 ||
    layoutDelta.blankChanged
  );

  const lines = [];
  if (!changed) {
    lines.push('DOM diff vs previous: no structural, layout, or error changes.');
  } else {
    lines.push(`DOM diff vs previous: +${addedNodes.length} / -${removedNodes.length} node(s), +${newConsoleErrors.length} / -${resolvedConsoleErrors.length} error(s)`);
    for (const n of addedNodes.slice(0, 6)) {
      const label = n.ariaLabel || n.text || n.testId || n.tag;
      lines.push(`  + [${n.role}] ${label}`);
    }
    for (const n of removedNodes.slice(0, 6)) {
      const label = n.ariaLabel || n.text || n.testId || n.tag;
      lines.push(`  - [${n.role}] ${label}`);
    }
    for (const e of newConsoleErrors.slice(0, 4)) lines.push(`  + error: ${e}`);
    for (const e of resolvedConsoleErrors.slice(0, 4)) lines.push(`  - resolved: ${e}`);
    if (layoutDelta.blankChanged) {
      lines.push(`  * blankRender: ${Boolean(prevSnapshot.blankRender)} -> ${Boolean(nextSnapshot.blankRender)}`);
    }
    if (layoutDelta.zeroSizeDelta !== 0) {
      lines.push(`  * zero-size interactive delta: ${layoutDelta.zeroSizeDelta > 0 ? '+' : ''}${layoutDelta.zeroSizeDelta}`);
    }
    if (layoutDelta.overlapDelta !== 0) {
      lines.push(`  * overlapping interactive delta: ${layoutDelta.overlapDelta > 0 ? '+' : ''}${layoutDelta.overlapDelta}`);
    }
  }

  return {
    changed,
    addedNodes,
    removedNodes,
    newConsoleErrors,
    resolvedConsoleErrors,
    layoutDelta,
    summary: lines.join('\n'),
  };
}

/**
 * Formats a compact, zero-VLM structured accessibility/layout/error snapshot for the agent.
 */
export function formatPreviewSnapshot(snapshot = {}, diff = null) {
  const nodes = Array.isArray(snapshot?.nodes) ? snapshot.nodes : [];
  const zeroSize = Array.isArray(snapshot?.layoutIssues?.zeroSizeInteractive)
    ? snapshot.layoutIssues.zeroSizeInteractive
    : [];
  const overlaps = Array.isArray(snapshot?.layoutIssues?.overlappingInteractive)
    ? snapshot.layoutIssues.overlappingInteractive
    : [];
  const consoleErrors = Array.isArray(snapshot?.consoleErrors) ? snapshot.consoleErrors : [];
  const uncaughtErrors = Array.isArray(snapshot?.uncaughtErrors) ? snapshot.uncaughtErrors : [];
  const errorCount = consoleErrors.length + uncaughtErrors.length;
  const layoutIssueCount = zeroSize.length + overlaps.length + (snapshot?.blankRender ? 1 : 0);
  const ok = errorCount === 0 && layoutIssueCount === 0;

  const lines = [
    `[PREVIEW ${ok ? 'OK' : 'ISSUES'}] title="${snapshot?.title || ''}" · ${nodes.length} a11y node(s) · ${snapshot?.interactiveCount || 0} interactive · ${errorCount} error(s) · ${layoutIssueCount} layout issue(s)`,
  ];

  if (snapshot?.blankRender) {
    lines.push('Layout alert: blank render detected (0 accessible nodes and empty visible text).');
  }

  if (nodes.length > 0) {
    lines.push('Accessibility tree:');
    for (const n of nodes.slice(0, 40)) {
      const textPart = n.text ? ` "${n.text}"` : '';
      const ariaPart = n.ariaLabel && n.ariaLabel !== n.text ? ` aria="${n.ariaLabel}"` : '';
      const testPart = n.testId ? ` testid="${n.testId}"` : '';
      const disPart = n.disabled ? ' [disabled]' : '';
      const rectPart = n.rect ? ` @ ${n.rect.x},${n.rect.y} ${n.rect.w}x${n.rect.h}` : '';
      lines.push(`  - [${n.role}]${textPart}${ariaPart}${testPart}${disPart}${rectPart}`);
    }
    if (nodes.length > 40) {
      lines.push(`  ... (${nodes.length - 40} more node(s) omitted)`);
    }
  } else {
    lines.push('Accessibility tree: (empty)');
  }

  if (zeroSize.length > 0) {
    lines.push('Zero-size interactive element(s):');
    for (const z of zeroSize.slice(0, 8)) {
      lines.push(`  - [${z.role}] ${z.label} (${z.rect?.w || 0}x${z.rect?.h || 0})`);
    }
  }

  if (overlaps.length > 0) {
    lines.push('Overlapping interactive element(s):');
    for (const o of overlaps.slice(0, 8)) {
      lines.push(`  - "${o.a}" <-> "${o.b}" (${o.overlapW}x${o.overlapH}px overlap)`);
    }
  }

  if (uncaughtErrors.length > 0) {
    lines.push('Uncaught error(s):');
    for (const e of uncaughtErrors.slice(0, 8)) lines.push(`  - ${e}`);
  }
  if (consoleErrors.length > 0) {
    lines.push('Console error(s):');
    for (const e of consoleErrors.slice(0, 8)) lines.push(`  - ${e}`);
  }

  if (diff && diff.summary) {
    lines.push('');
    lines.push(diff.summary);
  }

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Step 1 Unification: Minimal-Edit Guardrail (arXiv:2609.04061)
// and Diff-XYZ Format Triplet Benchmark (arXiv:2510.12487)
// ---------------------------------------------------------------------------

export const MINIMAL_EDIT_CHURN_WARN_RATIO = 0.4;
export const MINIMAL_EDIT_MIN_LINES = 20;

function tokenizeForEditDistance(text = '') {
  return String(text ?? '')
    .replace(/\r\n/g, '\n')
    .split(/(\s+|[(){}[\].,;:=+\-*/<>!&|?]+)/)
    .filter(tok => tok.length > 0 && !/^\s+$/.test(tok));
}

function computeBoundedTokenChurnRatio(beforeText = '', afterText = '') {
  const a = tokenizeForEditDistance(beforeText);
  const b = tokenizeForEditDistance(afterText);
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;

  // Strip common prefix and suffix first for speed and exactness on localized edits.
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const midA = a.length - prefix - suffix;
  const midB = b.length - prefix - suffix;
  if (midA === 0 && midB === 0) return 0;

  // For compact changed regions, compute exact token Levenshtein distance; otherwise bound via symmetric diff.
  if (midA * midB <= 40_000) {
    const prev = new Uint32Array(midB + 1);
    const curr = new Uint32Array(midB + 1);
    for (let j = 0; j <= midB; j += 1) prev[j] = j;
    for (let i = 1; i <= midA; i += 1) {
      curr[0] = i;
      const tokA = a[prefix + i - 1];
      for (let j = 1; j <= midB; j += 1) {
        const cost = tokA === b[prefix + j - 1] ? 0 : 1;
        const del = prev[j] + 1;
        const ins = curr[j - 1] + 1;
        const sub = prev[j - 1] + cost;
        curr[j] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
      }
      prev.set(curr);
    }
    return Number((prev[midB] / maxLen).toFixed(4));
  }

  return Number((Math.max(midA, midB) / maxLen).toFixed(4));
}

/**
 * Evaluates whether an edit is minimally scoped vs over-editing ("When Models Edit Too Much", arXiv:2609.04061).
 * Warns (or rejects when `enforce: true`) when a file >= `minLines` experiences churn above `warnRatio`.
 */
export function evaluateMinimalEditGuardrail(beforeText = '', afterText = '', options = {}) {
  const before = String(beforeText ?? '').replace(/\r\n/g, '\n');
  const after = String(afterText ?? '').replace(/\r\n/g, '\n');
  const filePath = normalizeWorkspacePath(options?.path || '');
  const rawWarn = Number(options?.warnRatio);
  const warnRatio = Number.isFinite(rawWarn) && rawWarn > 0 && rawWarn <= 1
    ? rawWarn
    : MINIMAL_EDIT_CHURN_WARN_RATIO;
  const rawMin = Number(options?.minLines);
  const minLines = Number.isFinite(rawMin) && rawMin >= 1
    ? Math.floor(rawMin)
    : MINIMAL_EDIT_MIN_LINES;
  const enforce = Boolean(options?.enforce);

  const beforeLines = before.length === 0 ? 0 : before.split('\n').length;
  const diff = computeLineDiff(before, after, filePath);
  const changedLines = Math.max(diff.additions, diff.deletions);
  const lineChurnRatio = beforeLines > 0
    ? Number((changedLines / beforeLines).toFixed(4))
    : 0;
  const tokenChurnRatio = diff.changed
    ? computeBoundedTokenChurnRatio(before, after)
    : 0;

  const isEligible = beforeLines >= minLines && diff.changed;
  const warn = isEligible && (lineChurnRatio > warnRatio || tokenChurnRatio > warnRatio);
  const rejected = Boolean(warn && enforce);
  const label = filePath || 'file';
  const pct = Math.round(Math.max(lineChurnRatio, tokenChurnRatio) * 100);
  const message = warn
    ? `Minimal-edit guardrail: ${label} changed ~${pct}% (+${diff.additions}/-${diff.deletions} lines, token churn ${Math.round(tokenChurnRatio * 100)}%, threshold ${Math.round(warnRatio * 100)}%). Prefer a smaller surgical edit instead of rewriting untouched lines.`
    : '';

  return {
    ok: !rejected,
    warn,
    rejected,
    path: filePath,
    beforeLines,
    additions: diff.additions,
    deletions: diff.deletions,
    changedLines,
    lineChurnRatio,
    tokenChurnRatio,
    thresholdRatio: warnRatio,
    minLines,
    message,
  };
}

/**
 * Compact Diff-XYZ style triplet evaluator (arXiv:2510.12487).
 * Benchmarks search/replace (exact & whitespace-normalized fallback), symbol edits,
 * and optional unified-diff patch application across real `<oldCode, newCode, ...>` triplets.
 */
export function evaluateDiffFormatTriplets(triplets = [], options = {}) {
  const list = Array.isArray(triplets) ? triplets : [];
  const applyUnified = typeof options?.applyUnified === 'function' ? options.applyUnified : null;

  const stats = {
    total: list.length,
    searchReplaceExact: { attempted: 0, applied: 0, exactMatch: 0, passRate: 0 },
    searchReplaceAdaptive: { attempted: 0, applied: 0, exactMatch: 0, whitespaceRecovered: 0, passRate: 0 },
    symbolEdit: { attempted: 0, applied: 0, exactMatch: 0, passRate: 0 },
    unifiedDiff: { attempted: 0, applied: 0, exactMatch: 0, passRate: 0 },
  };
  const failures = [];

  for (let i = 0; i < list.length; i += 1) {
    const t = list[i] || {};
    const id = String(t.id || `triplet-${i + 1}`);
    const oldCode = String(t.oldCode ?? '').replace(/\r\n/g, '\n');
    const newCode = String(t.newCode ?? '').replace(/\r\n/g, '\n');

    if (typeof t.oldText === 'string' && typeof t.newText === 'string') {
      stats.searchReplaceExact.attempted += 1;
      const strictRes = applyExactEdit(oldCode, t.oldText, t.newText, { allowWhitespaceFallback: false });
      if (strictRes.ok) {
        stats.searchReplaceExact.applied += 1;
        if (strictRes.after === newCode) stats.searchReplaceExact.exactMatch += 1;
      }

      stats.searchReplaceAdaptive.attempted += 1;
      const adaptiveRes = applyExactEdit(oldCode, t.oldText, t.newText, { allowWhitespaceFallback: true });
      if (adaptiveRes.ok) {
        stats.searchReplaceAdaptive.applied += 1;
        if (adaptiveRes.matchMode === 'whitespace-normalized') {
          stats.searchReplaceAdaptive.whitespaceRecovered += 1;
        }
        if (adaptiveRes.after === newCode) {
          stats.searchReplaceAdaptive.exactMatch += 1;
        } else {
          failures.push({ id, format: 'searchReplaceAdaptive', reason: 'Output diverged from expected newCode.' });
        }
      } else {
        failures.push({ id, format: 'searchReplaceAdaptive', reason: adaptiveRes.error });
      }
    }

    if (t.symbol && typeof t.symbolReplacement === 'string') {
      stats.symbolEdit.attempted += 1;
      const symRes = applySymbolEdit(oldCode, t.symbol, t.symbolReplacement);
      if (symRes.ok) {
        stats.symbolEdit.applied += 1;
        if (symRes.after === newCode) {
          stats.symbolEdit.exactMatch += 1;
        } else {
          failures.push({ id, format: 'symbolEdit', reason: 'Output diverged from expected newCode.' });
        }
      } else {
        failures.push({ id, format: 'symbolEdit', reason: symRes.error });
      }
    }

    if (applyUnified && typeof t.unifiedDiff === 'string' && t.unifiedDiff.trim()) {
      stats.unifiedDiff.attempted += 1;
      const uRes = applyUnified(oldCode, t.unifiedDiff);
      if (uRes && uRes.ok) {
        stats.unifiedDiff.applied += 1;
        if (String(uRes.text ?? '').replace(/\r\n/g, '\n') === newCode) {
          stats.unifiedDiff.exactMatch += 1;
        } else {
          failures.push({ id, format: 'unifiedDiff', reason: 'Output diverged from expected newCode.' });
        }
      } else {
        failures.push({ id, format: 'unifiedDiff', reason: uRes?.error || 'Unified diff apply failed.' });
      }
    }
  }

  for (const key of ['searchReplaceExact', 'searchReplaceAdaptive', 'symbolEdit', 'unifiedDiff']) {
    const s = stats[key];
    s.passRate = s.attempted > 0 ? Number((s.exactMatch / s.attempted).toFixed(4)) : 0;
  }

  return { ok: failures.length === 0, stats, failures };
}

// ============================================================================
// Step 4: Boundary-Only Dev-Server Probes (CommitJIT arXiv:2611.39728)
//       & Selective Visual Screenshot Escalation (SWE-bench Multimodal 2410.03859)
// ============================================================================

export const COMMIT_BOUNDARY_EVENTS = new Set([
  'commit',
  'ship',
  'pr',
  'checkpoint',
  'verify',
  'manual',
]);

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * Strict loopback-only URL validator for dev-server probes so the probe can
 * never be abused as an SSRF proxy to internal networks, metadata endpoints, or
 * external hosts.
 */
export function validateLocalDevServerUrl(rawUrl = '') {
  const input = String(rawUrl || '').trim();
  if (!input) return { ok: false, url: '', error: 'devServerUrl is required.' };
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    return { ok: false, url: '', error: `Invalid devServerUrl "${input}".` };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, url: '', error: `Disallowed protocol "${parsed.protocol}" for dev-server probe.` };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, url: '', error: 'Credentials are not allowed in devServerUrl.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (!LOOPBACK_HOSTS.has(host)) {
    return {
      ok: false,
      url: '',
      error: `Dev-server probe allows loopback hosts only (localhost, 127.0.0.1, ::1); got "${host}".`,
    };
  }
  parsed.hash = '';
  return { ok: true, url: parsed.toString(), host, port: parsed.port || (parsed.protocol === 'https:' ? '443' : '80') };
}

/**
 * CommitJIT boundary gate: skip live preview probing on ordinary read/edit
 * turns and trigger verification only at state-mutating/commit boundaries when
 * UI files actually changed (unless explicitly forced).
 */
export function evaluatePreviewProbeBoundary({
  boundary = 'turn',
  changedFiles = [],
  force = false,
} = {}) {
  const cleanBoundary = String(boundary || 'turn').trim().toLowerCase();
  const isBoundary = COMMIT_BOUNDARY_EVENTS.has(cleanBoundary);
  const normalized = Array.from(
    new Set(
      (Array.isArray(changedFiles) ? changedFiles : [])
        .map(f => normalizeWorkspacePath(typeof f === 'string' ? f : f?.path || ''))
        .filter(Boolean)
    )
  );
  const uiFiles = normalized.filter(f => shouldAutoProbePreview(f));
  const nonUiFiles = normalized.filter(f => !shouldAutoProbePreview(f));
  const hasUiChanges = uiFiles.length > 0;

  if (!force && !isBoundary) {
    return {
      shouldProbe: false,
      boundary: cleanBoundary,
      isBoundary: false,
      hasUiChanges,
      uiFiles,
      nonUiFiles,
      reason: 'non_boundary_turn',
    };
  }
  if (!force && !hasUiChanges) {
    return {
      shouldProbe: false,
      boundary: cleanBoundary,
      isBoundary,
      hasUiChanges: false,
      uiFiles,
      nonUiFiles,
      reason: 'no_ui_files_changed',
    };
  }
  return {
    shouldProbe: true,
    boundary: cleanBoundary,
    isBoundary,
    hasUiChanges,
    uiFiles,
    nonUiFiles,
    reason: force ? 'forced_probe' : 'commit_boundary_ui_changed',
  };
}

const DEV_ERROR_OVERLAY_PATTERNS = [
  { label: 'vite-error-overlay', re: /vite-error-overlay|__vite_plugin_react_preamble/i },
  { label: 'next-error-boundary', re: /__next_error__|NEXT_HTTP_ERROR_FALLBACK/i },
  { label: 'webpack-error-overlay', re: /webpack-dev-server-client-overlay/i },
  { label: 'http-cannot-get', re: /<pre>\s*Cannot\s+(?:GET|POST)\s+\/[^<]*<\/pre>/i },
  { label: 'uncaught-runtime-error', re: /(?:Uncaught\s+(?:SyntaxError|TypeError|ReferenceError)|Internal Server Error)/i },
];

function stripHtmlTags(raw = '') {
  return String(raw || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function readHtmlAttr(attrs = '', name = '') {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(attrs);
  return m ? String(m[1] ?? m[2] ?? m[3] ?? '').trim() : '';
}

/**
 * Fast, deterministic zero-browser DOM/accessibility/error-overlay read-back
 * from a live dev-server HTTP response (CommitJIT: state before screenshots).
 */
export function extractDeterministicDomProbeFromHtml(
  html = '',
  { httpStatus = 200, url = '', consoleErrors = [], maxNodes = 40 } = {}
) {
  const body = String(html || '');
  const status = Number(httpStatus) || 0;
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(body);
  const title = titleMatch ? stripHtmlTags(titleMatch[1]).slice(0, 140) : '';

  const a11yTree = [];
  const openTagRe = /<(h1|h2|h3|button|a|input|select|textarea|[a-z][a-z0-9-]*)\b([^>]*)>/gi;
  let match;
  while ((match = openTagRe.exec(body)) !== null && a11yTree.length < maxNodes) {
    const tag = String(match[1] || '').toLowerCase();
    const attrs = String(match[2] || '');
    const explicitRole = readHtmlAttr(attrs, 'role');
    const isTrackedTag = tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'button' || tag === 'a' || tag === 'input' || tag === 'select' || tag === 'textarea';
    if (!isTrackedTag && !explicitRole) continue;
    const role = explicitRole || (tag === 'h1' || tag === 'h2' || tag === 'h3' ? 'heading' : tag === 'a' ? 'link' : tag);
    const ariaLabel = readHtmlAttr(attrs, 'aria-label');
    const testId = readHtmlAttr(attrs, 'data-testid');
    let text = '';
    if (tag !== 'input') {
      const rest = body.slice(match.index + match[0].length, match.index + match[0].length + 400);
      const closeIdx = rest.search(new RegExp(`</${tag}\\s*>`, 'i'));
      text = stripHtmlTags(closeIdx >= 0 ? rest.slice(0, closeIdx) : '').slice(0, 80);
    }
    a11yTree.push({ role, tag, ariaLabel, testId, text });
  }

  const bodyOnlyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(body);
  const visibleText = stripHtmlTags(bodyOnlyMatch ? bodyOnlyMatch[1] : body);
  const hasMountRoot = /id\s*=\s*["'](?:root|app|__next)["']/i.test(body);
  const blankRender = visibleText.length === 0 && a11yTree.length === 0 && !hasMountRoot;

  const detectedOverlays = [];
  for (const pat of DEV_ERROR_OVERLAY_PATTERNS) {
    if (pat.re.test(body)) detectedOverlays.push(pat.label);
  }

  const combinedConsoleErrors = [
    ...(Array.isArray(consoleErrors) ? consoleErrors.map(e => String(e || '').trim()).filter(Boolean) : []),
    ...detectedOverlays.map(label => `Detected dev-server error overlay: ${label}`),
  ];

  const issues = [];
  if (status < 200 || status >= 400) {
    issues.push(`HTTP status ${status}`);
  }
  if (blankRender) {
    issues.push('Blank render (empty body text and 0 accessible nodes)');
  }
  if (detectedOverlays.length > 0) {
    issues.push(`Error overlay: ${detectedOverlays.join(', ')}`);
  }
  if (Array.isArray(consoleErrors) && consoleErrors.some(e => String(e || '').trim())) {
    issues.push(`${consoleErrors.filter(e => String(e || '').trim()).length} console/runtime error(s)`);
  }

  const ok = issues.length === 0;
  return {
    ok,
    url: String(url || ''),
    httpStatus: status,
    title,
    nodeCount: a11yTree.length,
    a11yTree,
    blankRender,
    detectedOverlays,
    consoleErrors: combinedConsoleErrors,
    issues,
    summary: ok
      ? `[DEV-PROBE OK] HTTP ${status} · title="${title}" · ${a11yTree.length} a11y node(s) · 0 error(s)`
      : `[DEV-PROBE ISSUES] HTTP ${status} · ${issues.join('; ')}`,
  };
}

/**
 * SWE-bench Multimodal escalation gate (arXiv:2410.03859):
 * Invoke Playwright screenshot capture ONLY when UI files changed AND either
 * the deterministic HTTP/DOM/console check failed or visual confirmation was
 * explicitly requested.
 */
export function decideVisualScreenshotEscalation({
  boundaryResult = null,
  deterministicProbe = null,
  needsVisualConfirmation = false,
} = {}) {
  if (!boundaryResult?.shouldProbe) {
    return {
      escalate: false,
      reason: boundaryResult?.reason || 'not_at_boundary',
    };
  }
  if (!boundaryResult.hasUiChanges) {
    return {
      escalate: false,
      reason: 'no_ui_files_changed',
    };
  }
  if (deterministicProbe && !deterministicProbe.ok) {
    return {
      escalate: true,
      reason: 'deterministic_probe_failed',
    };
  }
  if (needsVisualConfirmation === true) {
    return {
      escalate: true,
      reason: 'visual_confirmation_requested',
    };
  }
  return {
    escalate: false,
    reason: 'deterministic_check_passed',
  };
}
