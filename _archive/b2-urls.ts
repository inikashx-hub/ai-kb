const DEFAULT_PASS = (p?: string): string => p || '';

export function normalizeBaseUrl(url?: string): string {
  return String(url || '').trim().replace(/\/+$/, '');
}

export function isLocalHostname(hostname?: string): boolean {
  const h = String(hostname || '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
}

function parseSafeUrl(rawUrl: string, base?: string): URL | null {
  if (typeof URL.canParse === 'function') {
    if (!URL.canParse(rawUrl, base)) return null;
    return base ? new URL(rawUrl, base) : new URL(rawUrl);
  }
  return null;
}

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

function isSafeBundleUrl(rawUrl: string): boolean {
  const u = rawUrl.trim();
  if (!u) return false;
  if (CONTROL_CHAR_RE.test(u)) return false;
  if (u.startsWith('//')) return false;
  if (u.startsWith('/')) return true;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(u)) {
    const parsed = parseSafeUrl(u);
    if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) return false;
    if (parsed.username || parsed.password) return false;
    return true;
  }
  return true;
}

function getSafePathname(rawUrl: string): string {
  const parsed = parseSafeUrl(rawUrl, 'https://local.invalid');
  return parsed ? parsed.pathname : rawUrl.split(/[?#]/)[0] || '';
}

export function isOffloadedBundleUrl(rawUrl?: string, b2BaseUrl = ''): boolean {
  const u = String(rawUrl || '').trim();
  if (!isSafeBundleUrl(u)) return false;
  const cleanB2 = normalizeBaseUrl(b2BaseUrl);
  if (cleanB2 && isSafeBundleUrl(cleanB2) && (u === cleanB2 || u.startsWith(`${cleanB2}/`))) return true;
  const pathname = getSafePathname(u);
  if (/\/_ai_bundles\/cold\//i.test(pathname)) return true;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(u)) {
    const parsed = parseSafeUrl(u);
    if (
      parsed &&
      parsed.protocol === 'https:' &&
      !parsed.username &&
      !parsed.password &&
      parsed.hostname.toLowerCase().endsWith('.workers.dev') &&
      parsed.pathname.startsWith('/')
    ) {
      return true;
    }
  }
  return false;
}

export interface BuildPackFetchUrlsOptions {
  b2BaseUrl?: string;
  locationProtocol?: string;
  hostname?: string;
  resolveSiteUrl?: (p?: string) => string;
}

export function buildPackFetchUrls(
  rawUrl?: string,
  {
    b2BaseUrl = '',
    locationProtocol = 'https:',
    hostname = '',
    resolveSiteUrl = DEFAULT_PASS,
  }: BuildPackFetchUrlsOptions = {}
): string[] {
  const cleanRaw = String(rawUrl || '').trim();
  if (!isSafeBundleUrl(cleanRaw)) return [];

  const pathname = getSafePathname(cleanRaw);
  const relMatch = pathname.match(/\/(_ai_bundles\/.+)$/);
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

export interface AudioTrackLike {
  rel_path?: string;
  b2_url?: string;
  storage?: string;
  pages_path?: string;
  raw_url?: string;
}

function sanitizeAudioRelPath(raw?: string): string {
  const cleaned = String(raw || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned) return '';
  if (CONTROL_CHAR_RE.test(cleaned) || /%00/i.test(cleaned)) return '';
  let decoded = cleaned;
  let converged = false;
  for (let pass = 0; pass < 32; pass++) {
    const next = decoded
      .replace(/%25/gi, '%')
      .replace(/%2e/gi, '.')
      .replace(/%2f/gi, '/')
      .replace(/%5c/gi, '/')
      .replace(/%00/gi, '\0');
    if (next === decoded) {
      converged = true;
      break;
    }
    decoded = next;
  }
  if (!converged) return '';
  if (CONTROL_CHAR_RE.test(decoded) || /%(?:00|2e|2f|5c|25)/i.test(decoded)) return '';
  const normalized = decoded.replace(/\\/g, '/');
  const segments = normalized.split('/');
  if (segments.some(seg => seg === '..')) return '';
  return cleaned;
}

export function resolveAudioTrackUrl(
  track: AudioTrackLike | null | undefined,
  {
    b2BaseUrl = '',
    hostname = '',
    resolveSiteUrl = DEFAULT_PASS,
  }: { b2BaseUrl?: string; hostname?: string; resolveSiteUrl?: (p?: string) => string } = {}
): string {
  if (!track || typeof track !== 'object') return '';
  const cleanB2 = normalizeBaseUrl(b2BaseUrl);
  const safeB2Base = cleanB2 && isSafeBundleUrl(cleanB2) ? cleanB2 : '';
  const relPath = sanitizeAudioRelPath(track.rel_path);
  const explicitB2 = typeof track.b2_url === 'string' && isSafeBundleUrl(track.b2_url) ? track.b2_url.trim() : '';
  const b2Url =
    explicitB2 ||
    (track.storage === 'b2' && safeB2Base && relPath ? `${safeB2Base}/${relPath}` : '');

  if (b2Url) {
    if (isLocalHostname(hostname) && relPath) {
      return resolveSiteUrl(relPath);
    }
    return b2Url;
  }

  const safePages = typeof track.pages_path === 'string' && sanitizeAudioRelPath(track.pages_path) ? sanitizeAudioRelPath(track.pages_path) : '';
  const safeRaw = typeof track.raw_url === 'string' && isSafeBundleUrl(track.raw_url) ? track.raw_url.trim() : '';
  const preferred = safePages || relPath || safeRaw || '';
  if (!preferred) return '';
  if (/^https?:\/\//i.test(preferred)) return preferred;
  return resolveSiteUrl(preferred);
}

export function resolveAudioFallbackUrl(
  track: AudioTrackLike | null | undefined,
  primaryUrl: string,
  resolveSiteUrl: (p?: string) => string = DEFAULT_PASS
): string {
  if (!track || typeof track !== 'object') return '';
  const relPath = sanitizeAudioRelPath(track.rel_path);
  const safePages = sanitizeAudioRelPath(track.pages_path);
  const safeB2 = typeof track.b2_url === 'string' && isSafeBundleUrl(track.b2_url) ? track.b2_url.trim() : '';
  const safeRaw = typeof track.raw_url === 'string' && isSafeBundleUrl(track.raw_url) ? track.raw_url.trim() : '';
  const candidates = [
    safeB2,
    safeRaw,
    safePages ? resolveSiteUrl(safePages) : '',
    relPath ? resolveSiteUrl(relPath) : '',
  ].filter(Boolean);

  return candidates.find(u => u !== primaryUrl) || '';
}
