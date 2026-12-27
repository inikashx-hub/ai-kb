export * from '../web/lib/workspace-core.mjs';

export const DEFAULT_READ_PAGE_LINES = 120;
export const MINIMAL_EDIT_CHURN_WARN_RATIO = 0.4;
export const MINIMAL_EDIT_MIN_LINES = 20;
export const ADAPTIVE_EDIT_SYSTEM_RULE =
  'Adaptive editing rule: prefer write_file for short files (< 120 lines) or high-churn rewrites (>40% changed lines); prefer edit_file (exact or symbol-anchored) for localized changes in larger files.';
export const PREVIEW_BRIDGE_SOURCE = '__aikbPreviewProbeBridge';

const UI_FILE_RE = /\.(?:tsx|jsx|html|htm|css|scss|vue|svelte)$/i;
const AUTO_PROBE_RE = /\.(?:tsx|jsx|html|htm|css|scss|js|mjs|ts|vue|svelte)$/i;

export function normalizeWorkspacePath(rawPath = '') {
  const cleaned = String(rawPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0')) return '';
  const parts = cleaned.split('/').filter(Boolean);
  const out = [];
  for (const part of parts) {
    if (part === '.') continue;
    if (part === '..') return '';
    out.push(part);
  }
  return out.join('/');
}

function parseSymbolHeaderObject(text = '') {
  const raw = String(text || '').trim();
  const m = /^(?:replace\s+)?((?:async\s+)?(?:function|class|const|let|var|method))\s+([A-Za-z_$][A-Za-z0-9_$]*)/i.exec(raw);
  if (!m) return null;
  return {
    raw,
    kind: m[1].replace(/\s+/g, ' ').toLowerCase(),
    name: m[2],
  };
}

export function parseSymbolHeader(text = '') {
  const m = /^\s*replace\s+(?:async\s+)?(?:function|class|const|let|var|method)\s+([A-Za-z_$][A-Za-z0-9_$]*)/i.exec(String(text || ''));
  return m ? m[1] : null;
}

function normalizeWsLine(line = '') {
  return String(line || '').replace(/\s+/g, ' ').trim();
}

function lineIndexToNumber(text = '', idx = 0) {
  let line = 1;
  for (let i = 0; i < idx && i < text.length; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

export function applyExactEdit(source = '', oldText = '', newText = '', opts = {}) {
  const src = String(source ?? '');
  const search = String(oldText ?? '');
  const replace = String(newText ?? '');
  if (!search) return { ok: false, count: 0, matchMode: 'none', after: src, error: 'oldText cannot be empty.' };

  const replaceAll = Boolean(opts.replaceAll);
  const exactParts = src.split(search);
  const exactCount = exactParts.length - 1;
  if (exactCount === 1 || (exactCount > 1 && replaceAll)) {
    const idx = src.indexOf(search);
    const startLine = lineIndexToNumber(src, idx);
    const endLine = startLine + search.split('\n').length - 1;
    return {
      ok: true,
      after: replaceAll ? exactParts.join(replace) : src.replace(search, () => replace),
      count: exactCount,
      matchMode: 'exact',
      startLine,
      endLine,
    };
  }
  if (exactCount > 1) {
    return { ok: false, count: exactCount, matchMode: 'exact', after: src, error: 'Multiple matches found.' };
  }

  if (opts.allowWhitespaceFallback !== false) {
    const normEol = s => s.replace(/\r\n/g, '\n');
    const nSrc = normEol(src);
    const nSearch = normEol(search);
    const eolIdx = nSrc.indexOf(nSearch);
    if (eolIdx >= 0 && nSrc.indexOf(nSearch, eolIdx + 1) < 0) {
      const startLine = lineIndexToNumber(nSrc, eolIdx);
      const endLine = startLine + nSearch.split('\n').length - 1;
      return {
        ok: true,
        after: nSrc.slice(0, eolIdx) + replace + nSrc.slice(eolIdx + nSearch.length),
        count: 1,
        matchMode: 'normalized_eol',
        startLine,
        endLine,
      };
    }

    const srcLines = nSrc.split('\n');
    const needleLines = nSearch.replace(/\n$/, '').split('\n').map(normalizeWsLine);
    if (needleLines.length > 0 && needleLines.some(l => l.length > 0)) {
      const normSrcLines = srcLines.map(normalizeWsLine);
      const hits = [];
      for (let i = 0; i <= normSrcLines.length - needleLines.length; i += 1) {
        let matched = true;
        for (let j = 0; j < needleLines.length; j += 1) {
          if (normSrcLines[i + j] !== needleLines[j]) {
            matched = false;
            break;
          }
        }
        if (matched) hits.push(i);
      }
      if (hits.length === 1) {
        const startIdx = hits[0];
        const nextLines = [
          ...srcLines.slice(0, startIdx),
          ...normEol(replace).replace(/\n$/, '').split('\n'),
          ...srcLines.slice(startIdx + needleLines.length),
        ];
        return {
          ok: true,
          after: nextLines.join('\n'),
          count: 1,
          matchMode: 'whitespace-normalized',
          startLine: startIdx + 1,
          endLine: startIdx + needleLines.length,
        };
      }
      if (hits.length > 1) {
        return {
          ok: false,
          count: hits.length,
          matchMode: 'whitespace-normalized',
          after: src,
          error: `Ambiguous whitespace-normalized match (${hits.length} occurrences).`,
        };
      }
    }
  }
  return { ok: false, count: 0, matchMode: 'none', after: src, error: 'oldText not found.' };
}

function findMatchingBraceEnd(src = '', braceOpen = 0) {
  let depth = 0;
  let inStr = null;
  let inLineComment = false;
  let inBlockComment = false;
  const templateBraceDepth = [];

  for (let i = braceOpen; i < src.length; i += 1) {
    const ch = src[i];
    const next = src[i + 1];
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (inStr === '`') {
      if (ch === '\\') { i += 1; continue; }
      if (ch === '`') { inStr = null; continue; }
      if (ch === '$' && next === '{') {
        templateBraceDepth.push(depth);
        depth += 1;
        inStr = null;
        i += 1;
        continue;
      }
      continue;
    }
    if (inStr) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '/' && next === '/') { inLineComment = true; i += 1; continue; }
    if (ch === '/' && next === '*') { inBlockComment = true; i += 1; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue; }
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (templateBraceDepth.length > 0 && depth === templateBraceDepth[templateBraceDepth.length - 1]) {
        templateBraceDepth.pop();
        inStr = '`';
        continue;
      }
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

export function findSymbolBlock(source = '', symbolHeader = '') {
  const src = String(source ?? '');
  const parsed = parseSymbolHeaderObject(symbolHeader);
  const sym = parsed ? parsed.name : String(symbolHeader || '').trim();
  if (!sym) return { ok: false, error: 'Symbol name required.' };

  const esc = sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`((?:export\\s+(?:default\\s+)?)?(?:async\\s+)?(?:function|class|const|let|var)\\s+${esc}\\b)`);
  const match = re.exec(src);
  if (!match) {
    return { ok: false, error: `Symbol "${sym}" not found.` };
  }
  const start = match.index;
  const braceOpen = src.indexOf('{', start);
  if (braceOpen < 0) {
    return { ok: false, error: `Could not locate body braces for symbol "${sym}".` };
  }
  let end = findMatchingBraceEnd(src, braceOpen);
  if (end < 0) {
    return { ok: false, error: `Unbalanced braces in symbol "${sym}".` };
  }
  let kind = parsed?.kind || '';
  if (!kind) {
    const km = /(?:async\s+)?(?:function|class|const|let|var)/i.exec(match[1]);
    kind = km ? km[0].replace(/\s+/g, ' ').toLowerCase() : 'symbol';
  }
  if ((kind === 'const' || kind === 'let' || kind === 'var') && src[end] === ';') {
    end += 1;
  }
  return {
    ok: true,
    kind,
    name: sym,
    start,
    end,
    startLine: lineIndexToNumber(src, start),
    endLine: lineIndexToNumber(src, Math.max(start, end - 1)),
    text: src.slice(start, end),
  };
}

export function applySymbolEdit(source = '', symbolName = '', newBody = '') {
  const src = String(source ?? '');
  const found = findSymbolBlock(src, symbolName);
  if (!found.ok) {
    return { ok: false, count: 0, matchMode: 'symbol', after: src, error: found.error };
  }
  const after = src.slice(0, found.start) + String(newBody ?? '') + src.slice(found.end);
  return {
    ok: true,
    after,
    count: 1,
    matchMode: 'symbol',
    startLine: found.startLine,
    endLine: found.endLine,
    symbol: { kind: found.kind, name: found.name },
  };
}

export function recommendEditFormat({ lineCount = 0, changedLines = 0, changedRatio = null, hasSymbol = false } = {}) {
  const lines = Math.max(0, Number(lineCount) || 0);
  const ratio = changedRatio !== null && Number.isFinite(Number(changedRatio))
    ? Number(changedRatio)
    : (lines > 0 ? Math.max(0, Number(changedLines) || 0) / lines : 1);
  if (lines < 120 || ratio > MINIMAL_EDIT_CHURN_WARN_RATIO) {
    return {
      format: 'write_file',
      strategy: 'full_rewrite',
      ratio,
      reason: lines < 120 ? 'short_file' : 'high_churn',
    };
  }
  return {
    format: 'edit_file',
    strategy: hasSymbol ? 'symbol' : 'exact',
    ratio,
    reason: hasSymbol ? 'localized_symbol' : 'localized_exact',
  };
}

export function readFileWindow(content = '', opts = {}) {
  const text = String(content ?? '');
  const filePath = String(opts.path || 'file');
  if (!text) {
    return {
      path: filePath,
      startLine: 0,
      endLine: 0,
      totalLines: 0,
      hasMoreBefore: false,
      hasMoreAfter: false,
      nextStartLine: null,
      output: `[${filePath} — empty file (0 lines)]`,
    };
  }
  const allLines = text.replace(/\r\n/g, '\n').split('\n');
  if (allLines.length > 1 && allLines[allLines.length - 1] === '') allLines.pop();
  const totalLines = allLines.length;
  const pageSize = Math.max(1, Math.floor(Number(opts.pageLines) || DEFAULT_READ_PAGE_LINES));
  const startLine = Math.max(1, Math.min(totalLines, Math.floor(Number(opts.startLine) || 1)));
  const endLine = Math.max(
    startLine,
    Math.min(totalLines, Math.floor(Number(opts.endLine) || startLine + pageSize - 1))
  );
  const hasMoreBefore = startLine > 1;
  const hasMoreAfter = endLine < totalLines;
  const nextStartLine = hasMoreAfter ? endLine + 1 : null;
  const body = allLines
    .slice(startLine - 1, endLine)
    .map((line, i) => `${startLine + i}| ${line}`);
  const hints = [];
  if (hasMoreBefore) hints.push(`earlier lines: startLine=1`);
  if (hasMoreAfter) hints.push(`more lines: startLine=${nextStartLine}`);
  const header = `[${filePath} lines ${startLine}-${endLine} of ${totalLines}]`;
  const output = [header, ...body, ...(hints.length ? [`... (${hints.join('; ')})`] : [])].join('\n');
  return {
    path: filePath,
    startLine,
    endLine,
    totalLines,
    hasMoreBefore,
    hasMoreAfter,
    nextStartLine,
    output,
  };
}

export function summarizeSearchHits(files = [], opts = {}) {
  const list = Array.isArray(files) ? files : [];
  const pattern = String(opts.pattern || '');
  const includeSnippets = Boolean(opts.includeSnippets);
  const totalMatches = list.reduce((sum, f) => sum + Number(f?.count || f?.snippets?.length || 0), 0);
  if (list.length === 0 || totalMatches === 0) {
    return {
      ok: true,
      pattern,
      fileCount: 0,
      totalMatches: 0,
      files: [],
      output: `Search "${pattern}": 0 matches found.`,
    };
  }
  const lines = [`Search "${pattern}": ${totalMatches} match(es) across ${list.length} file(s)`];
  for (const item of list) {
    const count = Number(item.count || item.snippets?.length || 0);
    lines.push(`${item.path}: ${count} hit(s)`);
    if (includeSnippets && Array.isArray(item.snippets)) {
      for (const snip of item.snippets) {
        lines.push(`  ${snip.line}| ${snip.text}`);
      }
    }
  }
  return {
    ok: true,
    pattern,
    fileCount: list.length,
    totalMatches,
    files: list,
    output: lines.join('\n'),
  };
}

export function searchWorkspaceFiles(filesInput = new Map(), opts = {}) {
  const pattern = String(opts.pattern || '');
  if (!pattern) {
    return { ok: false, pattern, fileCount: 0, totalMatches: 0, files: [], output: 'Search pattern is required.' };
  }
  const isRegex = Boolean(opts.regex);
  const caseSensitive = Boolean(opts.caseSensitive);
  let re;
  try {
    re = isRegex
      ? new RegExp(pattern, caseSensitive ? '' : 'i')
      : new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? '' : 'i');
  } catch (err) {
    return { ok: false, pattern, fileCount: 0, totalMatches: 0, files: [], output: `Invalid search pattern: ${String(err?.message || err)}` };
  }
  const entries = filesInput instanceof Map
    ? Array.from(filesInput.entries())
    : Object.entries(filesInput || {});
  const results = [];
  for (const [rawPath, content] of entries) {
    const lines = String(content ?? '').replace(/\r\n/g, '\n').split('\n');
    const snippets = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (re.test(lines[i])) {
        snippets.push({ line: i + 1, text: lines[i] });
      }
    }
    if (snippets.length > 0) {
      results.push({ path: String(rawPath).replace(/\\/g, '/'), count: snippets.length, snippets });
    }
  }
  return summarizeSearchHits(results, { pattern, includeSnippets: Boolean(opts.includeSnippets) });
}

export function evaluateDiffFormatTriplets(triplets = [], opts = {}) {
  const list = Array.isArray(triplets) ? triplets : [];
  const applyUnified = typeof opts.applyUnified === 'function' ? opts.applyUnified : null;
  const failures = [];
  const stats = {
    total: list.length,
    searchReplaceExact: { attempted: 0, passed: 0, passRate: 0 },
    searchReplaceAdaptive: { attempted: 0, passed: 0, whitespaceRecovered: 0, passRate: 0 },
    symbolEdit: { attempted: 0, passed: 0, passRate: 0 },
    unifiedDiff: { attempted: 0, passed: 0, passRate: 0 },
  };
  const normOut = s => String(s ?? '').replace(/\r\n/g, '\n').trimEnd();

  for (const t of list) {
    const expected = normOut(t.newCode);
    if (t.oldText !== undefined && t.newText !== undefined) {
      stats.searchReplaceExact.attempted += 1;
      const ex = applyExactEdit(t.oldCode, t.oldText, t.newText, { allowWhitespaceFallback: false });
      if (ex.ok && normOut(ex.after) === expected) stats.searchReplaceExact.passed += 1;

      stats.searchReplaceAdaptive.attempted += 1;
      const ad = applyExactEdit(t.oldCode, t.oldText, t.newText, { allowWhitespaceFallback: true });
      if (ad.ok && normOut(ad.after) === expected) {
        stats.searchReplaceAdaptive.passed += 1;
        if (ad.matchMode === 'whitespace-normalized') stats.searchReplaceAdaptive.whitespaceRecovered += 1;
      } else {
        failures.push({ id: t.id, format: 'searchReplaceAdaptive', error: ad.error || 'output mismatch' });
      }
    }
    if (t.symbol && t.symbolReplacement !== undefined) {
      stats.symbolEdit.attempted += 1;
      const sy = applySymbolEdit(t.oldCode, t.symbol, t.symbolReplacement);
      if (sy.ok && normOut(sy.after) === expected) {
        stats.symbolEdit.passed += 1;
      } else {
        failures.push({ id: t.id, format: 'symbolEdit', error: sy.error || 'output mismatch' });
      }
    }
    if (t.unifiedDiff && applyUnified) {
      stats.unifiedDiff.attempted += 1;
      const un = applyUnified(t.oldCode, t.unifiedDiff);
      if (un?.ok && normOut(un.after ?? un.text ?? un.content) === expected) {
        stats.unifiedDiff.passed += 1;
      } else {
        failures.push({ id: t.id, format: 'unifiedDiff', error: un?.error || 'output mismatch' });
      }
    }
  }
  const rate = b => (b.attempted > 0 ? b.passed / b.attempted : 1);
  stats.searchReplaceExact.passRate = rate(stats.searchReplaceExact);
  stats.searchReplaceAdaptive.passRate = rate(stats.searchReplaceAdaptive);
  stats.symbolEdit.passRate = rate(stats.symbolEdit);
  stats.unifiedDiff.passRate = rate(stats.unifiedDiff);
  return { ok: failures.length === 0, stats, failures };
}

export function computeLineDiff(before = '', after = '', filePath = 'file') {
  const aLines = String(before ?? '').split(/\r?\n/);
  const bLines = String(after ?? '').split(/\r?\n/);
  let prefix = 0;
  while (prefix < aLines.length && prefix < bLines.length && aLines[prefix] === bLines[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < aLines.length - prefix &&
    suffix < bLines.length - prefix &&
    aLines[aLines.length - 1 - suffix] === bLines[bLines.length - 1 - suffix]
  ) suffix++;
  const removed = aLines.slice(prefix, aLines.length - suffix);
  const added = bLines.slice(prefix, bLines.length - suffix);
  const diffLines = [
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    `@@ -${prefix + 1},${removed.length} +${prefix + 1},${added.length} @@`,
    ...removed.map(l => `-${l}`),
    ...added.map(l => `+${l}`),
  ];
  return {
    path: filePath,
    changed: added.length > 0 || removed.length > 0,
    additions: added.length,
    deletions: removed.length,
    diff: diffLines.join('\n'),
  };
}

function scanJsLikeDiagnostics(text = '') {
  const diagnostics = [];
  const stack = [];
  let inStr = null;
  let strStartLine = 1;
  let inLineComment = false;
  let inBlockComment = false;
  let inRegex = false;
  let line = 1;
  let prevNonWs = '';

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '\n') {
      if (inLineComment) inLineComment = false;
      if (inStr === '"' || inStr === "'") {
        diagnostics.push({ line: strStartLine, col: 1, code: 'unclosed-string', message: `line ${strStartLine}: Unclosed string literal (${inStr}).` });
        inStr = null;
      }
      if (inRegex) inRegex = false;
      line += 1;
      continue;
    }
    if (inLineComment) continue;
    if (inBlockComment) {
      if (ch === '*' && next === '/') { inBlockComment = false; i += 1; }
      continue;
    }
    if (inRegex) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === '/') inRegex = false;
      continue;
    }
    if (inStr) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '/' && next === '/') { inLineComment = true; i += 1; continue; }
    if (ch === '/' && next === '*') { inBlockComment = true; i += 1; continue; }
    if (ch === '/' && (prevNonWs === '' || '(=,:;[!&|?{'.includes(prevNonWs))) {
      inRegex = true;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inStr = ch;
      strStartLine = line;
      continue;
    }
    if (ch === '{' || ch === '(' || ch === '[') {
      stack.push({ ch, line });
    } else if (ch === '}' || ch === ')' || ch === ']') {
      const expect = ch === '}' ? '{' : ch === ')' ? '(' : '[';
      const top = stack.pop();
      if (!top || top.ch !== expect) {
        diagnostics.push({ line, col: 1, code: 'unbalanced-delimiter', message: `line ${line}: Unexpected closing "${ch}".` });
      }
    }
    if (!/\s/.test(ch)) prevNonWs = ch;
  }
  if (inStr) {
    diagnostics.push({ line: strStartLine, col: 1, code: 'unclosed-string', message: `line ${strStartLine}: Unclosed string literal (${inStr}).` });
  }
  if (inBlockComment) {
    diagnostics.push({ line, col: 1, code: 'unclosed-comment', message: `line ${line}: Unclosed block comment.` });
  }
  for (const unclosed of stack) {
    diagnostics.push({
      line: unclosed.line,
      col: 1,
      code: 'unbalanced-delimiter',
      message: `line ${unclosed.line}: Unclosed "${unclosed.ch}".`,
    });
  }
  return diagnostics;
}

