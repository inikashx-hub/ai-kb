import { DEFAULT_SBI_PO_SLOTS, MAX_PACK_SLOTS, normalizePackSlot, } from '../studio/domain-packs.js';
export const WORKSPACE_SLOTS = DEFAULT_SBI_PO_SLOTS;
export function sanitizeAccessToken(rawToken = '') {
    if (typeof rawToken !== 'string')
        return '';
    const clean = rawToken.replace(/[\r\n\x00-\x1f]/g, '').trim();
    if (clean.length < 16 || clean.length > 4096)
        return '';
    return clean;
}
export function resolveWorkspaceSlots(slotDefsOrPack = null) {
    if (!slotDefsOrPack)
        return WORKSPACE_SLOTS;
    const rawList = Array.isArray(slotDefsOrPack)
        ? slotDefsOrPack
        : Array.isArray(slotDefsOrPack?.workspaceSlots)
            ? slotDefsOrPack.workspaceSlots
            : null;
    if (!rawList || !rawList.length)
        return WORKSPACE_SLOTS;
    const out = [];
    const seen = new Set();
    for (let i = 0; i < Math.min(MAX_PACK_SLOTS, rawList.length); i += 1) {
        const norm = normalizePackSlot(rawList[i], i);
        if (!seen.has(norm.id)) {
            seen.add(norm.id);
            out.push(norm);
        }
    }
    return out.length ? out : WORKSPACE_SLOTS;
}
export function extractTransientWorkspaceTokens(rawHeaderOrReq, slotDefs = null) {
    let rawHeader = '';
    if (typeof rawHeaderOrReq === 'string') {
        rawHeader = rawHeaderOrReq;
    }
    else if (rawHeaderOrReq?.headers) {
        if (typeof rawHeaderOrReq.headers.get === 'function') {
            rawHeader = rawHeaderOrReq.headers.get('x-google-workspace-tokens') || '';
        }
        else if (typeof rawHeaderOrReq.headers === 'object') {
            rawHeader =
                rawHeaderOrReq.headers['x-google-workspace-tokens'] ||
                    rawHeaderOrReq.headers['X-Google-Workspace-Tokens'] ||
                    '';
        }
    }
    else if (typeof rawHeaderOrReq?.get === 'function') {
        rawHeader = rawHeaderOrReq.get('x-google-workspace-tokens') || '';
    }
    const out = {};
    const trimmed = String(rawHeader || '').trim();
    if (!trimmed)
        return out;
    const slots = resolveWorkspaceSlots(slotDefs);
    try {
        const parsed = JSON.parse(trimmed);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
            return out;
        for (const def of slots) {
            const tok = parsed[def.id];
            if (typeof tok === 'string') {
                const clean = tok.replace(/[\r\n\x00-\x1f]/g, '').trim();
                if (clean.length >= 16 && clean.length <= 4096) {
                    out[def.id] = clean;
                }
            }
        }
    }
    catch {
        return out;
    }
    return out;
}
export function mergeWorkspaceTokenMaps(transientTokens = {}, vaultedTokens = {}, slotDefs = null) {
    const slots = resolveWorkspaceSlots(slotDefs);
    const merged = {};
    for (const def of slots) {
        const tTok = sanitizeAccessToken(transientTokens?.[def.id] || '');
        const vTok = sanitizeAccessToken(vaultedTokens?.[def.id] || '');
        if (tTok) {
            merged[def.id] = tTok;
        }
        else if (vTok) {
            merged[def.id] = vTok;
        }
    }
    return merged;
}
//# sourceMappingURL=workspace-token-helpers.js.map