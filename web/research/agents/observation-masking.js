/**
 * Non-destructive Observation Masking for Gemini-format tool loops
 * ("The Complexity Trap: Simple Context Management Beats Summarization", arXiv:2508.21433).
 *
 * Replaces verbose, older `functionResponse.response.result` payloads with compact
 * structured reference stubs on the *prompt copy* sent to the model, leaving the
 * persisted `contents` sequence, HashRope history, and checkpoints untouched.
 */
export const DEFAULT_OBSERVATION_KEEP_LAST_TURNS = 3;
export const DEFAULT_OBSERVATION_MASK_MIN_CHARS = 480;
const MAX_PREVIEW_CHARS = 140;
function safeSerialize(value) {
    if (typeof value === 'string')
        return value;
    try {
        return JSON.stringify(value) ?? '';
    }
    catch {
        return String(value ?? '');
    }
}
function countLines(text) {
    if (!text)
        return 0;
    return text.replace(/\r\n/g, '\n').split('\n').length;
}
function extractTextForPreview(result) {
    if (typeof result === 'string')
        return result;
    if (!result || typeof result !== 'object')
        return safeSerialize(result);
    for (const key of [
        'numberedContent',
        'content',
        'output',
        'stdout',
        'diff',
        'patch',
        'summary',
        'signature',
        'message',
        'text',
    ]) {
        if (typeof result[key] === 'string' && result[key].trim()) {
            return result[key];
        }
    }
    if (Array.isArray(result.files) && result.files.length > 0) {
        return `${result.files.length} file(s): ${result.files
            .slice(0, 4)
            .map((f) => (typeof f === 'string' ? f : f?.path || ''))
            .filter(Boolean)
            .join(', ')}`;
    }
    if (Array.isArray(result.matches) && result.matches.length > 0) {
        return `${result.matches.length} match(es) across workspace`;
    }
    if (Array.isArray(result.locations) && result.locations.length > 0) {
        return `${result.locations.length} location(s): ${result.locations
            .slice(0, 3)
            .map((l) => `${l?.path || ''}:${l?.line || 0}`)
            .join(', ')}`;
    }
    if (Array.isArray(result.symbols) && result.symbols.length > 0) {
        return `${result.symbols.length} symbol(s): ${result.symbols
            .slice(0, 4)
            .map((s) => s?.name || '')
            .filter(Boolean)
            .join(', ')}`;
    }
    return safeSerialize(result);
}
function buildCompactPreview(result) {
    const raw = extractTextForPreview(result);
    const firstLine = String(raw || '')
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map(line => line.trim())
        .find(line => line.length > 0) || '';
    if (firstLine.length <= MAX_PREVIEW_CHARS)
        return firstLine;
    return `${firstLine.slice(0, MAX_PREVIEW_CHARS - 3)}...`;
}
function isErrorLikeResult(result) {
    if (!result || typeof result !== 'object')
        return false;
    if (result.ok === false)
        return true;
    if (result.gated === true || result.minimalEditRejected === true)
        return true;
    if (typeof result.error === 'string' && result.error.trim().length > 0)
        return true;
    const status = Number(result.status);
    if (Number.isFinite(status) && status >= 400)
        return true;
    return false;
}
function buildHintForTool(toolName, filePath) {
    const lower = String(toolName || '').toLowerCase();
    if (lower === 'code_read_file') {
        return filePath
            ? `Re-read via code_read_file({ path: "${filePath}" }) if exact lines are needed.`
            : 'Re-read via code_read_file if exact lines are needed.';
    }
    if (lower === 'code_grep' || lower === 'code_glob') {
        return `Re-run ${toolName} to inspect full results.`;
    }
    if (lower === 'code_diff') {
        return 'Re-run code_diff to inspect the current patch.';
    }
    if (lower === 'code_diagnostics') {
        return 'Re-run code_diagnostics for current error lines.';
    }
    if (lower.startsWith('code_lsp_')) {
        return `Re-run ${toolName} if exact symbol/location details are needed.`;
    }
    if (lower === 'code_exec') {
        return 'Output omitted from older turn; re-run command only if needed.';
    }
    return `Re-run ${toolName || 'tool'} if full output is needed.`;
}
function hasFunctionResponsePart(turn) {
    return Array.isArray(turn?.parts) && turn.parts.some((p) => Boolean(p?.functionResponse));
}
function buildMaskedResultStub(toolName, result, rawSerialized) {
    const isObj = Boolean(result && typeof result === 'object');
    const filePath = isObj && typeof result.path === 'string' ? result.path : '';
    const bodyForLines = isObj
        ? extractTextForPreview({ content: result.numberedContent || result.content || result.stdout || result.diff || result.patch || '' })
        : rawSerialized;
    const rawLineSource = isObj
        ? String(result.numberedContent || result.content || result.stdout || result.output || result.diff || result.patch || rawSerialized)
        : rawSerialized;
    const originalLines = countLines(rawLineSource || bodyForLines);
    const countMeta = {};
    if (isObj) {
        if (typeof result.totalLines === 'number')
            countMeta.totalLines = result.totalLines;
        if (typeof result.errorCount === 'number')
            countMeta.errorCount = result.errorCount;
        if (typeof result.count === 'number')
            countMeta.count = result.count;
        if (Array.isArray(result.files))
            countMeta.fileCount = result.files.length;
        if (Array.isArray(result.matches))
            countMeta.matchCount = result.matches.length;
        if (Array.isArray(result.locations))
            countMeta.locationCount = result.locations.length;
        if (Array.isArray(result.symbols))
            countMeta.symbolCount = result.symbols.length;
    }
    return {
        masked: true,
        tool: toolName || 'tool',
        ok: isObj ? result.ok !== false : true,
        ...(filePath ? { path: filePath } : {}),
        ...countMeta,
        originalChars: rawSerialized.length,
        originalLines,
        preview: buildCompactPreview(result),
        hint: buildHintForTool(toolName, filePath),
    };
}
/**
 * Masks older verbose `functionResponse` payloads in a Gemini `contents` array
 * while leaving recent turns, errors, compact outputs, and non-tool turns intact.
 */
