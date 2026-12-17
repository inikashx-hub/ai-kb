/**
 * shadow-api.ts
 *
 * Unbrowse-inspired Shadow API Route-Graph Discovery & Three-Path Replay
 * ("Internal APIs Are All You Need", arXiv:2604.00694):
 *
 *   Path 1 (Local Shadow Cache): Replay learned first-party JSON/GraphQL endpoints
 *     over direct SSRF-guarded HTTP in milliseconds, bypassing headless Chromium.
 *   Path 2 (Browser Discovery): On cache miss or interactive/DOM requests, run
 *     Chromium and passively observe XHR/Fetch JSON traffic into the route graph.
 *   Path 3 (Self-Correcting Fallback): If a cached shadow route returns an error,
 *     empty payload, or auth wall, mark it drifted and transparently fall back to
 *     live browser execution in the same request.
 *
 * Security invariants:
 *   - Never caches Authorization, Cookie, X-API-Key, or CSRF headers.
 *   - Validates every discovered and replayed endpoint with `validatePublicWebUrl`.
 *   - Isolates route graphs strictly per `workspaceId`.
 */
import { validatePublicWebUrl } from './web-runner.js';
export const SHADOW_API_MAX_BODY_BYTES = 256 * 1024;
export const SHADOW_API_DEFAULT_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const SHADOW_API_MAX_ROUTES_DEFAULT = 256;
const SENSITIVE_HEADER_RE = /^(?:authorization|proxy-authorization|cookie|cookie2|set-cookie|x-api-key|api-key|x-auth-token|x-access-token|x-csrf-token|x-xsrf-token|csrf-token|xsrf-token|x-session-id|session-token)$/i;
const SAFE_REPLAY_HEADER_ALLOWLIST = new Set([
    'accept',
    'accept-language',
    'content-type',
    'x-requested-with',
    'apollographql-client-name',
    'apollographql-client-version',
]);
const NOISE_PATH_RE = /(?:\/(?:analytics|telemetry|metrics|beacon|tracking|pixel|collect|log|events?|sentry|datadog|segment|mixpanel|amplitude|gtag|ads?|doubleclick|favicon\.ico|manifest\.json|robots\.txt|sitemap\.xml|healthz?|ping|sockjs-node|hot-update)\b|\.(?:png|jpe?g|gif|webp|svg|ico|woff2?|ttf|eot|css|map|mp4|webm|wasm)(?:$|\?))/i;
const NOISE_HOST_RE = /(?:google-analytics\.com|googletagmanager\.com|doubleclick\.net|googlesyndication\.com|facebook\.net|connect\.facebook\.net|segment\.(?:io|com)|mixpanel\.com|amplitude\.com|sentry\.io|datadoghq\.com|hotjar\.com|clarity\.ms|intercom\.io|newrelic\.com|bugsnag\.com|cloudflareinsights\.com)$/i;
const AUTH_WALL_PATH_RE = /\/(?:login|signin|sign-in|logout|signout|oauth|authorize|token|sso|2fa|otp|captcha|challenge)\b/i;
export function scrubShadowRequestHeaders(rawHeaders = {}) {
    const out = {};
    if (!rawHeaders || typeof rawHeaders !== 'object')
        return out;
    for (const [k, v] of Object.entries(rawHeaders)) {
        const key = String(k || '').trim().toLowerCase();
        if (!key || SENSITIVE_HEADER_RE.test(key))
            continue;
        if (!SAFE_REPLAY_HEADER_ALLOWLIST.has(key))
            continue;
        const val = String(v ?? '').trim();
        if (!val || val.length > 240 || /[\r\n]/.test(val))
            continue;
        out[key] = val;
    }
    return out;
}
export function isNoiseOrTrackerEndpoint(rawUrl = '') {
    const str = String(rawUrl || '').trim();
    if (!str)
        return true;
    let parsed;
    try {
        parsed = new URL(str);
    }
    catch {
        return true;
    }
    if (NOISE_HOST_RE.test(parsed.hostname.toLowerCase()))
        return true;
    if (NOISE_PATH_RE.test(parsed.pathname))
        return true;
    if (AUTH_WALL_PATH_RE.test(parsed.pathname))
        return true;
    return false;
}
export function canonicalizeShadowPath(rawPath = '/') {
    const parts = String(rawPath || '/')
        .split('/')
        .map(seg => {
        const s = seg.trim();
        if (!s)
            return '';
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s))
            return '{uuid}';
        if (/^\d{2,}$/.test(s))
            return '{id}';
        if (/^[0-9a-f]{16,}$/i.test(s))
            return '{hex}';
        return s;
    });
    const joined = parts.join('/');
    return joined.startsWith('/') ? joined : `/${joined}`;
}
function isSameSiteOrSubdomain(pageHost = '', apiHost = '') {
    const p = String(pageHost || '').toLowerCase();
    const a = String(apiHost || '').toLowerCase();
    if (!p || !a)
        return false;
    if (p === a)
        return true;
    const pParts = p.split('.');
    const aParts = a.split('.');
    if (pParts.length >= 2 && aParts.length >= 2) {
        return pParts.slice(-2).join('.') === aParts.slice(-2).join('.');
    }
    return false;
}
function extractTopLevelSchemaKeys(parsed) {
    if (parsed === null || parsed === undefined)
        return { keys: [], richness: 0 };
    if (Array.isArray(parsed)) {
        if (parsed.length === 0)
            return { keys: ['[]'], richness: 0 };
        const firstObj = parsed.find(item => item && typeof item === 'object' && !Array.isArray(item));
        const keys = firstObj ? Object.keys(firstObj).slice(0, 16) : ['items'];
        return { keys, richness: Math.min(40, parsed.length * 2 + keys.length) };
    }
    if (typeof parsed === 'object') {
        const keys = Object.keys(parsed).slice(0, 20);
        if (keys.length === 0)
            return { keys: [], richness: 0 };
        let nestedCount = 0;
        for (const k of keys) {
            const v = parsed[k];
            if (Array.isArray(v))
                nestedCount += Math.min(12, v.length);
            else if (v && typeof v === 'object')
                nestedCount += Object.keys(v).length;
            else if (typeof v === 'string' && v.trim().length > 0)
                nestedCount += 1;
            else if (typeof v === 'number' || typeof v === 'boolean')
                nestedCount += 1;
        }
        return { keys, richness: Math.min(50, keys.length * 2 + nestedCount) };
    }
    return { keys: [], richness: 0 };
}
function isReadOnlyGraphqlPost(postData = '') {
    const raw = String(postData || '').trim();
    if (!raw || raw.length > 8192)
        return { ok: false, normalizedJson: '' };
    try {
        const parsed = JSON.parse(raw);
        const items = Array.isArray(parsed) ? parsed : [parsed];
        if (items.length === 0 || items.length > 3)
            return { ok: false, normalizedJson: '' };
        for (const item of items) {
            if (!item || typeof item !== 'object')
                return { ok: false, normalizedJson: '' };
            const q = String(item.query || '').trim();
            if (!q)
                return { ok: false, normalizedJson: '' };
            if (/^\s*mutation\b/i.test(q) || /\bmutation\s*\{/i.test(q))
                return { ok: false, normalizedJson: '' };
        }
        return { ok: true, normalizedJson: JSON.stringify(parsed) };
    }
    catch {
        return { ok: false, normalizedJson: '' };
    }
}
function makeRouteId(workspaceId, pageOrigin, pagePathPattern, endpointUrl) {
    const input = `${workspaceId}|${pageOrigin}|${pagePathPattern}|${endpointUrl}`;
    let h1 = 2166136261;
    let h2 = 33554467;
    for (let i = 0; i < input.length; i += 1) {
        const c = input.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
        h2 = Math.imul(h2 ^ (c + i), 2654435761) >>> 0;
    }
    return `sr-${h1.toString(36)}-${h2.toString(36)}`;
}
export function extractShadowApiCandidate(input) {
    const pageCheck = validatePublicWebUrl(input.pageUrl, { allowLoopbackForTest: Boolean(input.allowLoopbackForTest) });
    const reqCheck = validatePublicWebUrl(input.requestUrl, { allowLoopbackForTest: Boolean(input.allowLoopbackForTest) });
    if (!pageCheck.ok || !reqCheck.ok || !pageCheck.url || !reqCheck.url)
        return null;
    if (isNoiseOrTrackerEndpoint(reqCheck.url))
        return null;
    const status = Number(input.status || 0);
    if (status < 200 || status >= 300)
        return null;
    const rType = String(input.resourceType || '').toLowerCase();
    if (rType && !['xhr', 'fetch', 'other'].includes(rType))
        return null;
    const ctype = String(input.contentType || '').toLowerCase();
    if (!ctype.includes('json') && !ctype.includes('graphql'))
        return null;
    const method = String(input.method || 'GET').trim().toUpperCase();
    if (method !== 'GET' && method !== 'POST')
        return null;
    let isGraphql = false;
    let postBodyJson = '';
    if (method === 'POST') {
        const gql = isReadOnlyGraphqlPost(input.postData || '');
        if (!gql.ok)
            return null;
        isGraphql = true;
        postBodyJson = gql.normalizedJson;
    }
    const bodyStr = String(input.responseBody || '').trim();
    if (!bodyStr || bodyStr.length > SHADOW_API_MAX_BODY_BYTES)
        return null;
    let parsedBody;
    try {
        parsedBody = JSON.parse(bodyStr);
    }
    catch {
        return null;
    }
    const { keys: schemaKeys, richness } = extractTopLevelSchemaKeys(parsedBody);
    if (schemaKeys.length === 0 || richness < 3)
        return null;
    // Reject error-only JSON envelopes
    if (parsedBody &&
        typeof parsedBody === 'object' &&
        !Array.isArray(parsedBody) &&
        (parsedBody.error || parsedBody.errors) &&
        !parsedBody.data &&
        !parsedBody.items &&
        !parsedBody.results) {
        return null;
    }
    const pageParsed = new URL(pageCheck.url);
    const reqParsed = new URL(reqCheck.url);
    const sameSite = isSameSiteOrSubdomain(pageParsed.hostname, reqParsed.hostname);
    const pathHasApiHint = /\/(?:api|graphql|v\d+|rest|data|query|search|feed|catalog|items|posts|records)\b/i.test(reqParsed.pathname);
    let score = richness;
    if (sameSite)
        score += 25;
    if (pathHasApiHint)
        score += 20;
    if (method === 'GET')
        score += 10;
    if (isGraphql)
        score += 10;
    if (bodyStr.length >= 256)
        score += 10;
    if (!sameSite && !pathHasApiHint)
        return null;
    const workspaceId = String(input.workspaceId || 'default').trim().slice(0, 64) || 'default';
    const pagePathPattern = canonicalizeShadowPath(pageParsed.pathname);
    const endpointPathPattern = canonicalizeShadowPath(reqParsed.pathname);
    const nowMs = Number(input.nowMs || Date.now());
    return {
        routeId: makeRouteId(workspaceId, pageParsed.origin, pagePathPattern, reqCheck.url),
        workspaceId,
        pageOrigin: pageParsed.origin,
        pagePathPattern,
        endpointUrl: reqCheck.url,
        endpointOrigin: reqParsed.origin,
        endpointPathPattern,
        method: method,
        safeHeaders: scrubShadowRequestHeaders(input.requestHeaders || {}),
        ...(postBodyJson ? { postBodyJson } : {}),
        isGraphql,
        schemaKeys,
        sampleByteSize: bodyStr.length,
        score,
        health: 'active',
        hits: 0,
        failures: 0,
        discoveredAtMs: nowMs,
        lastUsedAtMs: nowMs,
        lastLatencyMs: Math.max(0, Math.round(Number(input.latencyMs || 0))),
        expiresAtMs: nowMs + SHADOW_API_DEFAULT_TTL_MS,
    };
}
function summarizeJsonValue(val, depth = 0, lines = [], maxLines = 140) {
    if (lines.length >= maxLines)
        return;
    if (val === null || val === undefined)
        return;
    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
        const clean = String(val).replace(/\s+/g, ' ').trim();
        if (clean)
            lines.push(clean.slice(0, 400));
        return;
    }
    if (Array.isArray(val)) {
        for (let i = 0; i < Math.min(val.length, 30); i += 1) {
            if (lines.length >= maxLines)
                break;
            const item = val[i];
            if (item && typeof item === 'object') {
                const parts = [];
                for (const [k, v] of Object.entries(item)) {
                    if (v === null || v === undefined)
                        continue;
                    if (typeof v === 'object') {
                        const nestedStr = JSON.stringify(v);
                        if (nestedStr && nestedStr.length <= 140)
                            parts.push(`${k}: ${nestedStr}`);
                    }
                    else {
                        parts.push(`${k}: ${String(v).replace(/\s+/g, ' ').trim().slice(0, 160)}`);
                    }
                    if (parts.length >= 10)
                        break;
                }
                if (parts.length)
                    lines.push(`- ${parts.join(' | ')}`);
            }
            else {
                lines.push(`- ${String(item).replace(/\s+/g, ' ').trim().slice(0, 240)}`);
            }
        }
        return;
    }
    if (typeof val === 'object') {
        for (const [k, v] of Object.entries(val)) {
            if (lines.length >= maxLines)
                break;
            if (v === null || v === undefined)
                continue;
            if (typeof v === 'object') {
                if (depth < 2) {
                    lines.push(`## ${k}`);
                    summarizeJsonValue(v, depth + 1, lines, maxLines);
                }
                else {
                    const compact = JSON.stringify(v);
                    if (compact)
                        lines.push(`- **${k}**: ${compact.slice(0, 260)}`);
                }
            }
            else {
                lines.push(`- **${k}**: ${String(v).replace(/\s+/g, ' ').trim().slice(0, 320)}`);
            }
        }
    }
}
export function formatShadowJsonToMarkdown({ title = '', pageUrl = '', endpointUrl = '', payload, maxChars = 12000, }) {
    const cap = Math.max(400, Number(maxChars) || 12000);
    const lines = [];
    const headerTitle = String(title || '').trim() || (() => {
        try {
            return new URL(pageUrl || endpointUrl).hostname;
        }
        catch {
            return 'Shadow API Data';
        }
    })();
    lines.push(`# ${headerTitle}`);
    if (endpointUrl)
        lines.push(`Source API: ${endpointUrl}`);
    summarizeJsonValue(payload, 0, lines, 160);
    const textMarkdown = lines.join('\n').slice(0, cap);
    const headings = [{ level: 1, text: headerTitle.slice(0, 180) }];
    for (const ln of lines) {
        if (ln.startsWith('## ')) {
            headings.push({ level: 2, text: ln.slice(3).trim().slice(0, 180) });
            if (headings.length >= 20)
                break;
        }
    }
    return {
        title: headerTitle.slice(0, 220),
        textMarkdown,
        headings,
        links: [],
        interactiveElements: [],
    };
}
export function planShadowApiExecution({ pageUrl = '', workspaceId = 'default', keepSession = false, sessionId = '', selector = '', bypassShadowCache = false, allowShadowReplay = true, routeGraph = null, }) {
    if (!allowShadowReplay ||
        bypassShadowCache ||
        keepSession ||
        Boolean(String(sessionId || '').trim()) ||
        Boolean(String(selector || '').trim())) {
        return { path: 'browser_discovery', route: null };
    }
    const matched = routeGraph?.matchRoute?.(pageUrl, { workspaceId }) || null;
    if (matched) {
        return { path: 'shadow_cache', route: matched };
    }
    return { path: 'browser_discovery', route: null };
}
export function createShadowApiRouteGraph({ maxRoutes = SHADOW_API_MAX_ROUTES_DEFAULT, ttlMs = SHADOW_API_DEFAULT_TTL_MS, } = {}) {
    const routes = new Map();
    const cap = Math.max(8, Math.min(2048, Number(maxRoutes) || SHADOW_API_MAX_ROUTES_DEFAULT));
    const defaultTtl = Math.max(60_000, Number(ttlMs) || SHADOW_API_DEFAULT_TTL_MS);
    const pruneExpiredAndOverflow = (nowMs = Date.now()) => {
        for (const [id, rec] of routes.entries()) {
            if (rec.expiresAtMs <= nowMs) {
                routes.delete(id);
            }
        }
        if (routes.size <= cap)
            return;
        const sorted = Array.from(routes.values()).sort((a, b) => a.lastUsedAtMs - b.lastUsedAtMs);
        const excess = routes.size - cap;
        for (let i = 0; i < excess; i += 1) {
            routes.delete(sorted[i].routeId);
        }
    };
    const recordDiscovery = (candidate, nowMs = Date.now()) => {
        if (!candidate || !candidate.routeId)
            return null;
        pruneExpiredAndOverflow(nowMs);
        const prev = routes.get(candidate.routeId);
        const next = prev
            ? {
                ...prev,
                ...candidate,
                hits: prev.hits,
                failures: 0,
                health: 'active',
                discoveredAtMs: prev.discoveredAtMs,
                lastUsedAtMs: nowMs,
                expiresAtMs: nowMs + defaultTtl,
            }
            : {
                ...candidate,
                expiresAtMs: candidate.expiresAtMs || nowMs + defaultTtl,
            };
        routes.set(next.routeId, next);
        pruneExpiredAndOverflow(nowMs);
        return next;
    };
    const matchRoute = (pageUrl, { workspaceId = 'default', nowMs = Date.now() } = {}) => {
        let parsed;
        try {
            parsed = new URL(String(pageUrl || '').trim());
        }
        catch {
            return null;
        }
        pruneExpiredAndOverflow(nowMs);
        const ws = String(workspaceId || 'default').trim() || 'default';
        const targetOrigin = parsed.origin;
        const targetPattern = canonicalizeShadowPath(parsed.pathname);
        let best = null;
        let bestScore = -1;
        for (const rec of routes.values()) {
            if (rec.workspaceId !== ws)
                continue;
            if (rec.health !== 'active' || rec.expiresAtMs <= nowMs)
                continue;
            if (rec.pageOrigin !== targetOrigin)
                continue;
            if (rec.pagePathPattern !== targetPattern)
                continue;
            const effectiveScore = rec.score + Math.min(30, rec.hits * 3);
            if (effectiveScore > bestScore) {
                bestScore = effectiveScore;
                best = rec;
            }
        }
        return best ? { ...best } : null;
    };
    const recordHit = (routeId, { latencyMs = 0, nowMs = Date.now() } = {}) => {
        const rec = routes.get(routeId);
        if (!rec)
            return null;
        rec.hits += 1;
        rec.failures = 0;
        rec.health = 'active';
        rec.lastUsedAtMs = nowMs;
        rec.lastLatencyMs = Math.max(0, Math.round(Number(latencyMs) || 0));
        rec.expiresAtMs = nowMs + defaultTtl;
        return { ...rec };
    };
    const recordDrift = (routeId, { nowMs = Date.now() } = {}) => {
        const rec = routes.get(routeId);
        if (!rec)
            return null;
        rec.failures += 1;
        rec.health = 'drifted';
        rec.lastUsedAtMs = nowMs;
        return { ...rec };
    };
    const listRoutes = (workspaceId) => {
        pruneExpiredAndOverflow();
        const ws = workspaceId ? String(workspaceId).trim() : '';
        return Array.from(routes.values())
            .filter(r => (!ws || r.workspaceId === ws))
            .sort((a, b) => b.lastUsedAtMs - a.lastUsedAtMs)
            .map(r => ({ ...r }));
    };
    const clearWorkspaceRoutes = (workspaceId = 'default') => {
        const ws = String(workspaceId || 'default').trim() || 'default';
        let removed = 0;
        for (const [id, rec] of routes.entries()) {
            if (rec.workspaceId === ws) {
                routes.delete(id);
                removed += 1;
            }
        }
        return removed;
    };
    const exportSnapshot = () => {
        pruneExpiredAndOverflow();
        return Array.from(routes.values()).map(r => ({ ...r }));
    };
    const hydrateSnapshot = (items = [], nowMs = Date.now()) => {
        let loaded = 0;
        for (const raw of Array.isArray(items) ? items : []) {
            if (!raw || !raw.routeId || !raw.endpointUrl)
                continue;
            if (Number(raw.expiresAtMs || 0) <= nowMs)
                continue;
            const urlChk = validatePublicWebUrl(raw.endpointUrl);
            if (!urlChk.ok)
                continue;
            routes.set(raw.routeId, {
                ...raw,
                safeHeaders: scrubShadowRequestHeaders(raw.safeHeaders || {}),
            });
            loaded += 1;
        }
        pruneExpiredAndOverflow(nowMs);
        return loaded;
    };
    const getStats = (workspaceId) => {
        const all = listRoutes(workspaceId);
        let active = 0;
        let drifted = 0;
        let totalHits = 0;
        for (const r of all) {
            if (r.health === 'active')
                active += 1;
            else
                drifted += 1;
            totalHits += r.hits;
        }
        return { total: all.length, active, drifted, totalHits };
    };
    return {
        recordDiscovery,
        matchRoute,
        recordHit,
        recordDrift,
        listRoutes,
        clearWorkspaceRoutes,
        exportSnapshot,
        hydrateSnapshot,
        getStats,
    };
}
//# sourceMappingURL=shadow-api.js.map