export const DEFAULT_OBSERVATION_KEEP_LAST_TURNS = 3;
export const DEFAULT_OBSERVATION_MASK_MIN_CHARS = 480;
const READ_INSPECTION_TOOLS = [
    'code_read_file',
    'code_grep',
    'code_glob',
    'code_diagnostics',
    'code_diff',
    'code_localize',
    'code_lsp_hover',
    'code_lsp_definition',
    'code_lsp_references',
    'code_lsp_symbols',
];
const WRITE_MUTATION_TOOLS = [
    'code_write_file',
    'code_edit_file',
    'code_apply_patch',
    'code_rollback',
    'code_prune_residue',
    'code_ultracode_scale',
    'code_exec',
];
const NEVER_MASK_TOOLS = [
    'code_plan',
];
export function createObservationMaskAccumulator() {
    return {
        maskedCount: 0,
        totalToolResponses: 0,
        charsBefore: 0,
        charsAfter: 0,
        charsSaved: 0,
        staleEpochMaskedCount: 0,
        supersededPathMaskedCount: 0,
    };
}
export function recordObservationMaskStats(acc, stats = {}) {
    acc.maskedCount += Number(stats.maskedCount || 0);
    acc.totalToolResponses += Number(stats.totalToolResponses || 0);
    acc.charsBefore += Number(stats.charsBefore || 0);
    acc.charsAfter += Number(stats.charsAfter || 0);
    acc.charsSaved += Number(stats.charsSaved || 0);
    acc.staleEpochMaskedCount += Number(stats.staleEpochMaskedCount || 0);
    acc.supersededPathMaskedCount += Number(stats.supersededPathMaskedCount || 0);
    return acc;
}
function getResponseObject(raw) {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        return raw;
    }
    return null;
}
function readObservedEpoch(resp) {
    const obj = getResponseObject(resp);
    if (!obj)
        return null;
    const raw = obj.worktreeEpoch;
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
        return Math.floor(raw);
    }
    if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
        return Math.floor(Number(raw.trim()));
    }
    return null;
}
function normalizeEpochPath(raw) {
    if (typeof raw !== 'string')
        return '';
    return raw.trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
}
function readObservedPath(resp) {
    const obj = getResponseObject(resp);
    if (!obj)
        return '';
    return normalizeEpochPath(obj.path ?? obj.filePath ?? obj.targetPath ?? '');
}
function readObservedMutationPaths(resp) {
    const single = readObservedPath(resp);
    const obj = getResponseObject(resp);
    const out = [];
    if (single)
        out.push(single);
    const multi = obj?.changedFiles ?? obj?.files ?? obj?.revertedFiles;
    if (Array.isArray(multi)) {
        for (const item of multi) {
            const p = typeof item === 'string'
                ? normalizeEpochPath(item)
                : normalizeEpochPath(item?.path);
            if (p && !out.includes(p))
                out.push(p);
        }
    }
    return out;
}
/**
 * Scan tool response turns to find the highest observed worktreeEpoch.
 */
export function extractLatestWorktreeEpoch(contents = []) {
    if (!Array.isArray(contents))
        return null;
    let maxEpoch = null;
    for (const turn of contents) {
        const t = turn;
        if (!t || !Array.isArray(t.parts))
            continue;
        for (const part of t.parts) {
            const ep = readObservedEpoch(part?.functionResponse?.response);
            if (ep !== null && (maxEpoch === null || ep > maxEpoch)) {
                maxEpoch = ep;
            }
        }
    }
    return maxEpoch;
}
/**
 * Scan write/mutation tool responses to extract the latest mutated worktreeEpoch per relative file path.
 */
