/**
 * Lightweight, zero-dependency quota pressure snapshot helper.
 * Extracted from `cascade-routers.ts` so runtime/edge callers can compute
 * normalized [0, 1] quota pressure without pulling in LinUCB/CSCR ML routers.
 */
export const DEFAULT_QUOTA_PRESSURE_POLICY = {
    proactiveQuotaThreshold: 0.52,
    criticalQuotaThreshold: 0.95,
    dailyPerKeyFrontierSoftCap: 16,
    dailyPerKeyTotalSoftCap: 45,
};
function clamp(v, min, max, fallback = min) {
    const n = Number(v);
    if (!Number.isFinite(n))
        return fallback;
    return Math.max(min, Math.min(max, n));
}
const NON_TEXT_GENERATION_MODEL_RE = /(?:^|[-_])(embed|embedding|tts|transcribe|live|audio|speech|image|banana|imagen|video|veo|omni|music|lyria|decision|genie)(?:$|[-_0-9])/i;
const FLASH_LITE_MODEL_RE = /flash-lite/i;
/**
 * Return true for non-text-generation models (embeddings, TTS, audio/live,
 * image, video, music, decision) whose quotas are separate from text RPM/RPD.
 */
export function isNonTextGenerationModel(model) {
    return NON_TEXT_GENERATION_MODEL_RE.test(String(model || '').trim());
}
/**
 * Return true for Flash-Lite models whose high filter/compaction/fallback
 * volume should not lock out frontier or standard Flash text models.
 */
export function isFlashLiteModel(model) {
    return FLASH_LITE_MODEL_RE.test(String(model || '').trim());
}
/**
 * Combine workspace rolling quotaSummary and tracker/quota_today.json counts
 * into a single normalized [0, 1] quota pressure snapshot.
 */
export function computeQuotaPressureSnapshot({ quotaSummary = null, quotaToday = null, policy = DEFAULT_QUOTA_PRESSURE_POLICY, } = {}) {
    const cfg = { ...DEFAULT_QUOTA_PRESSURE_POLICY, ...(policy || {}) };
    let rollingPressure = 0;
    let autonomousPressure = 0;
    let tier = 'nominal';
    let allowAutonomous = true;
    if (quotaSummary && typeof quotaSummary === 'object') {
        const p5h = clamp(quotaSummary.pct5hTotal, 0, 1, 0);
        const p24h = clamp(quotaSummary.pct24hTotal, 0, 1, 0);
        const p5a = clamp(quotaSummary.pct5hAutonomous, 0, 1, 0);
        const p24a = clamp(quotaSummary.pct24hAutonomous, 0, 1, 0);
        rollingPressure = Math.max(p5h, p24h);
        autonomousPressure = Math.max(p5a, p24a);
        if (typeof quotaSummary.allowAutonomous === 'boolean') {
            allowAutonomous = quotaSummary.allowAutonomous;
        }
        if (typeof quotaSummary.tier === 'string' && quotaSummary.tier) {
            tier = quotaSummary.tier;
        }
    }
    let todayPressure = 0;
    const exhaustedModels = new Set();
    const rpm429Counts = {};
    if (quotaToday && typeof quotaToday === 'object') {
        const keyCount = Math.max(1, Number(quotaToday.key_count ?? quotaToday.keyCount ?? 1));
        const counts = quotaToday.counts && typeof quotaToday.counts === 'object' ? quotaToday.counts : {};
        let frontierCalls = 0;
        let totalCalls = 0;
        for (const [m, rawCnt] of Object.entries(counts)) {
            if (isNonTextGenerationModel(m) || isFlashLiteModel(m))
                continue;
            const cnt = Math.max(0, Number(rawCnt) || 0);
            totalCalls += cnt;
            if (/helium|hydrogen|pro|ultra|frontier/i.test(m)) {
                frontierCalls += cnt;
            }
        }
        const frontierRatio = frontierCalls / Math.max(1, keyCount * cfg.dailyPerKeyFrontierSoftCap);
        const totalRatio = totalCalls / Math.max(1, keyCount * cfg.dailyPerKeyTotalSoftCap);
        todayPressure = clamp(Math.max(frontierRatio, totalRatio), 0, 1, 0);
        if (quotaToday.exhausted && typeof quotaToday.exhausted === 'object') {
            for (const [m, val] of Object.entries(quotaToday.exhausted)) {
                if (val === true || (typeof val === 'number' && val > 0) || (typeof val === 'string' && val.length > 0)) {
                    exhaustedModels.add(String(m).trim());
                }
            }
        }
        if (quotaToday.rpm_429s && typeof quotaToday.rpm_429s === 'object') {
            for (const [m, val] of Object.entries(quotaToday.rpm_429s)) {
                const c = Math.max(0, Number(val) || 0);
                if (c > 0)
                    rpm429Counts[String(m).trim()] = c;
            }
        }
        for (const m of exhaustedModels) {
            if (!isNonTextGenerationModel(m) && /helium|hydrogen|neon|pro|ultra|frontier/i.test(m)) {
                todayPressure = Math.max(todayPressure, 0.92);
                break;
            }
        }
    }
    const peakTotal = Math.max(rollingPressure, todayPressure);
    const pressure = clamp(Math.max(peakTotal, autonomousPressure * 0.95), 0, 1, 0);
    const normTier = String(tier || '').trim().toLowerCase();
    if (!normTier || normTier === 'nominal' || normTier === 'normal' || normTier === 'ok' || normTier === 'healthy') {
        if (pressure >= cfg.criticalQuotaThreshold || !allowAutonomous)
            tier = 'exhausted';
        else if (pressure >= 0.85)
            tier = 'throttled';
        else if (pressure >= cfg.proactiveQuotaThreshold)
            tier = 'conserving';
    }
    return {
        pressure: Number(pressure.toFixed(4)),
        rollingPressure: Number(rollingPressure.toFixed(4)),
        autonomousPressure: Number(autonomousPressure.toFixed(4)),
        todayPressure: Number(todayPressure.toFixed(4)),
        isTight: pressure >= cfg.proactiveQuotaThreshold,
        isCritical: pressure >= cfg.criticalQuotaThreshold,
        tier,
        allowAutonomous,
        exhaustedModels: Array.from(exhaustedModels),
        rpm429Counts,
    };
}
//# sourceMappingURL=quota-pressure.js.map