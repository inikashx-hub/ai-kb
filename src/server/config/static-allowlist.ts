export const ALLOWED_PUBLIC_ROOT_FILES = new Set<string>([
  'index.html',
  'sw.js',
  'manifest.webmanifest',
  'llms.txt',
]);

export const ALLOWED_PUBLIC_DIRS = [
  'web',
  '_ai_bundles',
  'core',
  'distilled',
  'code',
] as const;

/**
 * Returns true only for explicitly public browser-facing paths that mirror
 * Cloudflare Workers Static Assets and GitHub Pages.
 */
export function isAllowedPublicStaticPath(rawPath: string): boolean {
  const pathOnly = String(rawPath || '').split(/[?#]/, 1)[0] || '';
  if (!pathOnly || !pathOnly.startsWith('/')) return false;

  const trimmed = pathOnly.slice(1);
  if (!trimmed) return true; // "/" -> index.html

  const rawSegments = trimmed.split('/');
  const decodedSegments: string[] = [];

  for (let i = 0; i < rawSegments.length; i += 1) {
    const rawSeg = rawSegments[i];
    // Allow a single trailing slash (e.g. "/code/")
    if (rawSeg === '') {
      if (i === rawSegments.length - 1) continue;
      return false;
    }

    let decoded = rawSeg;
    try {
      decoded = decodeURIComponent(rawSeg);
    } catch {
      return false;
    }

    if (
      !decoded
      || decoded === '.'
      || decoded === '..'
      || decoded.startsWith('.')
      || decoded.includes('/')
      || decoded.includes('\\')
      || /[\x00-\x1f\x7f]/.test(decoded)
    ) {
      return false;
    }
    decodedSegments.push(decoded);
  }

  if (decodedSegments.length === 0) return true;

  const normalized = decodedSegments.join('/');
  const lower = normalized.toLowerCase();

  // Exact root files
  if (decodedSegments.length === 1) {
    if (ALLOWED_PUBLIC_ROOT_FILES.has(lower)) return true;
    // Directory root without trailing slash (e.g. "/code" -> "/code/index.html")
    return lower === 'code';
  }

  const topDir = decodedSegments[0].toLowerCase();
  if (!(ALLOWED_PUBLIC_DIRS as readonly string[]).includes(topDir)) {
    return false;
  }

  // Keep source maps & declarations out of public static serving (matches .assetsignore & Pages)
  if (topDir === 'web' && (lower.endsWith('.map') || lower.endsWith('.d.ts'))) {
    return false;
  }

  // Keep B2-offload internals private
  if (
    topDir === '_ai_bundles'
    && (lower === '_ai_bundles/b2-offload.txt' || lower.startsWith('_ai_bundles/cold/'))
  ) {
    return false;
  }

  return true;
}