export function runStaticDiagnostics(content = '', filePath = '') {
  const text = String(content ?? '');
  const ext = String(filePath || '').split('.').pop()?.toLowerCase() || '';
  const diagnostics = [];

  if (ext === 'json') {
    try {
      JSON.parse(text);
    } catch (err) {
      diagnostics.push({ line: 1, col: 1, code: 'json-syntax', message: `line 1: ${String(err?.message || 'Invalid JSON')}` });
    }
  } else if (['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'mts', 'cts'].includes(ext)) {
    diagnostics.push(...scanJsLikeDiagnostics(text));
  } else if (ext === 'css' || ext === 'scss') {
    let depth = 0;
    let openLine = 1;
    let line = 1;
    for (let i = 0; i < text.length; i += 1) {
      if (text[i] === '\n') line += 1;
      if (text[i] === '{') { if (depth === 0) openLine = line; depth += 1; }
      else if (text[i] === '}') depth -= 1;
    }
    if (depth !== 0) {
      diagnostics.push({ line: openLine, col: 1, code: 'css-braces', message: `line ${openLine}: Unbalanced CSS braces (delta ${depth}).` });
    }
  } else if (ext === 'html' || ext === 'htm') {
    const scriptOpens = (text.match(/<script\b[^>]*>/gi) || []).length;
    const scriptCloses = (text.match(/<\/script>/gi) || []).length;
    if (scriptOpens !== scriptCloses) {
      diagnostics.push({ line: 1, col: 1, code: 'html-unclosed-script', message: `line 1: Unclosed <script> tag (${scriptOpens} open, ${scriptCloses} close).` });
    }
    const styleOpens = (text.match(/<style\b[^>]*>/gi) || []).length;
    const styleCloses = (text.match(/<\/style>/gi) || []).length;
    if (styleOpens !== styleCloses) {
      diagnostics.push({ line: 1, col: 1, code: 'html-unclosed-style', message: `line 1: Unclosed <style> tag (${styleOpens} open, ${styleCloses} close).` });
    }
  }

  return {
    ok: diagnostics.length === 0,
    errorCount: diagnostics.length,
    errors: diagnostics,
    diagnostics,
    warnings: [],
    summary: diagnostics.length ? diagnostics.map(d => d.message).join(' ') : 'OK',
  };
}

export function evaluateMinimalEditGuardrail(before = '', after = '', opts = {}) {
  const bLines = String(before ?? '').replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  const bLen = String(before ?? '') === '' ? 0 : bLines.length;
  const d = computeLineDiff(before, after, opts.path || 'file');
  const changedLines = Math.max(d.additions, d.deletions);
  const churn = d.additions + d.deletions;
  const lineChurnRatio = bLen > 0 ? changedLines / bLen : 0;
  const ratio = bLen > 0 ? churn / bLen : 0;
  const warn = Boolean(bLen >= MINIMAL_EDIT_MIN_LINES && lineChurnRatio > MINIMAL_EDIT_CHURN_WARN_RATIO);
  const rejected = Boolean(opts.enforce && warn);
  return {
    ok: !rejected,
    warn,
    rejected,
    additions: d.additions,
    deletions: d.deletions,
    churn,
    ratio,
    lineChurnRatio,
    message: warn
      ? `Minimal-edit guardrail: ${opts.path || 'file'} changed ${Math.round(lineChurnRatio * 100)}% of lines (${changedLines}/${bLen}).`
      : 'OK',
  };
}

export function evaluatePreviewProbeBoundary({ boundary = 'auto', changedFiles = [], force = false } = {}) {
  const uiFiles = (Array.isArray(changedFiles) ? changedFiles : []).filter(f => UI_FILE_RE.test(String(f)));
  const hasUiChanges = uiFiles.length > 0;
  const normBoundary = String(boundary || 'auto').trim().toLowerCase();
  if (force) {
    return { shouldProbe: true, boundary: normBoundary, hasUiChanges, uiFiles, reason: 'forced_probe' };
  }
  if (normBoundary === 'turn' || normBoundary === 'never') {
    return {
      shouldProbe: false,
      boundary: normBoundary,
      hasUiChanges,
      uiFiles,
      reason: normBoundary === 'turn' ? 'non_boundary_turn' : 'disabled',
    };
  }
  if (!hasUiChanges) {
    return { shouldProbe: false, boundary: normBoundary, hasUiChanges: false, uiFiles, reason: 'no_ui_files_changed' };
  }
  return {
    shouldProbe: true,
    boundary: normBoundary,
    hasUiChanges: true,
    uiFiles,
    reason: normBoundary === 'commit' ? 'commit_boundary_ui_changed' : 'ship_boundary_ui_changed',
  };
}

export function validateLocalDevServerUrl(rawUrl = '') {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'Dev server URL must use http or https.' };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, error: 'Dev server URL must not include embedded credentials.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== 'localhost' && host !== '127.0.0.1' && host !== '::1' && host !== '[::1]') {
      return { ok: false, error: 'Dev server probe only permits loopback hosts (localhost / 127.0.0.1).' };
    }
    parsed.hash = '';
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, error: 'Invalid dev server URL.' };
  }
}