export function extractFileEpochs(contents = []) {
    const out = {};
    if (!Array.isArray(contents))
        return out;
    for (const turn of contents) {
        const t = turn;
        if (!t || !Array.isArray(t.parts))
            continue;
        for (const part of t.parts) {
            const fnResp = part?.functionResponse;
            if (!fnResp?.response)
                continue;
            const toolName = String(fnResp.name || '');
            if (!WRITE_MUTATION_TOOLS.includes(toolName))
                continue;
            const respObj = getResponseObject(fnResp.response);
            if (respObj?.ok === false)
                continue;
            const ep = readObservedEpoch(fnResp.response);
            if (ep === null)
                continue;
            for (const relPath of readObservedMutationPaths(fnResp.response)) {
                out[relPath] = out[relPath] === undefined ? ep : Math.max(out[relPath], ep);
            }
        }
    }
    return out;
}
/**
 * Mask older OR epoch-superseded tool observations before sending context to the model.
 * - Preserves `code_plan` and recent non-stale observations.
 * - Immediately masks stale-epoch inspection/read outputs (`observedEpoch < targetEpoch`)
 *   using per-file `fileEpochs` when supplied (leaving untouched files intact) or global `latestEpoch`.
 * - Also masks earlier reads of files that were subsequently re-read or mutated.
 * - Avoids double-masking already-masked payloads.
 */
