export declare function normalizeBaseUrl(url?: string): string;
export declare function isLocalHostname(hostname?: string): boolean;
export declare function isOffloadedBundleUrl(rawUrl?: string, b2BaseUrl?: string): boolean;
export interface BuildPackFetchUrlsOptions {
    b2BaseUrl?: string;
    locationProtocol?: string;
    hostname?: string;
    resolveSiteUrl?: (p?: string) => string;
}
export declare function buildPackFetchUrls(rawUrl?: string, { b2BaseUrl, locationProtocol, hostname, resolveSiteUrl, }?: BuildPackFetchUrlsOptions): string[];
export interface AudioTrackLike {
    rel_path?: string;
    b2_url?: string;
    storage?: string;
    pages_path?: string;
    raw_url?: string;
}
export declare function resolveAudioTrackUrl(track: AudioTrackLike | null | undefined, { b2BaseUrl, hostname, resolveSiteUrl, }?: {
    b2BaseUrl?: string;
    hostname?: string;
    resolveSiteUrl?: (p?: string) => string;
}): string;
export declare function resolveAudioFallbackUrl(track: AudioTrackLike | null | undefined, primaryUrl: string, resolveSiteUrl?: (p?: string) => string): string;
//# sourceMappingURL=b2-urls.d.ts.map