export function extractDeterministicDomProbeFromHtml(html = '', opts = {}) {
  const text = String(html || '');
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(text);
  const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(text);
  const bodyHtml = bodyMatch ? bodyMatch[1] : text;
  const hasRoot = /id=["'](?:root|app|__next)["']/i.test(text);
  const hasBody = Boolean(bodyMatch);
  const overlayPatterns = [
    ['vite-error-overlay', /vite-error-overlay/i],
    ['__next_error__', /__next_error__/i],
    ['webpack-dev-server-client-overlay', /webpack-dev-server-client-overlay/i],
  ];
  const detectedOverlays = overlayPatterns
    .filter(([, re]) => re.test(text))
    .map(([name]) => name);
  const errorOverlay =
    detectedOverlays.length > 0 ||
    /(?:SyntaxError|ReferenceError|TypeError)/i.test(text);
  const nodeMatches = bodyHtml.match(/<(?:h[1-6]|p|button|a|input|select|textarea|main|section|article|header|nav|ul|ol|table|form|img|svg|canvas|div)\b/gi) || [];
  const semanticNodes = bodyHtml.match(/<(?:h[1-6]|p|button|a|input|select|textarea|img|svg|canvas|li)\b/gi) || [];
  const nodeCount = semanticNodes.length > 0 ? semanticNodes.length : nodeMatches.length;
  const bodyText = bodyHtml.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, '').trim();
  const blankRender = nodeCount === 0 && !bodyText;
  const consoleErrors = Array.isArray(opts.consoleErrors) ? opts.consoleErrors : [];
  const httpStatus = Number(opts.httpStatus || 0);
  const ok =
    httpStatus >= 200 &&
    httpStatus < 400 &&
    !errorOverlay &&
    !blankRender &&
    consoleErrors.length === 0;
  const issues = [];
  if (httpStatus < 200 || httpStatus >= 400) issues.push(`HTTP ${httpStatus}`);
  if (detectedOverlays.length) issues.push(`overlays=${detectedOverlays.join(',')}`);
  else if (errorOverlay) issues.push('error_overlay');
  if (blankRender) issues.push('blank_render');
  if (consoleErrors.length) issues.push(`consoleErrors=${consoleErrors.length}`);
  const summary = ok
    ? `[DEV-PROBE OK] HTTP ${httpStatus} nodes=${nodeCount} title="${titleMatch ? titleMatch[1].trim().slice(0, 60) : ''}"`
    : `[DEV-PROBE ISSUES] ${issues.join('; ')}`;
  return {
    ok,
    httpStatus,
    url: String(opts.url || ''),
    title: titleMatch ? titleMatch[1].trim().slice(0, 120) : '',
    hasRoot,
    hasBody,
    nodeCount,
    blankRender,
    detectedOverlays,
    errorOverlay,
    consoleErrors,
    bytes: Buffer.byteLength(text, 'utf8'),
    summary,
  };
}

