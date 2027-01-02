/**
 * Lightweight, zero-dependency quota pressure snapshot helper.
 * Extracted from `cascade-routers.ts` so runtime/edge callers can compute
 * normalized [0, 1] quota pressure without pulling in LinUCB/CSCR ML routers.
 */
export interface QuotaSummaryLike {
    pct5hTotal?: number;
    pct24hTotal?: number;
    pct5hAutonomous?: number;
    pct24hAutonomous?: number;
    allowAutonomous?: boolean;
    tier?: string;
    [key: string]: unknown;
}
export interface QuotaTodayLike {
    key_count?: number;
    keyCount?: number;
    counts?: Record<string, unknown>;
    exhausted?: Record<string, unknown>;
    rpm_429s?: Record<string, unknown>;
    [key: string]: unknown;
}
export interface QuotaPressurePolicy {
    proactiveQuotaThreshold: number;
    criticalQuotaThreshold: number;
    dailyPerKeyFrontierSoftCap: number;
    dailyPerKeyTotalSoftCap: number;
}
export declare const DEFAULT_QUOTA_PRESSURE_POLICY: QuotaPressurePolicy;
export interface QuotaPressureSnapshot {
    pressure: number;
    rollingPressure: number;
    autonomousPressure: number;
    todayPressure: number;
    isTight: boolean;
    isCritical: boolean;
    tier: string;
    allowAutonomous: boolean;
    exhaustedModels: string[];
    rpm429Counts: Record<string, number>;
}
/**
 * Return true for non-text-generation models (embeddings, TTS, audio/live,
 * image, video, music, decision) whose quotas are separate from text RPM/RPD.
 */
export declare function isNonTextGenerationModel(model: string): boolean;
/**
 * Return true for Flash-Lite models whose high filter/compaction/fallback
 * volume should not lock out frontier or standard Flash text models.
 */
export declare function isFlashLiteModel(model: string): boolean;
/**
 * Combine workspace rolling quotaSummary and tracker/quota_today.json counts
 * into a single normalized [0, 1] quota pressure snapshot.
 */
export declare function computeQuotaPressureSnapshot({ quotaSummary, quotaToday, policy, }?: {
    quotaSummary?: QuotaSummaryLike | null;
    quotaToday?: QuotaTodayLike | null;
    policy?: Partial<QuotaPressurePolicy>;
}): QuotaPressureSnapshot;
//# sourceMappingURL=quota-pressure.d.ts.map