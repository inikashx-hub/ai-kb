export * from '../web/lib/workspace-core.mjs';

export function parseSymbolHeader(text = '') {
  const m = /^\s*replace\s+(?:async\s+)?(?:function|class|const|let|var|method)\s+([A-Za-z_$][A-Za-z0-9_$]*)/i.exec(String(text || ''));
  return m ? m[1] : null;
}

export function applyExactEdit(source = '', oldText = '', newText = '', opts = {}) {
  const src = String(source ?? '');
  const search = String(oldText ?? '');
  const replace = String(newText ?? '');
  if (!search) return { ok: false, count: 0, matchMode: 'none', error: 'oldText cannot be empty.' };

  const replaceAll = Boolean(opts.replaceAll);
  const exactParts = src.split(search);
  const exactCount = exactParts.length - 1;
  if (exactCount === 1 || (exactCount > 1 && replaceAll)) {
    return {
      ok: true,
      after: replaceAll ? exactParts.join(replace) : src.replace(search, () => replace),
      count: exactCount,
      matchMode: 'exact',
    };
  }
  if (exactCount > 1) {
    return { ok: false, count: exactCount, matchMode: 'exact', error: 'Multiple matches found.' };
  }

  if (opts.allowWhitespaceFallback !== false) {
    const norm = s => s.replace(/\r\n/g, '\n');
    const nSrc = norm(src);
    const nSearch = norm(search);
    const nIdx = nSrc.indexOf(nSearch);
    if (nIdx >= 0) {
      return {
        ok: true,
        after: nSrc.slice(0, nIdx) + replace + nSrc.slice(nIdx + nSearch.length),
        count: 1,
        matchMode: 'normalized_eol',
      };
    }
  }
  return { ok: false, count: 0, matchMode: 'none', error: 'oldText not found.' };
}

export function applySymbolEdit(source = '', symbolName = '', newBody = '') {
  const src = String(source ?? '');
  const sym = String(symbolName || '').trim();
  if (!sym) return { ok: false, count: 0, matchMode: 'none', error: 'Symbol name required.' };
  const esc = sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`((?:export\\s+)?(?:async\\s+)?(?:function|class|const|let|var)\\s+${esc}\\b)`);
  const match = re.exec(src);
  if (!match) {
    return { ok: false, count: 0, matchMode: 'symbol', error: `Symbol "${sym}" not found.` };
  }
  const start = match.index;
  const braceOpen = src.indexOf('{', start);
  if (braceOpen < 0) {
    return { ok: false, count: 0, matchMode: 'symbol', error: `Could not locate body braces for symbol "${sym}".` };
  }
  let depth = 0;
  let end = -1;
  for (let i = braceOpen; i < src.length; i++) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  if (end < 0) {
    return { ok: false, count: 0, matchMode: 'symbol', error: `Unbalanced braces in symbol "${sym}".` };
  }
  const after = src.slice(0, start) + String(newBody ?? '') + src.slice(end);
  return { ok: true, after, count: 1, matchMode: 'symbol' };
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
    additions: added.length,
    deletions: removed.length,
    diff: diffLines.join('\n'),
  };
}

export function runStaticDiagnostics(content = '', filePath = '') {
  const text = String(content ?? '');
  const ext = String(filePath || '').split('.').pop()?.toLowerCase() || '';
  const errors = [];
  if (ext === 'json') {
    try {
      JSON.parse(text);
    } catch (err) {
      errors.push({ line: 1, col: 1, message: String(err?.message || 'Invalid JSON') });
    }
  } else if (['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'mts', 'cts'].includes(ext)) {
    let braces = 0;
    let parens = 0;
    let brackets = 0;
    let inStr = null;
    let inLineComment = false;
    let inBlockComment = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const next = text[i + 1];
      if (inLineComment) {
        if (ch === '\n') inLineComment = false;
        continue;
      }
      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          i++;
        }
        continue;
      }
      if (inStr) {
        if (ch === '\\') { i++; continue; }
        if (ch === inStr) inStr = null;
        continue;
      }
      if (ch === '/' && next === '/') { inLineComment = true; i++; continue; }
      if (ch === '/' && next === '*') { inBlockComment = true; i++; continue; }
      if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue; }
      if (ch === '{') braces++;
      else if (ch === '}') braces--;
      else if (ch === '(') parens++;
      else if (ch === ')') parens--;
      else if (ch === '[') brackets++;
      else if (ch === ']') brackets--;
    }
    if (braces !== 0) errors.push({ line: 1, col: 1, message: `Unbalanced curly braces (delta ${braces}).` });
    if (parens !== 0) errors.push({ line: 1, col: 1, message: `Unbalanced parentheses (delta ${parens}).` });
    if (brackets !== 0) errors.push({ line: 1, col: 1, message: `Unbalanced square brackets (delta ${brackets}).` });
  }
  return {
    ok: errors.length === 0,
    errors,
    warnings: [],
    summary: errors.length ? errors.map(e => e.message).join(' ') : 'OK',
  };
}

