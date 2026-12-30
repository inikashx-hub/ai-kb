/**
 * Make Studio prompt builders, deliverable versioning, line diffing, CSV/HTML print export,
 * and streaming deliverable extraction.
 */
import { normalizeDeliverableType } from './catalog.js';
export const MAKE_REFINE_PRESETS = [
    {
        id: 'sharpen',
        label: 'Sharpen & Shorten',
        targetFormat: '',
        instruction: 'Tighten wording by ~30%, remove filler, and highlight core formulas, edge cases, and key takeaways cleanly.',
    },
    {
        id: 'examples',
        label: 'Add Worked Examples',
        targetFormat: '',
        instruction: 'Add 2 realistic worked examples with step-by-step analysis and common pitfall warnings.',
    },
    {
        id: 'to_slides',
        label: 'Turn into Slide Deck',
        targetFormat: 'slides',
        instruction: 'Distill this deliverable into a structured JSON slide deck with 5-7 scannable slides, callouts, and speaker notes.',
    },
    {
        id: 'to_sheet',
        label: 'Turn into Spreadsheet',
        targetFormat: 'sheet',
        instruction: 'Extract structured data into a live-formula JSON spreadsheet with =SUM() and =AVG() calculations.',
    },
    {
        id: 'to_table',
        label: 'Convert to Matrix Table',
        targetFormat: 'table',
        instruction: 'Restructure the core rules, conditions, and traps into a clean side-by-side Markdown comparison matrix.',
    },
    {
        id: 'to_html',
        label: 'Make Interactive HTML',
        targetFormat: 'html',
        instruction: 'Transform this deliverable into a self-contained interactive HTML/CSS/JS visualizer with sliders, toggles, and live checks.',
    },
    {
        id: 'to_quiz',
        label: 'Turn into Timed Quiz',
        targetFormat: 'quiz',
        instruction: 'Convert the concepts in this deliverable into a 5-question timed practice quiz JSON.',
    },
];
function escapeHtmlBasic(str = '') {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
function slugArtifactKey(raw = '') {
    return String(raw || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64);
}
export function normalizeMakeAttachment(filename = '', rawText = '', maxChars = 16000) {
    const cleanName = String(filename || 'reference.txt')
        .replace(/[\\/\r\n<>:"|?*]+/g, '_')
        .trim()
        .slice(0, 80) || 'reference.txt';
    const normalized = String(rawText || '').replace(/\r\n/g, '\n').trim();
    const rawLimit = Number(maxChars);
    const limit = Number.isFinite(rawLimit) ? Math.max(500, Math.min(20_000, Math.trunc(rawLimit))) : 16000;
    const truncated = normalized.length > limit;
    const text = truncated ? normalized.slice(0, limit) : normalized;
    return {
        name: cleanName,
        sizeChars: normalized.length,
        truncated,
        text,
    };
}
export function buildMakeCreationPrompt({ prompt = '', format = 'auto', title = '', topicScope = '', attachments = [], } = {}) {
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) {
        return { ok: false, error: 'Describe the deliverable you want to create first.' };
    }
    const cleanFormat = String(format || 'auto').trim().toLowerCase();
    const resolvedFormat = cleanFormat === 'auto' ? 'auto' : normalizeDeliverableType(cleanFormat);
    const cleanTitle = String(title || '').trim().slice(0, 96);
    const cleanScope = String(topicScope || '').trim();
    const cleanAttachments = (Array.isArray(attachments) ? attachments : [])
        .filter(a => a && String(a.text || '').trim())
        .slice(0, 4);
    const lines = [
        cleanTitle
            ? `Create a standalone workspace deliverable titled "${cleanTitle}".`
            : 'Create a standalone workspace deliverable.',
    ];
    if (cleanScope) {
        lines.push(`Focus topic scope: ${cleanScope}.`);
    }
    if (resolvedFormat !== 'auto') {
        const typeAttr = resolvedFormat;
        const titleAttr = escapeHtmlBasic(cleanTitle || 'Deliverable');
        lines.push(`Return the primary output wrapped inside <kb-artifact title="${titleAttr}" type="${typeAttr}">...</kb-artifact> so it opens immediately in the live preview canvas.`);
        if (resolvedFormat === 'quiz') {
            lines.push('Ensure valid JSON with title, timeLimitSec, marksPerQuestion, negativeMark, and questions array inside the quiz artifact. Anchor each question on the correct solution first, then derive every wrong option from one realistic student mistake (sign flip, wrong % base, reading "at least" as "exact", skipping 100%) and REQUIRE a "distractorBugs" array aligned 1-to-1 to options ("" at correctIndex, one concise named misconception per wrong option) kept hidden until grading.');
        }
        else if (resolvedFormat === 'html') {
            lines.push('Make the HTML artifact self-contained with responsive dark-mode styling and interactive controls.');
        }
        else if (resolvedFormat === 'slides') {
            lines.push('Return valid JSON: {"title":"...","slides":[{"title":"...","subtitle":"...","bullets":["..."],"callout":"...","speakerNotes":"..."}]} with 5-8 concise slides.');
        }
        else if (resolvedFormat === 'sheet') {
            lines.push('Return valid JSON: {"title":"...","columns":["Metric","Q1","Q2","Total"],"rows":[["Revenue",120,150,"=SUM(B2:C2)"],["Average","","","=AVG(B2:C2)"]]} using 1-based cell references where row 1 is headers and row 2+ are data rows.');
        }
        else if (resolvedFormat === 'dashboard') {
            lines.push('Return valid JSON: {"title":"...","subtitle":"...","kpis":[{"label":"...","value":"...","delta":"+12%","tone":"ok"}],"charts":[{"title":"...","type":"bar","unit":"","labels":["A","B"],"values":[42,58]}],"insights":["..."]}.');
        }
    }
    else {
        lines.push('Return the primary deliverable wrapped inside a <kb-artifact title="..." type="markdown|slides|sheet|dashboard|table|html|quiz|python|javascript">...</kb-artifact> block using the most effective format for the goal.');
    }
    if (cleanAttachments.length) {
        lines.push('', 'Attached reference files:');
        for (const att of cleanAttachments) {
            const safeName = String(att.name || 'reference.txt').slice(0, 80);
            lines.push(`--- ${safeName} ---`, String(att.text || '').trim(), `--- end ${safeName} ---`);
        }
    }
    lines.push('', `User goal:\n${cleanPrompt}`);
    return {
        ok: true,
        format: resolvedFormat,
        title: cleanTitle || cleanPrompt.slice(0, 48) + (cleanPrompt.length > 48 ? '…' : ''),
        attachmentCount: cleanAttachments.length,
        userText: lines.join('\n'),
    };
}
export function prepareNextDeliverableVersion({ currentItem = null, currentGroup = null, nextContent = '', nextTitle = '', nextType = '', sourceLabel = 'Edited in Make', createdAt = '', newId = '', } = {}) {
    const cleanContent = String(nextContent || '').trim();
    if (!currentItem || !cleanContent) {
        return { ok: false, error: 'Deliverable content cannot be empty.' };
    }
    const versions = Array.isArray(currentGroup?.versions) && currentGroup.versions.length
        ? currentGroup.versions
        : [currentItem];
    const maxVer = versions.reduce((acc, v) => Math.max(acc, Number(v?.version || 1) || 1), 1);
    const artifactKey = String(currentItem.artifactKey || '').trim();
    const parentGroupId = artifactKey ? '' : String(currentItem.parentGroupId || currentItem.id || '').trim();
    return {
        ok: true,
        entry: {
            id: String(newId || `make-edit-${Date.now().toString(36)}`),
            title: String(nextTitle || currentItem.title || 'Untitled Deliverable').trim(),
            type: normalizeDeliverableType(nextType || currentItem.type || 'markdown'),
            content: cleanContent,
            version: maxVer + 1,
            ...(artifactKey ? { artifactKey } : {}),
            ...(parentGroupId ? { parentGroupId } : {}),
            sourceLabel: String(sourceLabel || 'Edited in Make').slice(0, 80),
            createdAt: String(createdAt || ''),
            origin: 'custom',
        },
    };
}
export function buildMakeRefinementPrompt({ deliverable = null, instruction = '', targetFormat = '', currentGroup = null, } = {}) {
    const cleanInst = String(instruction || '').trim();
    if (!deliverable || (!deliverable.content && !deliverable.title)) {
        return { ok: false, error: 'Select a deliverable to iterate on first.' };
    }
    if (!cleanInst) {
        return { ok: false, error: 'Describe how you want to refine or transform this deliverable.' };
    }
    const baseType = normalizeDeliverableType(deliverable.type || 'markdown');
    const requestedFormat = String(targetFormat || '').trim().toLowerCase();
    const resolvedFormat = requestedFormat ? normalizeDeliverableType(requestedFormat) : baseType;
    const isFormatConversion = Boolean(requestedFormat && resolvedFormat !== baseType);
    const formatSuffixLabel = resolvedFormat === 'html'
        ? 'Interactive HTML'
        : resolvedFormat === 'quiz'
            ? 'Timed Quiz'
            : resolvedFormat === 'slides'
                ? 'Slide Deck'
                : resolvedFormat === 'sheet'
                    ? 'Spreadsheet'
                    : resolvedFormat === 'dashboard'
                        ? 'Dashboard'
                        : resolvedFormat === 'table'
                            ? 'Matrix'
                            : resolvedFormat === 'python'
                                ? 'Python Tool'
                                : resolvedFormat === 'javascript'
                                    ? 'JS Tool'
                                    : resolvedFormat.toUpperCase();
    const baseTitle = String(deliverable.title || 'Deliverable').trim();
    const nextTitle = isFormatConversion
        ? `${baseTitle} (${formatSuffixLabel})`.slice(0, 96)
        : baseTitle.slice(0, 96);
    const versions = Array.isArray(currentGroup?.versions) && currentGroup.versions.length
        ? currentGroup.versions
        : [deliverable];
    const maxVer = versions.reduce((acc, v) => Math.max(acc, Number(v?.version || 1) || 1), 1);
    const targetArtifactKey = isFormatConversion
        ? slugArtifactKey(`${baseTitle}-${resolvedFormat}`)
        : String(deliverable.artifactKey || '').trim();
    const targetParentGroupId = !isFormatConversion && !targetArtifactKey
        ? String(deliverable.parentGroupId || deliverable.id || '').trim()
        : '';
    const nextVersion = isFormatConversion ? 1 : maxVer + 1;
    const trimmedSource = String(deliverable.content || '').trim().slice(0, 14000);
    const keyAttr = targetArtifactKey ? ` key="${targetArtifactKey}"` : '';
    const verAttr = !isFormatConversion ? ` version="${nextVersion}"` : '';
    const lines = [
        isFormatConversion
            ? `Transform the existing deliverable "${baseTitle}" (currently ${baseType}) into a new standalone ${resolvedFormat} deliverable titled "${nextTitle}".`
            : `Refine the existing deliverable "${baseTitle}" (${baseType}, currently v${deliverable.version || 1}) to produce v${nextVersion}.`,
        `Return the updated primary deliverable wrapped inside <kb-artifact title="${escapeHtmlBasic(nextTitle)}" type="${resolvedFormat}"${keyAttr}${verAttr}>...</kb-artifact> so it updates the Live Deliverable Canvas cleanly.`,
    ];
    if (resolvedFormat === 'quiz') {
        lines.push('Ensure valid JSON with title, timeLimitSec, marksPerQuestion, negativeMark, and questions array inside the quiz artifact. Anchor each question on the correct solution first, then derive every wrong option from one realistic student mistake (sign flip, wrong % base, reading "at least" as "exact", skipping 100%) and REQUIRE a "distractorBugs" array aligned 1-to-1 to options ("" at correctIndex, one concise named misconception per wrong option) kept hidden until grading.');
    }
    else if (resolvedFormat === 'html') {
        lines.push('Make the HTML artifact self-contained with responsive dark-slate styling and interactive controls.');
    }
    else if (resolvedFormat === 'slides') {
        lines.push('Return valid JSON: {"title":"...","slides":[{"title":"...","subtitle":"...","bullets":["..."],"callout":"...","speakerNotes":"..."}]}.');
    }
    else if (resolvedFormat === 'sheet') {
        lines.push('Return valid JSON: {"title":"...","columns":[...],"rows":[[...]]} supporting =SUM(), =AVG(), and arithmetic formulas.');
    }
    else if (resolvedFormat === 'dashboard') {
        lines.push('Return valid JSON: {"title":"...","subtitle":"...","kpis":[...],"charts":[...],"insights":[...]}.');
    }
    lines.push('', `Refinement instruction:\n${cleanInst}`, '', `Current deliverable content (${baseType}):\n\`\`\`${baseType === 'table' ? 'markdown' : baseType}\n${trimmedSource}\n\`\`\``);
    return {
        ok: true,
        format: resolvedFormat,
        title: nextTitle,
        isFormatConversion,
        lineage: {
            artifactKey: targetArtifactKey,
            parentGroupId: targetParentGroupId,
            version: nextVersion,
            title: nextTitle,
            type: resolvedFormat,
        },
        userText: lines.join('\n'),
    };
}
export function computeDeliverableLineDiff(oldText = '', newText = '') {
    const normOld = String(oldText || '').replace(/\r\n/g, '\n');
    const normNew = String(newText || '').replace(/\r\n/g, '\n');
    const oldLines = normOld === '' ? [] : normOld.split('\n');
    const newLines = normNew === '' ? [] : normNew.split('\n');
    if (normOld === normNew) {
        return {
            addedCount: 0,
            removedCount: 0,
            unchangedCount: oldLines.length,
            isTruncatedFallback: false,
            lines: oldLines.map((text, idx) => ({
                kind: 'ctx',
                oldLine: idx + 1,
                newLine: idx + 1,
                text,
            })),
        };
    }
    let prefixLen = 0;
    const minLen = Math.min(oldLines.length, newLines.length);
    while (prefixLen < minLen && oldLines[prefixLen] === newLines[prefixLen]) {
        prefixLen += 1;
    }
    let suffixLen = 0;
    while (suffixLen < minLen - prefixLen &&
        oldLines[oldLines.length - 1 - suffixLen] === newLines[newLines.length - 1 - suffixLen]) {
        suffixLen += 1;
    }
    const midOld = oldLines.slice(prefixLen, oldLines.length - suffixLen);
    const midNew = newLines.slice(prefixLen, newLines.length - suffixLen);
    const out = [];
    for (let i = 0; i < prefixLen; i++) {
        out.push({ kind: 'ctx', oldLine: i + 1, newLine: i + 1, text: oldLines[i] });
    }
    let addedCount = 0;
    let removedCount = 0;
    let unchangedCount = prefixLen + suffixLen;
    let isTruncatedFallback = false;
    const m = midOld.length;
    const n = midNew.length;
    if (m === 0 && n === 0) {
        // Nothing in the middle
    }
    else if (m * n <= 160000) {
        const stride = n + 1;
        const dp = new Int32Array((m + 1) * stride);
        for (let i = m - 1; i >= 0; i--) {
            const a = midOld[i];
            const rowOffset = i * stride;
            const nextRowOffset = (i + 1) * stride;
            for (let j = n - 1; j >= 0; j--) {
                if (a === midNew[j]) {
                    dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
                }
                else {
                    const down = dp[nextRowOffset + j];
                    const right = dp[rowOffset + j + 1];
                    dp[rowOffset + j] = down >= right ? down : right;
                }
            }
        }
        let i = 0;
        let j = 0;
        while (i < m && j < n) {
            if (midOld[i] === midNew[j]) {
                out.push({
                    kind: 'ctx',
                    oldLine: prefixLen + i + 1,
                    newLine: prefixLen + j + 1,
                    text: midOld[i],
                });
                unchangedCount += 1;
                i += 1;
                j += 1;
            }
            else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
                out.push({ kind: 'del', oldLine: prefixLen + i + 1, newLine: null, text: midOld[i] });
                removedCount += 1;
                i += 1;
            }
            else {
                out.push({ kind: 'add', oldLine: null, newLine: prefixLen + j + 1, text: midNew[j] });
                addedCount += 1;
                j += 1;
            }
        }
        while (i < m) {
            out.push({ kind: 'del', oldLine: prefixLen + i + 1, newLine: null, text: midOld[i] });
            removedCount += 1;
            i += 1;
        }
        while (j < n) {
            out.push({ kind: 'add', oldLine: null, newLine: prefixLen + j + 1, text: midNew[j] });
            addedCount += 1;
            j += 1;
        }
    }
    else {
        isTruncatedFallback = true;
        for (let i = 0; i < m; i++) {
            out.push({ kind: 'del', oldLine: prefixLen + i + 1, newLine: null, text: midOld[i] });
            removedCount += 1;
        }
        for (let j = 0; j < n; j++) {
            out.push({ kind: 'add', oldLine: null, newLine: prefixLen + j + 1, text: midNew[j] });
            addedCount += 1;
        }
    }
    for (let k = 0; k < suffixLen; k++) {
        const oIdx = oldLines.length - suffixLen + k;
        const nIdx = newLines.length - suffixLen + k;
        out.push({
            kind: 'ctx',
            oldLine: oIdx + 1,
            newLine: nIdx + 1,
            text: oldLines[oIdx],
        });
    }
    return {
        addedCount,
        removedCount,
        unchangedCount,
        isTruncatedFallback,
        lines: out,
    };
}
export function splitMarkdownTableRow(line = '') {
    const trimmed = String(line || '').trim();
    if (!trimmed.includes('|'))
        return null;
    let body = trimmed;
    if (body.startsWith('|'))
        body = body.slice(1);
    if (body.endsWith('|') && !body.endsWith('\\|'))
        body = body.slice(0, -1);
    const cells = [];
    let cur = '';
    for (let i = 0; i < body.length; i++) {
        if (body[i] === '\\' && body[i + 1] === '|') {
            cur += '|';
            i += 1;
        }
        else if (body[i] === '|') {
            cells.push(cur.trim());
            cur = '';
        }
        else {
            cur += body[i];
        }
    }
    cells.push(cur.trim());
    return cells.length >= 2 ? cells : null;
}
export function csvEscapeCell(val = '') {
    const raw = String(val ?? '');
    const trimmedStart = raw.replace(/^[ \t\r\n]+/, '');
    const isSafeNegativeNumber = (typeof val === 'number' && Number.isFinite(val)) || /^-\d+(?:\.\d+)?$/.test(raw);
    const str = !isSafeNegativeNumber && (/^[=+\-@\t\r]/.test(raw) || /^[=+\-@]/.test(trimmedStart)) ? `'${raw}` : raw;
    if (/[",\r\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}
export const MD_TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;
export function extractMarkdownTableToCsv(markdown = '') {
    const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
    const tables = [];
    for (let i = 0; i < lines.length - 1; i++) {
        const headerCells = splitMarkdownTableRow(lines[i]);
        if (!headerCells)
            continue;
        if (!MD_TABLE_SEP_RE.test(lines[i + 1]))
            continue;
        const sepCells = splitMarkdownTableRow(lines[i + 1]);
        if (!sepCells || sepCells.length < 2)
            continue;
        const colCount = headerCells.length;
        const rows = [headerCells];
        let j = i + 2;
        while (j < lines.length) {
            const rowLine = lines[j];
            if (!rowLine.trim() || !rowLine.includes('|'))
                break;
            const rowCells = splitMarkdownTableRow(rowLine);
            if (!rowCells)
                break;
            const normalized = [];
            const rowLen = Math.max(colCount, rowCells.length);
            for (let c = 0; c < rowLen; c++) {
                normalized.push(rowCells[c] !== undefined ? rowCells[c] : '');
            }
            rows.push(normalized);
            j += 1;
        }
        if (rows.length >= 2) {
            tables.push(rows);
        }
        i = j;
    }
    if (!tables.length)
        return '';
    return tables
        .map(rows => rows.map(row => row.map(csvEscapeCell).join(',')).join('\n'))
        .join('\n\n');
}
export function buildPrintableDeliverableHtml(deliverable = {}, renderedHtml = '') {
    const title = escapeHtmlBasic(deliverable?.title || 'Workspace Deliverable');
    const type = escapeHtmlBasic(String(deliverable?.type || 'markdown').toUpperCase());
    const version = `v${Number(deliverable?.version || 1) || 1}`;
    const sourceLabel = escapeHtmlBasic(deliverable?.sourceLabel || 'Make Studio');
    const createdAt = escapeHtmlBasic(deliverable?.createdAt || '');
    const metaLine = [type, version, sourceLabel, createdAt].filter(Boolean).join(' · ');
    const rawBody = renderedHtml
        ? String(renderedHtml)
            .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
            .replace(/<(?:iframe|object|embed|svg|form)\b[^>]*>[\s\S]*?<\/(?:iframe|object|embed|svg|form)>/gi, '')
            .replace(/<(?:iframe|object|embed|svg|form|meta|base|link)\b[^>]*\/?>/gi, '')
            .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
            .replace(/\s+(href|src|action|formaction)\s*=\s*(?:"\s*(?:javascript|vbscript|data):[^"]*"|'\s*(?:javascript|vbscript|data):[^']*'|(?:\s*(?:javascript|vbscript|data):[^\s>]*))/gi, '')
        : `<pre>${escapeHtmlBasic(deliverable?.content || '')}</pre>`;
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: https: blob:; font-src data: https:;" />
<title>${title}</title>
<style>
  @page { margin: 16mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px 28px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    color: #0f172a;
    background: #ffffff;
    line-height: 1.55;
    font-size: 13.5px;
  }
  .print-header {
    border-bottom: 2px solid #cbd5e1;
    padding-bottom: 10px;
    margin-bottom: 18px;
  }
  .print-title {
    margin: 0 0 4px 0;
    font-size: 20px;
    font-weight: 700;
    color: #0f172a;
  }
  .print-meta {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
    color: #475569;
  }
  h1, h2, h3, h4 { color: #0f172a; margin: 16px 0 8px; page-break-after: avoid; }
  p, ul, ol { margin: 8px 0; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 12.5px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f1f5f9; font-weight: 600; }
  pre, code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 4px;
  }
  pre { padding: 10px 12px; white-space: pre-wrap; word-break: break-word; font-size: 12px; }
  code { padding: 1px 4px; font-size: 12px; }
  blockquote { border-left: 3px solid #94a3b8; margin: 10px 0; padding: 4px 12px; color: #334155; }
</style>
</head>
<body>
  <header class="print-header">
    <h1 class="print-title">${title}</h1>
    <div class="print-meta">${metaLine}</div>
  </header>
  <main class="print-body">${rawBody}</main>
</body>
</html>`;
}
function parseSimpleTagAttrs(attrStr = '') {
    const attrs = {};
    const re = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
    let m;
    while ((m = re.exec(String(attrStr || ''))) !== null) {
        attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
    }
    return attrs;
}
export function extractStreamingDeliverablePreview(rawStreamText = '', fallbackTitle = '', fallbackFormat = 'auto') {
    const cleaned = String(rawStreamText || '')
        .replace(/\r\n/g, '\n')
        .replace(/<kb-memory\b[^>]*>[\s\S]*?<\/kb-memory>/gi, '')
        .replace(/<kb-memory\b[^>]*>[\s\S]*$/i, '')
        .replace(/<kb-wait\b[^>]*>[\s\S]*?<\/kb-wait>/gi, '')
        .replace(/<kb-wait\b[^>]*>[\s\S]*$/i, '')
        .trim();
    const resolvedFallbackType = fallbackFormat && fallbackFormat !== 'auto'
        ? normalizeDeliverableType(fallbackFormat)
        : 'markdown';
    const defaultTitle = String(fallbackTitle || 'Live Draft').trim() || 'Live Draft';
    const openTagMatches = [...cleaned.matchAll(/<(kb-artifact|artifact)\b((?:"[^"]*"|'[^']*'|[^>])*)>/gi)];
    for (let i = openTagMatches.length - 1; i >= 0; i--) {
        const m = openTagMatches[i];
        const tagName = m[1].toLowerCase();
        const afterStart = (m.index ?? 0) + m[0].length;
        const afterText = cleaned.slice(afterStart);
        const closeRe = new RegExp(`</${tagName}>`, 'i');
        const closeMatch = closeRe.exec(afterText);
        const attrs = parseSimpleTagAttrs(m[2] || '');
        const title = String(attrs.title || defaultTitle).trim() || defaultTitle;
        const type = normalizeDeliverableType(attrs.type || resolvedFallbackType);
        const preambleText = cleaned.slice(0, m.index ?? 0).trim();
        if (!closeMatch) {
            const content = afterText.replace(/^\n/, '');
            return {
                isArtifactOpen: true,
                isClosed: false,
                title,
                type,
                content,
                preambleText,
                charCount: content.length,
                lineCount: content ? content.split('\n').length : 0,
            };
        }
        if (i === openTagMatches.length - 1) {
            const content = afterText.slice(0, closeMatch.index).trim();
            return {
                isArtifactOpen: true,
                isClosed: true,
                title,
                type,
                content,
                preambleText,
                charCount: content.length,
                lineCount: content ? content.split('\n').length : 0,
            };
        }
    }
    const fenceStart = cleaned.lastIndexOf('```artifact');
    if (fenceStart >= 0) {
        const afterFence = cleaned.slice(fenceStart + 11);
        const nlIdx = afterFence.indexOf('\n');
        const header = nlIdx >= 0 ? afterFence.slice(0, nlIdx).trim() : '';
        const body = nlIdx >= 0 ? afterFence.slice(nlIdx + 1) : '';
        const closeFence = body.indexOf('```');
        const attrs = parseSimpleTagAttrs(header);
        const title = String(attrs.title || (!header.includes('=') && header ? header : defaultTitle)).trim() || defaultTitle;
        const type = normalizeDeliverableType(attrs.type || resolvedFallbackType);
        const content = closeFence >= 0 ? body.slice(0, closeFence).trim() : body;
        return {
            isArtifactOpen: true,
            isClosed: closeFence >= 0,
            title,
            type,
            content,
            preambleText: cleaned.slice(0, fenceStart).trim(),
            charCount: content.length,
            lineCount: content ? content.split('\n').length : 0,
        };
    }
    return {
        isArtifactOpen: false,
        isClosed: false,
        title: defaultTitle,
        type: resolvedFallbackType,
        content: cleaned,
        preambleText: cleaned,
        charCount: cleaned.length,
        lineCount: cleaned ? cleaned.split('\n').length : 0,
    };
}
//# sourceMappingURL=prompts-diff.js.map