export function decideVisualScreenshotEscalation({ boundaryResult, deterministicProbe, needsVisualConfirmation = false } = {}) {
  if (boundaryResult && !boundaryResult.hasUiChanges) {
    return { escalate: false, reason: 'no_ui_changes' };
  }
  if (needsVisualConfirmation) {
    return { escalate: true, reason: 'visual_confirmation_requested' };
  }
  if (!deterministicProbe?.ok) {
    return { escalate: true, reason: 'deterministic_probe_failed' };
  }
  return { escalate: false, reason: 'deterministic_probe_passed' };
}

export function shouldAutoProbePreview(filePath = '') {
  return AUTO_PROBE_RE.test(String(filePath || ''));
}

export function buildPreviewSrcdoc(filesInput = new Map(), opts = {}) {
  const map = filesInput instanceof Map
    ? new Map(Array.from(filesInput.entries()).map(([k, v]) => [normalizeWorkspacePath(k), String(v ?? '')]))
    : new Map(Object.entries(filesInput || {}).map(([k, v]) => [normalizeWorkspacePath(k), String(v ?? '')]));
  const nonce = String(opts.nonce || 'preview-nonce');
  const preferred = normalizeWorkspacePath(opts.entryPath || '');
  const entryPath = preferred && map.has(preferred)
    ? preferred
    : (map.has('index.html') ? 'index.html' : Array.from(map.keys()).find(p => /\.html?$/i.test(p)) || '');
  const inlinedFiles = [];
  let html = entryPath ? map.get(entryPath) : '<!doctype html><html><head><title>Preview</title></head><body></body></html>';

  html = html.replace(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/gi, (full, href) => {
    const key = normalizeWorkspacePath(href);
    if (!key || !map.has(key)) return full;
    inlinedFiles.push(key);
    const safeCss = map.get(key).replace(/<\/style/gi, '<\\/style');
    return `<style data-inlined="${key}">${safeCss}</style>`;
  });
  html = html.replace(/<script\b[^>]*src=["']([^"']+)["'][^>]*><\/script>/gi, (full, src) => {
    const key = normalizeWorkspacePath(src);
    if (!key || !map.has(key)) return full;
    inlinedFiles.push(key);
    const safeJs = map.get(key).replace(/<\/script/gi, '<\\/script');
    return `<script data-inlined="${key}">${safeJs}</script>`;
  });

  const bridgeTag = `<script data-preview-probe="true" data-nonce="${nonce}">window.${PREVIEW_BRIDGE_SOURCE}={nonce:${JSON.stringify(nonce)}};</script>`;
  const srcdoc = /<\/body>/i.test(html)
    ? html.replace(/<\/body>/i, `${bridgeTag}</body>`)
    : `${html}${bridgeTag}`;

  return {
    ok: true,
    hasHtml: Boolean(entryPath),
    entryPath,
    nonce,
    inlinedFiles,
    srcdoc,
  };
}