export function maskOldToolResponsesForPrompt(contents = [], opts = {}) {
    const arr = Array.isArray(contents) ? contents : [];
    const stats = createObservationMaskAccumulator();
    if (opts.enabled === false || arr.length === 0) {
        return { contents: arr, stats };
    }
    const keepLast = Math.max(0, Number(opts.keepLastTurns ?? DEFAULT_OBSERVATION_KEEP_LAST_TURNS));
    const minChars = Math.max(120, Number(opts.minChars ?? DEFAULT_OBSERVATION_MASK_MIN_CHARS));
    const cutoffIdx = Math.max(0, arr.length - keepLast * 2);
    const maskStaleEpoch = opts.maskStaleEpoch !== false;
    const maskSupersededPaths = opts.maskSupersededPaths !== false;
    const detectedEpoch = extractLatestWorktreeEpoch(arr);
    const explicitEpoch = typeof opts.currentWorktreeEpoch === 'number' && Number.isFinite(opts.currentWorktreeEpoch) && opts.currentWorktreeEpoch >= 0
        ? Math.floor(opts.currentWorktreeEpoch)
        : null;
    const latestEpoch = explicitEpoch !== null
        ? (detectedEpoch !== null ? Math.max(explicitEpoch, detectedEpoch) : explicitEpoch)
        : detectedEpoch;
    const hasExplicitFileEpochs = Boolean(opts.fileEpochs && typeof opts.fileEpochs === 'object' && !Array.isArray(opts.fileEpochs));
    const effectiveFileEpochs = new Map();
    const detectedFileEpochs = extractFileEpochs(arr);
    for (const [k, v] of Object.entries(detectedFileEpochs)) {
        effectiveFileEpochs.set(k, v);
    }
    if (hasExplicitFileEpochs && opts.fileEpochs) {
        for (const [rawPath, rawEpoch] of Object.entries(opts.fileEpochs)) {
            const cleanPath = normalizeEpochPath(rawPath);
            const epNum = Number(rawEpoch);
            if (!cleanPath || !Number.isFinite(epNum) || epNum < 0)
                continue;
            const floored = Math.floor(epNum);
            const prev = effectiveFileEpochs.get(cleanPath);
            effectiveFileEpochs.set(cleanPath, prev === undefined ? floored : Math.max(prev, floored));
        }
    }
    // Build map of the last turn index where each path was read or mutated
    const latestPathActivityIdx = new Map();
    for (let i = 0; i < arr.length; i += 1) {
        const turn = arr[i];
        if (!turn || !Array.isArray(turn.parts))
            continue;
        for (const part of turn.parts) {
            const fnResp = part?.functionResponse;
            if (!fnResp?.response)
                continue;
            const toolName = String(fnResp.name || '');
            const relPath = readObservedPath(fnResp.response);
            if (relPath && (READ_INSPECTION_TOOLS.includes(toolName) || WRITE_MUTATION_TOOLS.includes(toolName))) {
                latestPathActivityIdx.set(relPath, i);
            }
        }
    }
    const out = arr.map((turn, idx) => {
        if (!turn || !Array.isArray(turn.parts))
            return turn;
        let mutated = false;
        const nextParts = turn.parts.map((part) => {
            if (!part?.functionResponse?.response)
                return part;
            const toolName = String(part.functionResponse.name || 'tool');
            const resp = part.functionResponse.response;
            const respObj = getResponseObject(resp);
            stats.totalToolResponses += 1;
            const serialized = typeof resp === 'string' ? resp : JSON.stringify(resp);
            stats.charsBefore += serialized.length;
            // Never double-mask or mask invariant planning state
            if (respObj?._masked === true || NEVER_MASK_TOOLS.includes(toolName)) {
                stats.charsAfter += serialized.length;
                return part;
            }
            const observedEpoch = readObservedEpoch(resp);
            const relPath = readObservedPath(resp);
            const isReadTool = READ_INSPECTION_TOOLS.includes(toolName);
            const isFailed = respObj?.ok === false;
            const fileTargetEpoch = relPath ? (effectiveFileEpochs.get(relPath) ?? null) : null;
            const targetEpoch = relPath && hasExplicitFileEpochs ? fileTargetEpoch : latestEpoch;
            const isStaleEpoch = maskStaleEpoch &&
                isReadTool &&
                !isFailed &&
                targetEpoch !== null &&
                observedEpoch !== null &&
                observedEpoch < targetEpoch;
            const lastIdxForPath = relPath ? latestPathActivityIdx.get(relPath) : undefined;
            const isSupersededPath = maskSupersededPaths &&
                toolName === 'code_read_file' &&
                !isFailed &&
                relPath.length > 0 &&
                lastIdxForPath !== undefined &&
                lastIdxForPath > idx;
            const isOldTurn = idx < cutoffIdx && serialized.length >= minChars;
            // Only mask when stale-epoch, superseded-path (with non-trivial payload), or old turn
            const shouldMask = (isStaleEpoch && serialized.length >= 180) ||
                (isSupersededPath && serialized.length >= 180) ||
                isOldTurn;
            if (!shouldMask) {
                stats.charsAfter += serialized.length;
                return part;
            }
            const preview = serialized.slice(0, 160).replace(/\s+/g, ' ').trim();
            const maskedPayload = {
                _masked: true,
                toolName,
                originalChars: serialized.length,
            };
            if (isStaleEpoch) {
                maskedPayload._staleEpoch = true;
                maskedPayload.observedEpoch = observedEpoch;
                maskedPayload.currentEpoch = targetEpoch;
                if (relPath)
                    maskedPayload.path = relPath;
                maskedPayload.preview = `${preview}... [stale observation masked: worktree epoch ${observedEpoch} < ${targetEpoch}; re-read before editing]`;
                stats.staleEpochMaskedCount += 1;
            }
            else if (isSupersededPath) {
                maskedPayload._superseded = true;
                maskedPayload.path = relPath;
                maskedPayload.preview = `${preview}... [superseded observation masked: "${relPath}" was re-read or mutated in a newer turn]`;
                stats.supersededPathMaskedCount += 1;
            }
            else {
                maskedPayload.preview = `${preview}... [masked older observation]`;
            }
            const maskedLen = JSON.stringify(maskedPayload).length;
            stats.maskedCount += 1;
            stats.charsAfter += maskedLen;
            stats.charsSaved += Math.max(0, serialized.length - maskedLen);
            mutated = true;
            return {
                ...part,
                functionResponse: {
                    ...part.functionResponse,
                    response: maskedPayload,
                },
            };
        });
        return mutated ? { ...turn, parts: nextParts } : turn;
    });
    return { contents: out, stats };
}
//# sourceMappingURL=observation-masking.js.map