export function evaluateMinimalEditGuardrail(before = '', after = '', opts = {}) {
  const bLen = String(before ?? '').split(/\r?\n/).length;
  const aLen = String(after ?? '').split(/\r?\n/).length;
  const d = computeLineDiff(before, after, opts.path || 'file');
  const churn = d.additions + d.deletions;
  const ratio = bLen > 0 ? churn / bLen : 0;
  const excessive = Boolean(bLen > 60 && churn > 120 && ratio > 0.75);
  return {
    ok: !excessive || !opts.enforce,
    rejected: Boolean(opts.enforce && excessive),
    additions: d.additions,
    deletions: d.deletions,
    churn,
    ratio,
    message: excessive ? `Edit modifies ${churn} lines (${Math.round(ratio * 100)}% of ${opts.path || 'file'}).` : 'OK',
  };
}

const UI_FILE_RE = /\.(?:tsx|jsx|html|css|scss|vue|svelte)$/i;

export function evaluatePreviewProbeBoundary({ boundary = 'auto', changedFiles = [], force = false } = {}) {
  const uiFiles = (Array.isArray(changedFiles) ? changedFiles : []).filter(f => UI_FILE_RE.test(String(f)));
  const shouldProbe = Boolean(force) || boundary === 'always' || (boundary !== 'never' && uiFiles.length > 0);
  return {
    shouldProbe,
    boundary,
    uiFiles,
    reason: shouldProbe
      ? `Probing dev server (${force ? 'forced' : `${uiFiles.length} UI file(s) changed`}).`
      : 'No UI files changed in this session.',
  };
}

export function validateLocalDevServerUrl(rawUrl = '') {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'Dev server URL must use http or https.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== 'localhost' && host !== '127.0.0.1' && host !== '::1' && host !== '[::1]') {
      return { ok: false, error: 'Dev server probe only permits loopback hosts (localhost / 127.0.0.1).' };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, error: 'Invalid dev server URL.' };
  }
}

export function extractDeterministicDomProbeFromHtml(html = '', opts = {}) {
  const text = String(html || '');
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(text);
  const hasRoot = /id=["'](?:root|app|__next)["']/i.test(text);
  const hasBody = /<body[^>]*>[\s\S]*?<\/body>/i.test(text);
  const errorOverlay = /(?:vite-error-overlay|__next_error__|SyntaxError|ReferenceError|TypeError)/i.test(text);
  const consoleErrors = Array.isArray(opts.consoleErrors) ? opts.consoleErrors : [];
  const httpStatus = Number(opts.httpStatus || 0);
  const ok = httpStatus >= 200 && httpStatus < 400 && !errorOverlay && consoleErrors.length === 0;
  return {
    ok,
    httpStatus,
    url: String(opts.url || ''),
    title: titleMatch ? titleMatch[1].trim().slice(0, 120) : '',
    hasRoot,
    hasBody,
    errorOverlay,
    consoleErrors,
    bytes: Buffer.byteLength(text, 'utf8'),
  };
}

export function decideVisualScreenshotEscalation({ boundaryResult, deterministicProbe, needsVisualConfirmation = false } = {}) {
  if (needsVisualConfirmation) {
    return { escalate: true, reason: 'Visual confirmation explicitly requested.' };
  }
  if (!deterministicProbe?.ok) {
    return { escalate: true, reason: 'Deterministic DOM/HTTP probe detected an error.' };
  }
  if (boundaryResult?.uiFiles?.length >= 3) {
    return { escalate: true, reason: 'Multiple UI files changed; capturing screenshot verification.' };
  }
  return { escalate: false, reason: 'Deterministic probe passed cleanly.' };
}