export function maskOldToolResponsesForPrompt(contents = [], options = {}) {
    const list = Array.isArray(contents) ? contents : [];
    const enabled = options?.enabled !== false;
    const rawKeep = Number(options?.keepLastTurns);
    const keepLastTurns = Number.isFinite(rawKeep) && rawKeep >= 0
        ? Math.floor(rawKeep)
        : DEFAULT_OBSERVATION_KEEP_LAST_TURNS;
    const rawMin = Number(options?.minChars);
    const minChars = Number.isFinite(rawMin) && rawMin >= 0
        ? Math.floor(rawMin)
        : DEFAULT_OBSERVATION_MASK_MIN_CHARS;
    const forceMask = Boolean(options?.forceMask);
    const toolTurnIndices = [];
    for (let i = 0; i < list.length; i += 1) {
        if (hasFunctionResponsePart(list[i])) {
            toolTurnIndices.push(i);
        }
    }
    const totalToolTurns = toolTurnIndices.length;
    const protectedSet = new Set(keepLastTurns > 0
        ? toolTurnIndices.slice(Math.max(0, totalToolTurns - keepLastTurns))
        : []);
    let maskedCount = 0;
    let keptCount = 0;
    let skippedShortCount = 0;
    let skippedErrorCount = 0;
    let originalChars = 0;
    let maskedChars = 0;
    if (!enabled || totalToolTurns <= keepLastTurns) {
        for (const idx of toolTurnIndices) {
            for (const part of list[idx]?.parts || []) {
                if (!part?.functionResponse)
                    continue;
                const raw = safeSerialize(part.functionResponse.response?.result);
                originalChars += raw.length;
                maskedChars += raw.length;
                keptCount += 1;
            }
        }
        return {
            contents: list,
            stats: {
                enabled,
                keepLastTurns,
                minChars,
                totalTurns: list.length,
                totalToolTurns,
                maskedCount: 0,
                keptCount,
                skippedShortCount: 0,
                skippedErrorCount: 0,
                originalChars,
                maskedChars,
                savedChars: 0,
                savedPct: 0,
            },
        };
    }
    let anyTurnChanged = false;
    const out = list.map((turn, turnIdx) => {
        if (!hasFunctionResponsePart(turn))
            return turn;
        const isProtected = protectedSet.has(turnIdx);
        let turnChanged = false;
        const nextParts = turn.parts.map((part) => {
            if (!part?.functionResponse)
                return part;
            const fr = part.functionResponse;
            const toolName = String(fr.name || '').trim();
            const hasResponseObj = Boolean(fr.response && typeof fr.response === 'object');
            const result = hasResponseObj ? fr.response.result : fr.response;
            const rawSerialized = safeSerialize(result);
            originalChars += rawSerialized.length;
            if (isProtected) {
                maskedChars += rawSerialized.length;
                keptCount += 1;
                return part;
            }
            if (result && typeof result === 'object' && result.masked === true) {
                maskedChars += rawSerialized.length;
                keptCount += 1;
                return part;
            }
            if (isErrorLikeResult(result)) {
                maskedChars += rawSerialized.length;
                keptCount += 1;
                skippedErrorCount += 1;
                return part;
            }
            if (!forceMask && rawSerialized.length < minChars) {
                maskedChars += rawSerialized.length;
                keptCount += 1;
                skippedShortCount += 1;
                return part;
            }
            const stub = buildMaskedResultStub(toolName, result, rawSerialized);
            const stubSerialized = safeSerialize(stub);
            if (!forceMask && stubSerialized.length >= rawSerialized.length) {
                maskedChars += rawSerialized.length;
                keptCount += 1;
                skippedShortCount += 1;
                return part;
            }
            maskedChars += stubSerialized.length;
            maskedCount += 1;
            turnChanged = true;
            return {
                ...part,
                functionResponse: {
                    ...fr,
                    response: hasResponseObj
                        ? { ...fr.response, result: stub }
                        : { result: stub },
                },
            };
        });
        if (!turnChanged)
            return turn;
        anyTurnChanged = true;
        return { ...turn, parts: nextParts };
    });
    const savedChars = Math.max(0, originalChars - maskedChars);
    const savedPct = originalChars > 0 ? Math.round((savedChars / originalChars) * 100) : 0;
    return {
        contents: anyTurnChanged ? out : list,
        stats: {
            enabled,
            keepLastTurns,
            minChars,
            totalTurns: list.length,
            totalToolTurns,
            maskedCount,
            keptCount,
            skippedShortCount,
            skippedErrorCount,
            originalChars,
            maskedChars,
            savedChars,
            savedPct,
        },
    };
}
export function createObservationMaskAccumulator() {
    return {
        roundsEvaluated: 0,
        roundsMasked: 0,
        totalObservationsMasked: 0,
        totalSavedChars: 0,
        peakSavedPct: 0,
        lastSavedPct: 0,
    };
}
export function recordObservationMaskStats(acc, stats) {
    acc.roundsEvaluated += 1;
    if (stats.maskedCount > 0) {
        acc.roundsMasked += 1;
        acc.totalObservationsMasked += stats.maskedCount;
        acc.totalSavedChars += stats.savedChars;
        acc.lastSavedPct = stats.savedPct;
        if (stats.savedPct > acc.peakSavedPct) {
            acc.peakSavedPct = stats.savedPct;
        }
    }
    return acc;
}
//# sourceMappingURL=observation-masking.js.map