function nodeSignature(n) {
  return `${n?.role || ''}|${n?.tag || ''}|${n?.ariaLabel || ''}|${n?.testId || ''}|${n?.text || ''}`;
}

export function diffPreviewSnapshots(prev = null, next = null) {
  const prevNodes = Array.isArray(prev?.nodes) ? prev.nodes : [];
  const nextNodes = Array.isArray(next?.nodes) ? next.nodes : [];
  const prevKeys = new Set(prevNodes.map(nodeSignature));
  const nextKeys = new Set(nextNodes.map(nodeSignature));
  const addedNodes = nextNodes.filter(n => !prevKeys.has(nodeSignature(n)));
  const removedNodes = prevNodes.filter(n => !nextKeys.has(nodeSignature(n)));

  const prevErrs = new Set([
    ...(Array.isArray(prev?.consoleErrors) ? prev.consoleErrors : []),
    ...(Array.isArray(prev?.uncaughtErrors) ? prev.uncaughtErrors : []),
  ]);
  const nextErrs = [
    ...(Array.isArray(next?.consoleErrors) ? next.consoleErrors : []),
    ...(Array.isArray(next?.uncaughtErrors) ? next.uncaughtErrors : []),
  ];
  const newConsoleErrors = nextErrs.filter(e => !prevErrs.has(e));

  const prevZero = prev?.layoutIssues?.zeroSizeInteractive?.length || 0;
  const nextZero = next?.layoutIssues?.zeroSizeInteractive?.length || 0;
  const prevOverlap = prev?.layoutIssues?.overlappingInteractive?.length || 0;
  const nextOverlap = next?.layoutIssues?.overlappingInteractive?.length || 0;
  const layoutDelta = {
    zeroSizeDelta: nextZero - prevZero,
    overlapDelta: nextOverlap - prevOverlap,
  };

  const changed =
    addedNodes.length > 0 ||
    removedNodes.length > 0 ||
    newConsoleErrors.length > 0 ||
    layoutDelta.zeroSizeDelta !== 0 ||
    layoutDelta.overlapDelta !== 0;

  const summary = changed
    ? `DOM diff vs previous: +${addedNodes.length}/-${removedNodes.length} nodes, ${newConsoleErrors.length} new error(s), zeroSizeDelta=${layoutDelta.zeroSizeDelta}, overlapDelta=${layoutDelta.overlapDelta}`
    : 'DOM diff vs previous: no structural, layout, or error changes.';

  return { changed, addedNodes, removedNodes, newConsoleErrors, layoutDelta, summary };
}

