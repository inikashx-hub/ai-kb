/**
 * code/workspace-core.mjs
 *
 * Pure deterministic code-editing, syntax diagnostics, minimal-edit guardrail,
 * and boundary dev-server probe helpers consumed by server-coding.mjs.
 */

const UI_FILE_RE = /\.(?:html?|css|scss|sass|less|tsx|jsx|vue|svelte|astro|svg)$/i;
const JS_TS_EXT_RE = /\.(?:js|mjs|cjs|ts|tsx|jsx|mts|cts)$/i;
const JSON_EXT_RE = /\.json$/i;
const PY_EXT_RE = /\.py$/i;

const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * Parse a symbol-edit header such as:
 *   "replace function routeRequest"
 *   "replace async function fetchData"
 *   "replace class SessionManager"
 *   "replace const DEFAULT_LIMIT"
 *   "function routeRequest"
 */
export function parseSymbolHeader(rawHeader = '') {
  const s = String(rawHeader || '').trim();
  if (!s) return null;
  const m = s.match(
    /^(?:replace\s+)?(?:(async)\s+)?(function|class|const|let|var|method|interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/i
  );
  if (!m) return null;
  return {
    async: Boolean(m[1]),
    kind: m[2].toLowerCase(),
    name: m[3],
    raw: s,
  };
}

function normalizeSymbolTarget(symbol) {
  if (!symbol) return null;
  if (typeof symbol === 'string') {
    const parsed = parseSymbolHeader(symbol);
    if (parsed) return parsed;
    const trimmed = symbol.trim();
    if (IDENT_RE.test(trimmed)) return { async: false, kind: 'any', name: trimmed, raw: trimmed };
    return null;
  }
  if (typeof symbol === 'object' && typeof symbol.name === 'string' && IDENT_RE.test(symbol.name.trim())) {
    return {
      async: Boolean(symbol.async),
      kind: String(symbol.kind || 'any').toLowerCase(),
      name: symbol.name.trim(),
      raw: String(symbol.raw || symbol.name).trim(),
    };
  }
  return null;
}

/**
 * Apply an exact substring replacement with optional whitespace-normalized
 * line-block fallback when exact match misses.
 */
export function applyExactEdit(
  originalText = '',
  oldText = '',
  newText = '',
  { replaceAll = false, allowWhitespaceFallback = true } = {}
) {
  const before = String(originalText ?? '').replace(/\r\n/g, '\n');
  const search = String(oldText ?? '').replace(/\r\n/g, '\n');
  const replace = String(newText ?? '').replace(/\r\n/g, '\n');

  if (!search) {
    return { ok: false, count: 0, matchMode: 'none', error: 'oldText must be non-empty.' };
  }

  // 1. Exact substring match
  const exactParts = before.split(search);
  const exactCount = exactParts.length - 1;
  if (exactCount > 1 && !replaceAll) {
    return {
      ok: false,
      count: exactCount,
      matchMode: 'exact',
      error: `oldText matched ${exactCount} occurrences; provide more context or set replaceAll: true.`,
    };
  }
  if (exactCount === 1 || (exactCount > 1 && replaceAll)) {
    const after = replaceAll ? exactParts.join(replace) : exactParts[0] + replace + exactParts.slice(1).join(search);
    return { ok: true, after, count: replaceAll ? exactCount : 1, matchMode: 'exact' };
  }

  // 2. Whitespace-normalized line-block fallback (unique match only)
  if (allowWhitespaceFallback) {
    const srcLines = before.split('\n');
    const patLines = search.split('\n');
    const norm = line => line.replace(/\s+/g, ' ').trim();
    const normPat = patLines.map(norm);
    const hasNonEmpty = normPat.some(l => l.length > 0);
    if (hasNonEmpty && patLines.length <= srcLines.length) {
      const hits = [];
      for (let i = 0; i <= srcLines.length - patLines.length; i++) {
        let matched = true;
        for (let j = 0; j < patLines.length; j++) {
          if (norm(srcLines[i + j]) !== normPat[j]) {
            matched = false;
            break;
          }
        }
        if (matched) hits.push(i);
      }
      if (hits.length > 1 && !replaceAll) {
        return {
          ok: false,
          count: hits.length,
          matchMode: 'whitespace',
          error: `Whitespace-normalized block matched ${hits.length} locations.`,
        };
      }
      if (hits.length === 1 || (hits.length > 1 && replaceAll)) {
        const nextLines = [...srcLines];
        const repLines = replace.split('\n');
        // Replace from back to front to preserve indices
        for (let k = hits.length - 1; k >= 0; k--) {
          const startIdx = hits[k];
          nextLines.splice(startIdx, patLines.length, ...repLines);
        }
        return {
          ok: true,
          after: nextLines.join('\n'),
          count: hits.length,
          matchMode: 'whitespace',
        };
      }
    }
  }

  return { ok: false, count: 0, matchMode: 'none', error: 'oldText not found in file.' };
}

/**
 * Find the character span [start, end) of a JS/TS top-level or class-level symbol block.
 */
function findSymbolSpan(source, target) {
  const esc = target.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const kind = target.kind;
  const patterns = [];

  if (kind === 'any' || kind === 'function') {
    patterns.push(new RegExp(`^[ \\t]*(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?function\\s+${esc}\\s*(?:<[^>]*>)?\\s*\\(`, 'gm'));
  }
  if (kind === 'any' || kind === 'class') {
    patterns.push(new RegExp(`^[ \\t]*(?:export\\s+)?(?:default\\s+)?(?:abstract\\s+)?class\\s+${esc}\\b`, 'gm'));
  }
  if (kind === 'any' || kind === 'const' || kind === 'let' || kind === 'var') {
    patterns.push(new RegExp(`^[ \\t]*(?:export\\s+)?(?:const|let|var)\\s+${esc}\\s*(?::[^=]+)?=`, 'gm'));
  }
  if (kind === 'any' || kind === 'interface' || kind === 'type' || kind === 'enum') {
    patterns.push(new RegExp(`^[ \\t]*(?:export\\s+)?(?:interface|type|enum)\\s+${esc}\\b`, 'gm'));
  }
  if (kind === 'any' || kind === 'method') {
    patterns.push(new RegExp(`^[ \\t]+(?:public\\s+|private\\s+|protected\\s+)?(?:static\\s+)?(?:async\\s+)?${esc}\\s*(?:<[^>]*>)?\\s*\\(`, 'gm'));
  }

  for (const re of patterns) {
    re.lastIndex = 0;
    const m = re.exec(source);
    if (!m) continue;
    const start = m.index;
    const end = scanBlockEnd(source, start, kind);
    if (end > start) {
      return { start, end };
    }
  }
  return null;
}

/**
 * Scan forward from a declaration start respecting strings, template literals,
 * regex/line/block comments, and brace/paren depth.
 */
function scanBlockEnd(source, startIdx, kind = 'any') {
  const len = source.length;
  let i = startIdx;
  let braceDepth = 0;
  let parenDepth = 0;
  let sawBrace = false;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      i += 1;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }
    if (inSingle) {
      if (ch === '\\') { i += 2; continue; }
      if (ch === "'") inSingle = false;
      i += 1;
      continue;
    }
    if (inDouble) {
      if (ch === '\\') { i += 2; continue; }
      if (ch === '"') inDouble = false;
      i += 1;
      continue;
    }
    if (inTemplate) {
      if (ch === '\\') { i += 2; continue; }
      if (ch === '`') inTemplate = false;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') { inLineComment = true; i += 2; continue; }
    if (ch === '/' && next === '*') { inBlockComment = true; i += 2; continue; }
    if (ch === "'") { inSingle = true; i += 1; continue; }
    if (ch === '"') { inDouble = true; i += 1; continue; }
    if (ch === '`') { inTemplate = true; i += 1; continue; }

    if (ch === '(') { parenDepth += 1; i += 1; continue; }
    if (ch === ')') { parenDepth = Math.max(0, parenDepth - 1); i += 1; continue; }
    if (ch === '{') {
      braceDepth += 1;
      sawBrace = true;
      i += 1;
      continue;
    }
    if (ch === '}') {
      braceDepth -= 1;
      if (sawBrace && braceDepth === 0) {
        let end = i + 1;
        if (source[end] === ';') end += 1;
        return end;
      }
      i += 1;
      continue;
    }
    if (ch === ';' && parenDepth === 0 && braceDepth === 0 && !sawBrace) {
      return i + 1;
    }
    if (ch === '\n' && parenDepth === 0 && braceDepth === 0 && !sawBrace && (kind === 'type' || kind === 'const' || kind === 'let' || kind === 'var')) {
      const prevNonSpace = source.slice(startIdx, i).trimEnd();
      if (prevNonSpace && !/[=,+\-*/|&?:(]$/.test(prevNonSpace)) {
        return i;
      }
    }
    i += 1;
  }
  return len;
}

/**
 * Replace a JS/TS symbol declaration block (function, class, const/let/var,
 * interface, type, enum, or method).
 */
export function applySymbolEdit(originalText = '', symbol = '', replacement = '') {
  const before = String(originalText ?? '').replace(/\r\n/g, '\n');
  const replace = String(replacement ?? '').replace(/\r\n/g, '\n');
  const target = normalizeSymbolTarget(symbol);
  if (!target) {
    return { ok: false, count: 0, matchMode: 'symbol', error: `Invalid symbol target "${String(symbol || '')}".` };
  }
  const span = findSymbolSpan(before, target);
  if (!span) {
    return {
      ok: false,
      count: 0,
      matchMode: 'symbol',
      symbol: target.name,
      error: `Symbol "${target.name}" (${target.kind}) not found.`,
    };
  }
  const after = before.slice(0, span.start) + replace + before.slice(span.end);
  return {
    ok: true,
    after,
    count: 1,
    matchMode: 'symbol',
    symbol: target.name,
  };
}

/**
 * Compute a compact unified line diff and addition/deletion counts.
 */
export function computeLineDiff(oldText = '', newText = '', filePath = 'file') {
  const aLines = String(oldText ?? '').replace(/\r\n/g, '\n').split('\n');
  const bLines = String(newText ?? '').replace(/\r\n/g, '\n').split('\n');
  if (aLines.length === 1 && aLines[0] === '') aLines.length = 0;
  if (bLines.length === 1 && bLines[0] === '') bLines.length = 0;

  let prefix = 0;
  while (prefix < aLines.length && prefix < bLines.length && aLines[prefix] === bLines[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < aLines.length - prefix &&
    suffix < bLines.length - prefix &&
    aLines[aLines.length - 1 - suffix] === bLines[bLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const aMid = aLines.slice(prefix, aLines.length - suffix);
  const bMid = bLines.slice(prefix, bLines.length - suffix);

  if (aMid.length === 0 && bMid.length === 0) {
    return { diff: '', additions: 0, deletions: 0, changed: false };
  }

  const ctxBefore = Math.max(0, prefix - 3);
  const ctxAfterEnd = Math.min(aLines.length, aLines.length - suffix + 3);
  const oldStart = ctxBefore + 1;
  const newStart = ctxBefore + 1;
  const headerOldLen = (prefix - ctxBefore) + aMid.length + (ctxAfterEnd - (aLines.length - suffix));
  const headerNewLen = (prefix - ctxBefore) + bMid.length + (ctxAfterEnd - (aLines.length - suffix));

  const out = [
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    `@@ -${oldStart},${headerOldLen} +${newStart},${headerNewLen} @@`,
  ];
  for (let i = ctxBefore; i < prefix; i++) out.push(` ${aLines[i]}`);
  for (const line of aMid) out.push(`-${line}`);
  for (const line of bMid) out.push(`+${line}`);
  for (let i = aLines.length - suffix; i < ctxAfterEnd; i++) out.push(` ${aLines[i]}`);

  return {
    diff: out.join('\n'),
    additions: bMid.length,
    deletions: aMid.length,
    changed: true,
  };
}

/**
 * Fast zero-subprocess static syntax check for JS/TS, JSON, and Python files.
 * Checks delimiter/quote balance (ignoring comments & strings), JSON.parse,
 * and basic Python colon/paren/bracket balance.
 */
export function runStaticDiagnostics(content = '', filePath = '') {
  const text = String(content ?? '');
  const cleanPath = String(filePath || '').trim();
  const diagnostics = [];

  if (JSON_EXT_RE.test(cleanPath)) {
    try {
      JSON.parse(text);
      return { ok: true, engine: 'json-parse', errorCount: 0, warningCount: 0, diagnostics: [], summary: 'JSON valid' };
    } catch (err) {
      const msg = String(err?.message || 'Invalid JSON');
      diagnostics.push({ path: cleanPath, line: 1, column: 1, severity: 'error', engine: 'json-parse', message: msg });
      return { ok: false, engine: 'json-parse', errorCount: 1, warningCount: 0, diagnostics, summary: msg };
    }
  }

  if (JS_TS_EXT_RE.test(cleanPath) || PY_EXT_RE.test(cleanPath)) {
    const isPy = PY_EXT_RE.test(cleanPath);
    const stack = [];
    const openToClose = { '(': ')', '[': ']', '{': '}' };
    const closeToOpen = { ')': '(', ']': '[', '}': '{' };

    let line = 1;
    let col = 1;
    let inSingle = false;
    let inDouble = false;
    let inTemplate = false;
    let inLineComment = false;
    let inBlockComment = false;
    let inTripleSingle = false;
    let inTripleDouble = false;
    let strStartLine = 1;
    let strStartCol = 1;

    const advance = ch => {
      if (ch === '\n') { line += 1; col = 1; } else { col += 1; }
    };

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const next = text[i + 1];
      const third = text[i + 2];

      if (inLineComment) {
        if (ch === '\n') inLineComment = false;
        advance(ch);
        continue;
      }
      if (inBlockComment) {
        if (ch === '*' && next === '/') { inBlockComment = false; advance(ch); advance(next); i += 1; continue; }
        advance(ch);
        continue;
      }
      if (inTripleSingle) {
        if (ch === '\\' && next !== undefined) { advance(ch); advance(next); i += 1; continue; }
        if (ch === "'" && next === "'" && third === "'") { inTripleSingle = false; advance(ch); advance(next); advance(third); i += 2; continue; }
        advance(ch);
        continue;
      }
      if (inTripleDouble) {
        if (ch === '\\' && next !== undefined) { advance(ch); advance(next); i += 1; continue; }
        if (ch === '"' && next === '"' && third === '"') { inTripleDouble = false; advance(ch); advance(next); advance(third); i += 2; continue; }
        advance(ch);
        continue;
      }
      if (inSingle) {
        if (ch === '\\' && next !== undefined) { advance(ch); advance(next); i += 1; continue; }
        if (ch === "'") inSingle = false;
        else if (ch === '\n') {
          diagnostics.push({ path: cleanPath, line: strStartLine, column: strStartCol, severity: 'error', engine: 'static-syntax', message: 'Unterminated single-quoted string literal' });
          inSingle = false;
        }
        advance(ch);
        continue;
      }
      if (inDouble) {
        if (ch === '\\' && next !== undefined) { advance(ch); advance(next); i += 1; continue; }
        if (ch === '"') inDouble = false;
        else if (ch === '\n') {
          diagnostics.push({ path: cleanPath, line: strStartLine, column: strStartCol, severity: 'error', engine: 'static-syntax', message: 'Unterminated double-quoted string literal' });
          inDouble = false;
        }
        advance(ch);
        continue;
      }
      if (inTemplate) {
        if (ch === '\\' && next !== undefined) { advance(ch); advance(next); i += 1; continue; }
        if (ch === '`') inTemplate = false;
        advance(ch);
        continue;
      }

      if (isPy) {
        if (ch === '#') { inLineComment = true; advance(ch); continue; }
        if (ch === "'" && next === "'" && third === "'") { inTripleSingle = true; strStartLine = line; strStartCol = col; advance(ch); advance(next); advance(third); i += 2; continue; }
        if (ch === '"' && next === '"' && third === '"') { inTripleDouble = true; strStartLine = line; strStartCol = col; advance(ch); advance(next); advance(third); i += 2; continue; }
      } else {
        if (ch === '/' && next === '/') { inLineComment = true; advance(ch); advance(next); i += 1; continue; }
        if (ch === '/' && next === '*') { inBlockComment = true; strStartLine = line; strStartCol = col; advance(ch); advance(next); i += 1; continue; }
        if (ch === '`') { inTemplate = true; strStartLine = line; strStartCol = col; advance(ch); continue; }
      }

      if (ch === "'") { inSingle = true; strStartLine = line; strStartCol = col; advance(ch); continue; }
      if (ch === '"') { inDouble = true; strStartLine = line; strStartCol = col; advance(ch); continue; }

      if (openToClose[ch]) {
        stack.push({ ch, expected: openToClose[ch], line, col });
      } else if (closeToOpen[ch]) {
        const top = stack[stack.length - 1];
        if (!top) {
          diagnostics.push({ path: cleanPath, line, column: col, severity: 'error', engine: 'static-syntax', message: `Unexpected closing "${ch}"` });
        } else if (top.expected !== ch) {
          diagnostics.push({ path: cleanPath, line, column: col, severity: 'error', engine: 'static-syntax', message: `Mismatched delimiter: expected "${top.expected}" (opened at L${top.line}:${top.col}), found "${ch}"` });
          stack.pop();
        } else {
          stack.pop();
        }
      }
      advance(ch);
    }

    if (inBlockComment) {
      diagnostics.push({ path: cleanPath, line: strStartLine, column: strStartCol, severity: 'error', engine: 'static-syntax', message: 'Unterminated block comment' });
    }
    if (inTemplate) {
      diagnostics.push({ path: cleanPath, line: strStartLine, column: strStartCol, severity: 'error', engine: 'static-syntax', message: 'Unterminated template literal' });
    }
    if (inTripleSingle || inTripleDouble) {
      diagnostics.push({ path: cleanPath, line: strStartLine, column: strStartCol, severity: 'error', engine: 'static-syntax', message: 'Unterminated triple-quoted string' });
    }
    if (inSingle || inDouble) {
      diagnostics.push({ path: cleanPath, line: strStartLine, column: strStartCol, severity: 'error', engine: 'static-syntax', message: 'Unterminated string literal' });
    }
    for (const unclosed of stack.slice(-3)) {
      diagnostics.push({
        path: cleanPath,
        line: unclosed.line,
        column: unclosed.col,
        severity: 'error',
        engine: 'static-syntax',
        message: `Unclosed "${unclosed.ch}"`,
      });
    }

    const ok = diagnostics.length === 0;
    return {
      ok,
      engine: 'static-syntax',
      errorCount: diagnostics.length,
      warningCount: 0,
      diagnostics,
      summary: ok ? 'Syntax check passed' : diagnostics[0].message,
    };
  }

  return { ok: true, engine: 'noop', errorCount: 0, warningCount: 0, diagnostics: [], summary: 'Skipped non-code file' };
}

function tokenizeSimple(text = '') {
  return String(text || '').match(/[A-Za-z0-9_$]+/g) || [];
}

/**
 * Evaluate whether an edit introduces excessive churn relative to file size.
 * Only warns/rejects on files with >= 20 lines so tiny scripts stay frictionless.
 */
export function evaluateMinimalEditGuardrail(
  beforeText = '',
  afterText = '',
  { path: filePath = '', enforce = false, maxLineChurnRatio = 0.75, maxTokenChurnRatio = 0.8 } = {}
) {
  const aLines = String(beforeText ?? '').replace(/\r\n/g, '\n').split('\n');
  const bLines = String(afterText ?? '').replace(/\r\n/g, '\n').split('\n');
  const baseCount = aLines.length;

  if (baseCount < 20) {
    return {
      ok: true,
      warn: false,
      rejected: false,
      lineChurnRatio: 0,
      tokenChurnRatio: 0,
      changedLines: 0,
      totalLines: baseCount,
      message: '',
    };
  }

  const aSet = new Map();
  for (const l of aLines) aSet.set(l, (aSet.get(l) || 0) + 1);
  let sharedLines = 0;
  for (const l of bLines) {
    const cnt = aSet.get(l) || 0;
    if (cnt > 0) {
      sharedLines += 1;
      aSet.set(l, cnt - 1);
    }
  }
  const changedLines = Math.max(aLines.length, bLines.length) - sharedLines;
  const lineChurnRatio = Number((changedLines / Math.max(1, baseCount)).toFixed(3));

  const aToks = tokenizeSimple(beforeText);
  const bToks = tokenizeSimple(afterText);
  const aTokMap = new Map();
  for (const t of aToks) aTokMap.set(t, (aTokMap.get(t) || 0) + 1);
  let sharedToks = 0;
  for (const t of bToks) {
    const cnt = aTokMap.get(t) || 0;
    if (cnt > 0) {
      sharedToks += 1;
      aTokMap.set(t, cnt - 1);
    }
  }
  const denomToks = Math.max(1, Math.max(aToks.length, bToks.length));
  const tokenChurnRatio = Number(((denomToks - sharedToks) / denomToks).toFixed(3));

  const exceeded = lineChurnRatio > maxLineChurnRatio || tokenChurnRatio > maxTokenChurnRatio;
  const rejected = Boolean(enforce && exceeded);
  const message = exceeded
    ? `Minimal-edit guardrail: ${Math.round(lineChurnRatio * 100)}% line churn and ${Math.round(tokenChurnRatio * 100)}% token churn on "${filePath || 'file'}" (${changedLines}/${baseCount} lines).`
    : '';

  return {
    ok: !rejected,
    warn: exceeded,
    rejected,
    lineChurnRatio,
    tokenChurnRatio,
    changedLines,
    totalLines: baseCount,
    message,
  };
}

/**
 * CommitJIT boundary gate: only run live dev-server probes at meaningful
 * boundaries (e.g. "ship", "pr", "verify") when UI files changed (or force=true).
 */
export function evaluatePreviewProbeBoundary({ boundary = 'ship', changedFiles = [], force = false } = {}) {
  const cleanBoundary = String(boundary || 'ship').trim().toLowerCase();
  const files = Array.isArray(changedFiles) ? changedFiles.map(f => String(f || '').trim()).filter(Boolean) : [];
  const uiFiles = files.filter(f => UI_FILE_RE.test(f));
  const allowedBoundaries = new Set(['ship', 'pr', 'verify', 'release', 'preview']);

  if (force) {
    return { shouldProbe: true, boundary: cleanBoundary, uiFiles, reason: 'Probe forced explicitly.' };
  }
  if (!allowedBoundaries.has(cleanBoundary)) {
    return {
      shouldProbe: false,
      boundary: cleanBoundary,
      uiFiles,
      reason: `Boundary "${cleanBoundary}" does not trigger live dev-server probing.`,
    };
  }
  if (uiFiles.length === 0) {
    return {
      shouldProbe: false,
      boundary: cleanBoundary,
      uiFiles,
      reason: 'No UI files changed in this session.',
    };
  }
  return {
    shouldProbe: true,
    boundary: cleanBoundary,
    uiFiles,
    reason: `${uiFiles.length} UI file(s) changed at "${cleanBoundary}" boundary.`,
  };
}

/**
 * Allowlist strictly loopback HTTP/HTTPS URLs for local dev-server probing (SSRF guard).
 */
export function validateLocalDevServerUrl(rawUrl = '') {
  const input = String(rawUrl || '').trim();
  if (!input) {
    return { ok: false, url: '', error: 'devServerUrl is required.' };
  }
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    return { ok: false, url: '', error: `Invalid devServerUrl: "${input}".` };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, url: '', error: `Unsupported protocol "${parsed.protocol}". Only http/https loopback URLs are allowed.` };
  }
  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  if (!isLoopback) {
    return { ok: false, url: '', error: `Blocked non-loopback devServerUrl host "${host}".` };
  }
  return { ok: true, url: parsed.toString() };
}

/**
 * Extract lightweight deterministic DOM/error signals from HTML returned by a local dev server.
 */
export function extractDeterministicDomProbeFromHtml(
  htmlBody = '',
  { httpStatus = 0, url = '', consoleErrors = [] } = {}
) {
  const html = String(htmlBody || '');
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const bodyText = (bodyMatch ? bodyMatch[1] : html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const errs = (Array.isArray(consoleErrors) ? consoleErrors : []).map(e => String(e || '').trim()).filter(Boolean);
  const hasOverlay = /vite-error-overlay|__next_error__|data-nextjs-dialog|webpack-dev-server-client-overlay/i.test(html);
  const hasRootMount = /id=["'](?:root|app|__next)["']/i.test(html);
  const httpOk = httpStatus >= 200 && httpStatus < 400;
  const isBlank = bodyText.length < 12 && !hasRootMount;

  return {
    ok: httpOk && errs.length === 0 && !hasOverlay && !isBlank,
    url,
    httpStatus,
    httpOk,
    title,
    textLength: bodyText.length,
    hasRootMount,
    hasErrorOverlay: hasOverlay,
    isBlank,
    consoleErrorCount: errs.length,
    consoleErrors: errs.slice(0, 12),
    durationMs: 0,
  };
}

/**
 * Decide whether to escalate from cheap HTML probe to a Playwright screenshot.
 */
export function decideVisualScreenshotEscalation({
  boundaryResult = null,
  deterministicProbe = null,
  needsVisualConfirmation = false,
} = {}) {
  if (!boundaryResult?.shouldProbe) {
    return { escalate: false, reason: 'Boundary probe skipped.' };
  }
  if (needsVisualConfirmation) {
    return { escalate: true, reason: 'Explicit visual confirmation requested.' };
  }
  if (!deterministicProbe) {
    return { escalate: true, reason: 'No deterministic probe result available.' };
  }
  if (!deterministicProbe.httpOk) {
    return { escalate: true, reason: `HTTP ${deterministicProbe.httpStatus || 0} response warrants visual inspection.` };
  }
  if (deterministicProbe.hasErrorOverlay) {
    return { escalate: true, reason: 'Dev-server error overlay detected.' };
  }
  if (deterministicProbe.consoleErrorCount > 0) {
    return { escalate: true, reason: `${deterministicProbe.consoleErrorCount} console/fetch error(s) detected.` };
  }
  if (deterministicProbe.isBlank) {
    return { escalate: true, reason: 'Blank or empty rendered HTML body.' };
  }
  return { escalate: false, reason: 'Deterministic HTML probe passed cleanly.' };
}
