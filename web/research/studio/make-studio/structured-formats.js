/**
 * Structured Make Studio formats (Slides, Live-Formula Sheets, KPI Dashboards)
 * plus block extraction and inline targeted comment management.
 */
import { normalizeDeliverableType } from './catalog.js';
import { MD_TABLE_SEP_RE, buildMakeRefinementPrompt, csvEscapeCell, extractMarkdownTableToCsv, splitMarkdownTableRow, } from './prompts-diff.js';
function extractJsonObjectOrArray(rawText = '') {
    const s = String(rawText || '').trim();
    if (!s)
        return null;
    const fence = s.match(/```(?:json)?\s*\n?([\s\S]*?)```/i);
    const candidate = fence ? fence[1].trim() : s;
    try {
        return JSON.parse(candidate);
    }
    catch { }
    const firstBrace = candidate.indexOf('{');
    const firstBracket = candidate.indexOf('[');
    const spans = [];
    if (firstBracket >= 0) {
        const lastBracket = candidate.lastIndexOf(']');
        if (lastBracket > firstBracket)
            spans.push([firstBracket, lastBracket]);
    }
    if (firstBrace >= 0) {
        const lastBrace = candidate.lastIndexOf('}');
        if (lastBrace > firstBrace)
            spans.push([firstBrace, lastBrace]);
    }
    spans.sort((a, b) => a[0] - b[0]);
    for (const [start, end] of spans) {
        try {
            return JSON.parse(candidate.slice(start, end + 1));
        }
        catch { }
    }
    return null;
}
export function parseSlideDeck(rawContent = '', fallbackTitle = 'Presentation Deck') {
    const title = String(fallbackTitle || 'Presentation Deck').trim() || 'Presentation Deck';
    const parsed = extractJsonObjectOrArray(rawContent);
    if (parsed && typeof parsed === 'object') {
        const rawSlides = (Array.isArray(parsed) ? parsed : Array.isArray(parsed.slides) ? parsed.slides : []).filter((s) => Boolean(s && typeof s === 'object' && !Array.isArray(s)));
        if (rawSlides.length) {
            return {
                title: String(parsed.title || title).trim() || title,
                slides: rawSlides.map((s, idx) => ({
                    title: String(s?.title || s?.heading || `Slide ${idx + 1}`).trim(),
                    subtitle: String(s?.subtitle || '').trim(),
                    bullets: Array.isArray(s?.bullets)
                        ? s.bullets.map((b) => String(b || '').trim()).filter(Boolean)
                        : typeof s?.body === 'string'
                            ? s.body.split('\n').map((l) => l.replace(/^[-*•]\s*/, '').trim()).filter(Boolean)
                            : [],
                    callout: String(s?.callout || '').trim(),
                    speakerNotes: String(s?.speakerNotes || s?.notes || '').trim(),
                })),
            };
        }
        if (Array.isArray(parsed)) {
            return {
                title,
                slides: [{ title, subtitle: 'Overview', bullets: ['Add slide takeaways here.'], callout: '', speakerNotes: '' }],
            };
        }
    }
    const normalized = String(rawContent || '').replace(/\r\n/g, '\n').trim();
    if (!normalized) {
        return {
            title,
            slides: [{ title, subtitle: 'Overview', bullets: ['Add slide takeaways here.'], callout: '', speakerNotes: '' }],
        };
    }
    const chunks = normalized.includes('\n---')
        ? normalized.split(/\n-{3,}\n/)
        : normalized.split(/(?=^#{1,3}\s+)/m).filter(c => c.trim());
    const slides = (chunks.length ? chunks : [normalized]).map((chunk, idx) => {
        const lines = chunk.split('\n').map(l => l.trim()).filter(Boolean);
        let slideTitle = `Slide ${idx + 1}`;
        const bullets = [];
        const notesLines = [];
        let callout = '';
        for (let i = 0; i < lines.length; i++) {
            const ln = lines[i];
            const hMatch = ln.match(/^#{1,4}\s+(.+)$/);
            if (hMatch && i === 0) {
                slideTitle = hMatch[1].trim();
            }
            else if (/^>\s*/.test(ln)) {
                const cleanQ = ln.replace(/^>\s*/, '').trim();
                if (/^(?:note|notes|speaker):/i.test(cleanQ))
                    notesLines.push(cleanQ.replace(/^(?:note|notes|speaker):\s*/i, ''));
                else
                    callout = callout ? `${callout} ${cleanQ}` : cleanQ;
            }
            else if (/^(?:note|notes|speaker\s+notes?|speaker)\s*:/i.test(ln)) {
                notesLines.push(ln.replace(/^(?:note|notes|speaker\s+notes?|speaker)\s*:\s*/i, '').trim());
            }
            else {
                bullets.push(ln.replace(/^(?:[-*•]|\d+[.)])\s*/, '').trim());
            }
        }
        return {
            title: slideTitle,
            subtitle: '',
            bullets: bullets.length ? bullets : [''],
            callout,
            speakerNotes: notesLines.join(' '),
        };
    });
    return { title, slides };
}
export function serializeSlideDeck(deck = {}) {
    const safe = {
        title: String(deck?.title || 'Presentation Deck').trim() || 'Presentation Deck',
        slides: (Array.isArray(deck?.slides) ? deck.slides : []).map((s, idx) => ({
            title: String(s?.title || `Slide ${idx + 1}`).trim() || `Slide ${idx + 1}`,
            subtitle: String(s?.subtitle || '').trim(),
            bullets: (Array.isArray(s?.bullets) ? s.bullets : []).map((b) => String(b ?? '').trim()).filter(Boolean),
            callout: String(s?.callout || '').trim(),
            speakerNotes: String(s?.speakerNotes || '').trim(),
        })),
    };
    if (!safe.slides.length) {
        safe.slides.push({ title: safe.title, subtitle: '', bullets: ['Key takeaway'], callout: '', speakerNotes: '' });
    }
    return JSON.stringify(safe, null, 2);
}
export function columnIndexToLetters(idx = 0) {
    let n = Math.max(0, Math.trunc(Number(idx) || 0));
    let letters = '';
    while (n >= 0) {
        letters = String.fromCharCode(65 + (n % 26)) + letters;
        n = Math.floor(n / 26) - 1;
    }
    return letters;
}
export function columnLettersToIndex(letters = 'A') {
    const clean = String(letters || 'A').trim().toUpperCase();
    if (!/^[A-Z]+$/.test(clean))
        return 0;
    let idx = 0;
    for (let i = 0; i < clean.length; i++) {
        idx = idx * 26 + (clean.charCodeAt(i) - 64);
    }
    return idx - 1;
}
function parseCsvLineSimple(line = '') {
    const cells = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (inQ) {
            if (ch === '"' && line[i + 1] === '"') {
                cur += '"';
                i += 1;
            }
            else if (ch === '"') {
                inQ = false;
            }
            else {
                cur += ch;
            }
        }
        else if (ch === '"') {
            inQ = true;
        }
        else if (ch === ',') {
            cells.push(cur.trim());
            cur = '';
        }
        else {
            cur += ch;
        }
    }
    cells.push(cur.trim());
    return cells;
}
export function parseSheetData(rawContent = '', fallbackTitle = 'Spreadsheet') {
    const title = String(fallbackTitle || 'Spreadsheet').trim() || 'Spreadsheet';
    const parsed = extractJsonObjectOrArray(rawContent);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const cols = Array.isArray(parsed.columns) ? parsed.columns.map((c) => String(c ?? '')) : [];
        const rows = Array.isArray(parsed.rows)
            ? parsed.rows.map((r) => (Array.isArray(r) ? r.map((v) => (v === null || v === undefined ? '' : v)) : []))
            : [];
        if (cols.length || rows.length) {
            const colCount = Math.max(cols.length, ...rows.map((r) => r.length), 1);
            const normCols = Array.from({ length: colCount }, (_, i) => cols[i] ?? `Column ${columnIndexToLetters(i)}`);
            const normRows = rows.map((r) => Array.from({ length: colCount }, (_, i) => (r[i] !== undefined ? r[i] : '')));
            return { title: String(parsed.title || title).trim() || title, columns: normCols, rows: normRows };
        }
    }
    const raw = String(rawContent || '').replace(/\r\n/g, '\n').trim();
    const mdLines = raw.split('\n');
    for (let i = 0; i < mdLines.length - 1; i++) {
        const hdr = splitMarkdownTableRow(mdLines[i]);
        if (hdr && MD_TABLE_SEP_RE.test(mdLines[i + 1])) {
            const rows = [];
            let j = i + 2;
            while (j < mdLines.length && mdLines[j].includes('|')) {
                const rc = splitMarkdownTableRow(mdLines[j]);
                if (!rc)
                    break;
                rows.push(Array.from({ length: hdr.length }, (_, k) => rc[k] ?? ''));
                j += 1;
            }
            return { title, columns: hdr, rows: rows.length ? rows : [Array(hdr.length).fill('')] };
        }
    }
    const csvLines = raw.split('\n').map(l => l.trim()).filter(Boolean);
    if (csvLines.length >= 2 && csvLines[0].includes(',') && csvLines.slice(1).some(l => l.includes(','))) {
        const parsedCsv = csvLines.map(parseCsvLineSimple);
        const colCount = Math.max(...parsedCsv.map(r => r.length), 1);
        const columns = Array.from({ length: colCount }, (_, i) => parsedCsv[0][i] || `Col ${columnIndexToLetters(i)}`);
        const rows = parsedCsv.slice(1).map(r => Array.from({ length: colCount }, (_, i) => r[i] ?? ''));
        return { title, columns, rows: rows.length ? rows : [Array(colCount).fill('')] };
    }
    return {
        title,
        columns: [],
        rows: [],
    };
}
export function serializeSheetData(sheet = {}) {
    const norm = parseSheetData(JSON.stringify(sheet), sheet?.title || 'Spreadsheet');
    return JSON.stringify(norm, null, 2);
}
function tokenizeArithmeticExpr(expr = '') {
    const tokens = [];
    let i = 0;
    while (i < expr.length) {
        const ch = expr[i];
        if (/\s/.test(ch)) {
            i += 1;
            continue;
        }
        if ('+-*/()'.includes(ch)) {
            tokens.push({ type: ch, value: ch });
            i += 1;
            continue;
        }
        if (/[0-9.]/.test(ch)) {
            let numStr = '';
            let dots = 0;
            while (i < expr.length && /[0-9.]/.test(expr[i])) {
                if (expr[i] === '.')
                    dots += 1;
                numStr += expr[i];
                i += 1;
            }
            if (dots > 1 || numStr === '.')
                throw new Error('#VALUE!');
            const n = Number(numStr);
            if (!Number.isFinite(n))
                throw new Error('#VALUE!');
            tokens.push({ type: 'num', value: n });
            continue;
        }
        throw new Error('#NAME?');
    }
    return tokens;
}
function evalSafeArithmetic(expr = '') {
    const tokens = tokenizeArithmeticExpr(expr);
    if (!tokens.length)
        return 0;
    let pos = 0;
    const peek = () => tokens[pos] || null;
    const consume = () => tokens[pos++];
    const parsePrimary = () => {
        const t = peek();
        if (!t)
            throw new Error('#VALUE!');
        if (t.type === '+') {
            consume();
            return parsePrimary();
        }
        if (t.type === '-') {
            consume();
            return -parsePrimary();
        }
        if (t.type === '(') {
            consume();
            const val = parseAddSub();
            if (!peek() || peek().type !== ')')
                throw new Error('#VALUE!');
            consume();
            return val;
        }
        if (t.type === 'num') {
            consume();
            return t.value;
        }
        throw new Error('#VALUE!');
    };
    const parseMulDiv = () => {
        let left = parsePrimary();
        while (peek() && (peek().type === '*' || peek().type === '/')) {
            const op = consume().type;
            const right = parsePrimary();
            if (op === '/') {
                if (right === 0)
                    throw new Error('#DIV/0!');
                left = left / right;
            }
            else {
                left = left * right;
            }
        }
        return left;
    };
    const parseAddSub = () => {
        let left = parseMulDiv();
        while (peek() && (peek().type === '+' || peek().type === '-')) {
            const op = consume().type;
            const right = parseMulDiv();
            left = op === '+' ? left + right : left - right;
        }
        return left;
    };
    const result = parseAddSub();
    if (pos < tokens.length)
        throw new Error('#VALUE!');
    return result;
}
function tryParseMetricNumber(val) {
    if (typeof val === 'number')
        return Number.isFinite(val) ? val : null;
    let raw = String(val ?? '').trim();
    if (!raw)
        return null;
    let isNegative = false;
    const parenM = raw.match(/^([+\-−–]?)\s*\(([^()]+)\)$/);
    if (parenM) {
        isNegative = parenM[1] !== '+';
        raw = parenM[2].trim();
    }
    raw = raw.replace(/(\d)\s*(?:bps|pts|pp|x|%)$/i, '$1').trim();
    const cleaned = raw.replace(/[₹€£$%,\s]/g, '').replace(/[−–]/g, '-').trim();
    if (!cleaned)
        return null;
    const n = Number(cleaned);
    if (!Number.isFinite(n))
        return null;
    return isNegative ? -Math.abs(n) : n;
}
export function evaluateSheetFormulas(sheetInput = {}) {
    const sheet = Array.isArray(sheetInput?.columns) && Array.isArray(sheetInput?.rows)
        ? sheetInput
        : parseSheetData(JSON.stringify(sheetInput));
    const cols = sheet.columns || [];
    const rawRows = sheet.rows || [];
    const memo = new Map();
    const isSheetError = (val) => typeof val === 'string' && /^#[A-Z0-9/_-]+!$/i.test(val.trim());
    const toNumberOrZero = (val) => tryParseMetricNumber(val) ?? 0;
    const readCellRaw = (colIdx, sheetRowOneBased) => {
        if (colIdx < 0 || colIdx >= cols.length || sheetRowOneBased < 1)
            return '';
        if (sheetRowOneBased === 1)
            return cols[colIdx];
        const dataIdx = sheetRowOneBased - 2;
        if (dataIdx < 0 || dataIdx >= rawRows.length)
            return '';
        return rawRows[dataIdx][colIdx] ?? '';
    };
    const evalCell = (colIdx, sheetRowOneBased, stack = new Set()) => {
        const key = `${colIdx}:${sheetRowOneBased}`;
        if (memo.has(key))
            return memo.get(key);
        if (stack.has(key))
            return '#CYCLE!';
        const raw = readCellRaw(colIdx, sheetRowOneBased);
        const str = String(raw ?? '');
        if (sheetRowOneBased === 1 || !str.startsWith('=')) {
            memo.set(key, raw);
            return raw;
        }
        const nextStack = new Set(stack);
        nextStack.add(key);
        const resolveRangeNumericValues = (aRef, bRef) => {
            const m1 = String(aRef).match(/^([A-Z]+)(\d+)$/i);
            const m2 = String(bRef).match(/^([A-Z]+)(\d+)$/i);
            if (!m1 || !m2)
                return [];
            const c1 = columnLettersToIndex(m1[1]);
            const r1 = Number.parseInt(m1[2], 10);
            const c2 = columnLettersToIndex(m2[1]);
            const r2 = Number.parseInt(m2[2], 10);
            const minR = Math.min(r1, r2);
            const maxR = Math.max(r1, r2);
            const minC = Math.min(c1, c2);
            const maxC = Math.max(c1, c2);
            const MAX_RANGE_CELLS = 10_000;
            const cellCount = (maxR - minR + 1) * (maxC - minC + 1);
            if (cellCount > MAX_RANGE_CELLS)
                throw new Error('#LIMIT!');
            const vals = [];
            for (let r = minR; r <= maxR; r++) {
                for (let c = minC; c <= maxC; c++) {
                    const v = evalCell(c, r, nextStack);
                    if (isSheetError(v))
                        throw new Error(v);
                    const parsed = tryParseMetricNumber(v);
                    if (parsed !== null) {
                        vals.push(parsed);
                    }
                }
            }
            return vals;
        };
        const expandArgs = (argListStr) => {
            const nums = [];
            for (const part of String(argListStr || '').split(',').map(p => p.trim()).filter(Boolean)) {
                const rangeM = part.match(/^([A-Z]+\d+)\s*:\s*([A-Z]+\d+)$/i);
                if (rangeM) {
                    nums.push(...resolveRangeNumericValues(rangeM[1], rangeM[2]));
                    continue;
                }
                const cellM = part.match(/^([A-Z]+)(\d+)$/i);
                if (cellM) {
                    const v = evalCell(columnLettersToIndex(cellM[1]), Number.parseInt(cellM[2], 10), nextStack);
                    if (isSheetError(v))
                        throw new Error(v);
                    nums.push(toNumberOrZero(v));
                    continue;
                }
                const n = Number(part);
                if (Number.isFinite(n))
                    nums.push(n);
            }
            return nums;
        };
        try {
            let expr = str.slice(1).trim();
            for (let pass = 0; pass < 6; pass++) {
                let replaced = false;
                expr = expr.replace(/\b(SUM|AVERAGE|AVG|COUNT|MIN|MAX|ROUND)\s*\(([^()]*)\)/gi, (_m, fnName, args) => {
                    replaced = true;
                    const fn = fnName.toUpperCase();
                    if (fn === 'ROUND') {
                        const parts = args.split(',').map((p) => p.trim());
                        const vExpr = parts[0] || '0';
                        const dec = Math.max(0, Math.min(8, Number.parseInt(parts[1] || '2', 10) || 0));
                        const valResolved = vExpr.replace(/\b([A-Z]+)(\d+)\b/gi, (_cm, cl, rw) => {
                            const v = evalCell(columnLettersToIndex(cl), Number.parseInt(rw, 10), nextStack);
                            if (isSheetError(v))
                                throw new Error(v);
                            return String(toNumberOrZero(v));
                        });
                        const num = evalSafeArithmetic(valResolved);
                        if (!Number.isFinite(num))
                            throw new Error('#DIV/0!');
                        return String(Number(num.toFixed(dec)));
                    }
                    const vals = expandArgs(args);
                    if (fn === 'SUM')
                        return String(vals.reduce((a, b) => a + b, 0));
                    if (fn === 'AVERAGE' || fn === 'AVG')
                        return String(vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0);
                    if (fn === 'COUNT')
                        return String(vals.length);
                    if (fn === 'MIN')
                        return String(vals.length ? Math.min(...vals) : 0);
                    if (fn === 'MAX')
                        return String(vals.length ? Math.max(...vals) : 0);
                    return '0';
                });
                if (!replaced)
                    break;
            }
            expr = expr.replace(/\b([A-Z]+)(\d+)\b/gi, (_cm, cl, rw) => {
                const v = evalCell(columnLettersToIndex(cl), Number.parseInt(rw, 10), nextStack);
                if (isSheetError(v))
                    throw new Error(v);
                return String(toNumberOrZero(v));
            });
            const val = evalSafeArithmetic(expr);
            if (!Number.isFinite(val))
                throw new Error('#DIV/0!');
            const rounded = Math.round(val * 10000) / 10000;
            memo.set(key, rounded);
            return rounded;
        }
        catch (err) {
            const errCode = err?.message && String(err.message).startsWith('#') ? String(err.message) : '#ERR!';
            memo.set(key, errCode);
            return errCode;
        }
    };
    const evaluatedRows = rawRows.map((_row, rIdx) => cols.map((_, cIdx) => evalCell(cIdx, rIdx + 2)));
    return {
        title: sheet.title || 'Spreadsheet',
        columns: cols,
        rows: rawRows,
        evaluatedRows,
    };
}
export function sheetToCsv(sheetInput = {}) {
    const evaluated = evaluateSheetFormulas(sheetInput);
    const allRows = [evaluated.columns, ...evaluated.evaluatedRows];
    return allRows.map(row => row.map(csvEscapeCell).join(',')).join('\n');
}
function parseMetricNumber(val) {
    return tryParseMetricNumber(val) ?? 0;
}
export function parseDashboardData(rawContent = '', fallbackTitle = 'Data Dashboard') {
    const title = String(fallbackTitle || 'Data Dashboard').trim() || 'Data Dashboard';
    const parsed = extractJsonObjectOrArray(rawContent);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return {
            title: String(parsed.title || title).trim() || title,
            subtitle: String(parsed.subtitle || '').trim(),
            kpis: (Array.isArray(parsed.kpis) ? parsed.kpis : []).map((k) => ({
                label: String(k?.label || 'Metric').trim(),
                value: String(k?.value ?? '0').trim(),
                delta: String(k?.delta || '').trim(),
                tone: ['ok', 'warn', 'err'].includes(String(k?.tone || '').toLowerCase()) ? String(k.tone).toLowerCase() : '',
            })),
            charts: (Array.isArray(parsed.charts) ? parsed.charts : []).map((c) => ({
                title: String(c?.title || 'Chart').trim(),
                type: String(c?.type || 'bar').toLowerCase() === 'line' ? 'line' : 'bar',
                unit: String(c?.unit || '').trim(),
                labels: Array.isArray(c?.labels) ? c.labels.map((l) => String(l ?? '')) : [],
                values: Array.isArray(c?.values) ? c.values.map(parseMetricNumber) : [],
            })),
            insights: (Array.isArray(parsed.insights) ? parsed.insights : Array.isArray(parsed.notes) ? parsed.notes : [])
                .map((n) => String(n ?? '').trim())
                .filter(Boolean),
        };
    }
    const csv = extractMarkdownTableToCsv(rawContent);
    const kpis = [];
    const charts = [];
    if (csv) {
        const mdSheet = parseSheetData(rawContent, title);
        const sheet = mdSheet.columns.length >= 2 ? mdSheet : parseSheetData(csv, title);
        const ev = evaluateSheetFormulas(sheet);
        if (sheet.columns.length >= 2 && ev.evaluatedRows.length) {
            charts.push({
                title: `${sheet.columns[1] || 'Series'} by ${sheet.columns[0] || 'Category'}`,
                type: 'bar',
                unit: '',
                labels: ev.evaluatedRows.map((r) => String(r[0] ?? '')),
                values: ev.evaluatedRows.map((r) => parseMetricNumber(r[1])),
            });
            kpis.push({ label: 'Rows Analyzed', value: String(ev.evaluatedRows.length), delta: '', tone: 'ok' }, { label: sheet.columns[1] || 'Series 1', value: String(ev.evaluatedRows[0]?.[1] ?? '—'), delta: '', tone: '' });
        }
    }
    const insights = String(rawContent || '')
        .split('\n')
        .filter(l => /^[-*•]\s+/.test(l.trim()))
        .map(l => l.replace(/^[-*•]\s+/, '').trim())
        .slice(0, 6);
    return { title, subtitle: 'Visual Summary', kpis, charts, insights };
}
export function extractDeliverableBlocks(deliverable = {}) {
    const type = normalizeDeliverableType(deliverable?.type || 'markdown');
    const content = String(deliverable?.content || '');
    if (type === 'slides') {
        const deck = parseSlideDeck(content, deliverable?.title);
        return deck.slides.map((s, idx) => ({
            anchorId: `slide-${idx + 1}`,
            label: `Slide ${idx + 1}: ${s.title}`,
            text: `${s.title} — ${(s.bullets || []).slice(0, 3).join('; ')}`.slice(0, 220),
        }));
    }
    if (type === 'sheet') {
        const sheet = evaluateSheetFormulas(parseSheetData(content, deliverable?.title));
        return sheet.rows.map((r, idx) => ({
            anchorId: `row-${idx + 2}`,
            label: `Row ${idx + 2}: ${String(r[0] || 'Entry')}`,
            text: sheet.columns.map((c, ci) => `${c}: ${sheet.evaluatedRows[idx]?.[ci] ?? ''}`).join(' | ').slice(0, 220),
        }));
    }
    if (type === 'dashboard') {
        const dash = parseDashboardData(content, deliverable?.title);
        const out = [];
        dash.kpis.forEach((k, idx) => out.push({ anchorId: `kpi-${idx + 1}`, label: `KPI: ${k.label}`, text: `${k.label} = ${k.value} ${k.delta}`.trim() }));
        dash.charts.forEach((c, idx) => out.push({ anchorId: `chart-${idx + 1}`, label: `Chart: ${c.title}`, text: `${c.title} (${c.labels.slice(0, 4).join(', ')})` }));
        return out.length ? out : [{ anchorId: 'overview', label: 'Dashboard Overview', text: dash.title }];
    }
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    const blocks = [];
    let curTitle = deliverable?.title || 'Section 1';
    let curLines = [];
    const flush = () => {
        const joined = curLines.join(' ').replace(/\s+/g, ' ').trim();
        if (joined) {
            blocks.push({
                anchorId: `sec-${blocks.length + 1}`,
                label: String(curTitle).slice(0, 64),
                text: joined.slice(0, 220),
            });
        }
        curLines = [];
    };
    for (const ln of lines) {
        const hm = ln.trim().match(/^#{1,4}\s+(.+)$/);
        if (hm) {
            flush();
            curTitle = hm[1].trim();
        }
        else if (ln.trim()) {
            curLines.push(ln.trim());
        }
    }
    flush();
    return blocks.length
        ? blocks.slice(0, 24)
        : [{ anchorId: 'full', label: String(deliverable?.title || 'Deliverable').slice(0, 64), text: content.slice(0, 220) }];
}
export function normalizeDeliverableComments(raw = []) {
    const arr = Array.isArray(raw) ? raw : [];
    const out = [];
    const seen = new Set();
    let autoSeq = 1;
    for (const item of arr) {
        if (!item || typeof item !== 'object')
            continue;
        const text = String(item.text || '').trim().slice(0, 600);
        if (!text)
            continue;
        const explicitId = String(item.id || '').trim().slice(0, 64);
        let id = explicitId;
        if (!id) {
            while (seen.has(`cmt_${autoSeq}`))
                autoSeq += 1;
            id = `cmt_${autoSeq}`;
            autoSeq += 1;
        }
        else if (seen.has(id)) {
            continue;
        }
        seen.add(id);
        out.push({
            id,
            anchorId: String(item.anchorId || 'full').trim().slice(0, 64),
            anchorLabel: String(item.anchorLabel || 'General').trim().slice(0, 120),
            text,
            author: String(item.author || 'You').trim().slice(0, 48),
            resolved: Boolean(item.resolved),
            createdAt: String(item.createdAt || new Date().toISOString()),
        });
    }
    return out;
}
let commentIdSeq = 0;
export function addDeliverableComment(list = [], { anchorId = 'full', anchorLabel = 'General', text = '', author = 'You', nowIso = '' } = {}) {
    const cleanText = String(text || '').trim().slice(0, 600);
    if (!cleanText)
        return { ok: false, error: 'Comment text cannot be empty.', comments: normalizeDeliverableComments(list) };
    const cur = normalizeDeliverableComments(list);
    const existingIds = new Set(cur.map(c => c.id));
    let id = '';
    do {
        commentIdSeq = (commentIdSeq + 1) % 1_000_000;
        id = `cmt_${Date.now().toString(36)}_${commentIdSeq.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    } while (existingIds.has(id));
    const entry = {
        id,
        anchorId: String(anchorId || 'full').trim().slice(0, 64),
        anchorLabel: String(anchorLabel || 'General').trim().slice(0, 120),
        text: cleanText,
        author: String(author || 'You').trim().slice(0, 48),
        resolved: false,
        createdAt: String(nowIso || new Date().toISOString()),
    };
    return { ok: true, entry, comments: [...cur, entry] };
}
export function toggleResolveDeliverableComment(list = [], commentId = '') {
    const id = String(commentId || '').trim();
    return normalizeDeliverableComments(list).map(c => (c.id === id ? { ...c, resolved: !c.resolved } : c));
}
export function deleteDeliverableComment(list = [], commentId = '') {
    const id = String(commentId || '').trim();
    return normalizeDeliverableComments(list).filter(c => c.id !== id);
}
export function buildCommentGroundedRefinePrompt({ deliverable = null, comments = [], instruction = '', currentGroup = null, } = {}) {
    const openComments = normalizeDeliverableComments(comments).filter(c => !c.resolved);
    const extraInst = String(instruction || '').trim();
    if (!openComments.length && !extraInst) {
        return { ok: false, error: 'Add at least one unresolved comment or refinement instruction.' };
    }
    const commentLines = openComments.map((c, i) => `${i + 1}. [Target: ${c.anchorLabel} (${c.anchorId})] ${c.text}`);
    const combined = [
        openComments.length ? `Address each targeted review comment below in context:\n${commentLines.join('\n')}` : '',
        extraInst ? `Additional direction:\n${extraInst}` : '',
    ]
        .filter(Boolean)
        .join('\n\n');
    return buildMakeRefinementPrompt({
        deliverable,
        instruction: combined,
        currentGroup,
    });
}
//# sourceMappingURL=structured-formats.js.map