export function formatPreviewSnapshot(snapshot = {}, diff = null) {
  const zero = Array.isArray(snapshot?.layoutIssues?.zeroSizeInteractive) ? snapshot.layoutIssues.zeroSizeInteractive : [];
  const overlap = Array.isArray(snapshot?.layoutIssues?.overlappingInteractive) ? snapshot.layoutIssues.overlappingInteractive : [];
  const uncaught = Array.isArray(snapshot?.uncaughtErrors) ? snapshot.uncaughtErrors : [];
  const consoleErrs = Array.isArray(snapshot?.consoleErrors) ? snapshot.consoleErrors : [];
  const hasIssues = Boolean(snapshot?.blankRender || zero.length || overlap.length || uncaught.length || consoleErrs.length);
  const lines = [hasIssues ? '[PREVIEW ISSUES]' : '[PREVIEW OK]'];
  if (snapshot?.title) lines.push(`Title: ${snapshot.title}`);
  for (const n of Array.isArray(snapshot?.nodes) ? snapshot.nodes : []) {
    const label = n.ariaLabel || n.text || '';
    const tid = n.testId ? ` testid="${n.testId}"` : '';
    lines.push(`- [${n.role || n.tag}] "${label}"${tid}`);
  }
  for (const z of zero) lines.push(`- Zero-size interactive element: ${z.label || z.role}`);
  for (const o of overlap) lines.push(`- Overlapping interactive element: ${o.a} vs ${o.b}`);
  for (const e of uncaught) lines.push(`- Uncaught error: ${e}`);
  for (const e of consoleErrs) lines.push(`- Console error: ${e}`);
  if (diff?.summary) lines.push(diff.summary);
  return lines.join('\n');
}
