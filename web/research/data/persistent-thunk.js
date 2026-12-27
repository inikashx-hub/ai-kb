/**
 * Pure runtime-agnostic Persistent Memoization Thunk Pool for artifact offloading and compaction summaries.
 * Zero Node/DOM globals.
 */
function hashHex32Pair(str = '') {
    const s = String(str ?? '');
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b1;
    for (let i = 0; i < s.length; i += 1) {
        const ch = s.charCodeAt(i);
        h1 ^= ch;
        h1 = Math.imul(h1, 0x01000193) >>> 0;
        h2 ^= ch + (i << 1);
        h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}
export function computeContentHashKey(toolName = 'tool', payloadText = '') {
    const s = String(payloadText ?? '');
    return `ch-${String(toolName || 'tool').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24)}-${hashHex32Pair(s)}-${s.length.toString(36)}`;
}
export function computeContentAddressedArtifactId({ workspaceId = 'default', toolName = 'tool', payloadText = '', } = {}) {
    const key = computeContentHashKey(toolName, `${workspaceId}\n${payloadText}`);
    return `art_${key.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 56)}`;
}
export function computeSummaryThunkKey({ previousSummary = '', middleTurns = [], model = '', compactorModel = '', } = {}) {
    const activeModel = compactorModel || model || '';
    const body = JSON.stringify({
        previousSummary: String(previousSummary || ''),
        middleTurns: Array.isArray(middleTurns) ? middleTurns : [],
        model: String(activeModel),
    });
    return `sum_${hashHex32Pair(body)}_${body.length.toString(36)}`;
}
export function createPersistentThunkPool({ onQuotaCharge = null, maxEntries = 256, } = {}) {
    const offloadCache = new Map();
    const summaryCache = new Map();
    const cap = Math.max(16, Math.min(2000, Number(maxEntries) || 256));
    let offloadHits = 0;
    let offloadMisses = 0;
    let summaryHits = 0;
    let summaryMisses = 0;
    let bytesSaved = 0;
    let creditsCharged = 0;
    const evictOldest = (cache) => {
        while (cache.size > cap) {
            const oldestKey = cache.keys().next().value;
            if (oldestKey === undefined)
                break;
            cache.delete(oldestKey);
        }
    };
    return {
        async resolveOffload({ contentKey = '', byteWeight = 0, creditCost = 0, saveFn = null, } = {}) {
            const key = String(contentKey || '').trim();
            if (key && offloadCache.has(key)) {
                offloadHits += 1;
                bytesSaved += Math.max(0, Number(byteWeight) || 0);
                return { hit: true, value: offloadCache.get(key) };
            }
            offloadMisses += 1;
            const val = typeof saveFn === 'function' ? await saveFn() : { ok: true, contentKey: key };
            if (key) {
                offloadCache.set(key, val);
                evictOldest(offloadCache);
            }
            if (Number(creditCost) > 0) {
                creditsCharged += Number(creditCost);
                if (typeof onQuotaCharge === 'function') {
                    try {
                        await onQuotaCharge({ kind: 'offload', contentKey: key, creditCost: Number(creditCost), byteWeight });
                    }
                    catch { }
                }
            }
            return { hit: false, value: val };
        },
        async resolveSummary({ summaryKey = '', creditCost = 1, byteWeight = 0, quotaSpec = null, computeFn = null, } = {}) {
            const key = String(summaryKey || '').trim();
            if (key && summaryCache.has(key)) {
                summaryHits += 1;
                bytesSaved += Math.max(0, Number(byteWeight) || 0);
                return {
                    hit: true,
                    creditCharged: 0,
                    value: summaryCache.get(key),
                };
            }
            summaryMisses += 1;
            const val = typeof computeFn === 'function' ? await computeFn() : null;
            if (key && val !== undefined && val !== null) {
                summaryCache.set(key, val);
                evictOldest(summaryCache);
            }
            const charge = Number(creditCost) || 0;
            if (charge > 0) {
                creditsCharged += charge;
                if (typeof onQuotaCharge === 'function') {
                    try {
                        await onQuotaCharge({ kind: 'compaction_summary', summaryKey: key, creditCost: charge, byteWeight, quotaSpec });
                    }
                    catch { }
                }
            }
            return {
                hit: false,
                creditCharged: charge,
                value: val,
            };
        },
        getStats() {
            return {
                offloadHits,
                offloadMisses,
                offloadCacheSize: offloadCache.size,
                summaryHits,
                summaryMisses,
                summaryCacheSize: summaryCache.size,
                bytesSaved,
                creditsCharged,
            };
        },
    };
}
//# sourceMappingURL=persistent-thunk.js.map