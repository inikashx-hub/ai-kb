const DEFAULT_PASS = (p) => p || '';
export function normalizeBaseUrl(url) {
    return String(url || '').trim().replace(/\/+$/, '');
}
export function isLocalHostname(hostname) {
    const h = String(hostname || '').toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
}
export function isOffloadedBundleUrl(rawUrl, b2BaseUrl = '') {
    const u = String(rawUrl || '').trim();
    if (!u)
        return false;
    const cleanB2 = normalizeBaseUrl(b2BaseUrl);
    if (cleanB2 && (u === cleanB2 || u.startsWith(`${cleanB2}/`)))
        return true;
    if (/\/_ai_bundles\/cold\//i.test(u))
        return true;
    if (/^https:\/\/[^/]+\.workers\.dev\//i.test(u))
        return true;
    return false;
}
export function buildPackFetchUrls(rawUrl, { b2BaseUrl = '', locationProtocol = 'https:', hostname = '', resolveSiteUrl = DEFAULT_PASS, } = {}) {
    const cleanRaw = String(rawUrl || '').trim();
    if (!cleanRaw)
        return [];
    const relMatch = cleanRaw.match(/\/(_ai_bundles\/.+)$/);
    const canUseLocalSite = locationProtocol !== 'file:' && Boolean(relMatch);
    if (isOffloadedBundleUrl(cleanRaw, b2BaseUrl)) {
        if (canUseLocalSite && isLocalHostname(hostname) && relMatch) {
            const localUrl = resolveSiteUrl(relMatch[1]);
            return localUrl && localUrl !== cleanRaw ? [cleanRaw, localUrl] : [cleanRaw];
        }
        return [cleanRaw];
    }
    if (canUseLocalSite && relMatch) {
        const localUrl = resolveSiteUrl(relMatch[1]);
        return localUrl && localUrl !== cleanRaw ? [localUrl, cleanRaw] : [cleanRaw];
    }
    return [cleanRaw];
}
export function resolveAudioTrackUrl(track, { b2BaseUrl = '', hostname = '', resolveSiteUrl = DEFAULT_PASS, } = {}) {
    if (!track || typeof track !== 'object')
        return '';
    const cleanB2 = normalizeBaseUrl(b2BaseUrl);
    const relPath = String(track.rel_path || '').replace(/^\/+/, '');
    const b2Url = track.b2_url ||
        (track.storage === 'b2' && cleanB2 && relPath ? `${cleanB2}/${relPath}` : '');
    if (b2Url) {
        if (isLocalHostname(hostname) && relPath) {
            return resolveSiteUrl(relPath);
        }
        return b2Url;
    }
    const preferred = track.pages_path || relPath || track.raw_url || '';
    return resolveSiteUrl(preferred);
}
export function resolveAudioFallbackUrl(track, primaryUrl, resolveSiteUrl = DEFAULT_PASS) {
    if (!track || typeof track !== 'object')
        return '';
    const relPath = String(track.rel_path || '').replace(/^\/+/, '');
    const candidates = [
        track.b2_url || '',
        track.raw_url || '',
        track.pages_path ? resolveSiteUrl(track.pages_path) : '',
        relPath ? resolveSiteUrl(relPath) : '',
    ].filter(Boolean);
    return candidates.find(u => u !== primaryUrl) || '';
}
//# sourceMappingURL=b2-urls.js.map