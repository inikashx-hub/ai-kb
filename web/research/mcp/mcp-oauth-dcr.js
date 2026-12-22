/**
 * Remote MCP OAuth 2.1 + PKCE + RFC 9728 / RFC 8414 / RFC 7591 DCR / CIMD Helpers
 * & Plug-and-Play Marketplace + Official MCP Registry (server.json) Normalizers.
 * Pure runtime-agnostic ESM (browser + Worker + Node).
 */
export const MCP_REGISTRY_DEFAULT_URL = 'https://registry.modelcontextprotocol.io/v0/servers';
export const MCP_ARXIV_SCALE_REFERENCES = [
    { id: 'arXiv:2612.22756', short: 'ToolDerive / EGCA (Dec 2026)', role: 'Backward prerequisite matching on unmet params' },
    { id: 'arXiv:2611.41880', short: 'Stateless MCP Transitions (Nov 2026)', role: 'Stateless-first with 2025-03-26 fallback' },
    { id: 'arXiv:2610.05319', short: 'MCPacific (Oct 2026)', role: 'Hierarchical functional category taxonomy' },
    { id: 'arXiv:2604.21816', short: 'Tool Attention (Apr 2026)', role: 'ISO gating & lazy schema loading (~95% savings)' },
    { id: 'arXiv:2601.08276', short: 'ToolACE-MCP (Jan 2026)', role: 'History-aware transition routing priors' },
    { id: 'arXiv:2506.01056', short: 'MCP-Zero (Jun 2025)', role: 'Active discovery + coarse-to-fine server-then-tool routing' },
    { id: 'arXiv:2505.06416', short: 'ScaleMCP (May 2025)', role: 'Auto-syncing dynamic connector index' },
    { id: 'arXiv:2505.03275', short: 'RAG-MCP (May 2025)', role: 'Semantic top-K tool retrieval prior to prompt injection' },
];
export const MCP_MARKETPLACE_CATEGORIES = [
    { id: 'all', label: 'All' },
    { id: 'dev_code', label: 'Dev & Code' },
    { id: 'cloud', label: 'Cloud & Data' },
    { id: 'knowledge', label: 'Knowledge' },
    { id: 'communication', label: 'Communication' },
    { id: 'design', label: 'Design' },
];
export const MCP_MARKETPLACE_CATALOG = [
    {
        providerId: 'slack',
        connectorId: 'curated-slack',
        name: 'Slack',
        tagline: 'Channels, threads, message search, and team replies',
        category: 'communication',
        curated: true,
        endpoint: '',
        oauthMode: 'curated',
        oauth21Ready: false,
        supportsDcr: false,
    },
    {
        providerId: 'notion',
        connectorId: 'curated-notion',
        name: 'Notion',
        tagline: 'Workspace search, pages, databases, and structured notes',
        category: 'knowledge',
        curated: true,
        endpoint: 'https://mcp.notion.com/mcp',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'github',
        connectorId: 'curated-github',
        name: 'GitHub',
        tagline: 'Repositories, code search, issues, pull requests, and reviews',
        category: 'dev_code',
        curated: true,
        endpoint: 'https://api.githubcopilot.com/mcp/',
        oauthMode: 'curated',
        oauth21Ready: true,
        supportsDcr: false,
    },
    {
        providerId: 'linear',
        connectorId: 'curated-linear',
        name: 'Linear',
        tagline: 'Teams, triage queues, issues, cycles, and status updates',
        category: 'dev_code',
        curated: true,
        endpoint: 'https://mcp.linear.app/mcp',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'atlassian',
        connectorId: 'remote-atlassian',
        name: 'Atlassian',
        tagline: 'Jira issues, sprints, Confluence spaces, and project docs',
        category: 'dev_code',
        curated: false,
        endpoint: 'https://mcp.atlassian.com/v1/sse',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'cloudflare',
        connectorId: 'remote-cloudflare',
        name: 'Cloudflare',
        tagline: 'Workers, KV, D1, R2 buckets, and edge deployment diagnostics',
        category: 'cloud',
        curated: false,
        endpoint: 'https://bindings.mcp.cloudflare.com/mcp',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'neon',
        connectorId: 'remote-neon',
        name: 'Neon Postgres',
        tagline: 'Serverless Postgres branches, SQL inspection, and schema diffs',
        category: 'cloud',
        curated: false,
        endpoint: 'https://mcp.neon.tech/mcp',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'supabase',
        connectorId: 'remote-supabase',
        name: 'Supabase',
        tagline: 'SQL databases, project tables, auth logs, and edge functions',
        category: 'cloud',
        curated: false,
        endpoint: 'https://mcp.supabase.com/mcp',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'vercel',
        connectorId: 'remote-vercel',
        name: 'Vercel',
        tagline: 'Deployments, build logs, preview URLs, and project domains',
        category: 'cloud',
        curated: false,
        endpoint: 'https://mcp.vercel.com',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'stripe',
        connectorId: 'remote-stripe',
        name: 'Stripe',
        tagline: 'Billing records, invoices, products, and test webhooks',
        category: 'cloud',
        curated: false,
        endpoint: 'https://mcp.stripe.com',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'sentry',
        connectorId: 'remote-sentry',
        name: 'Sentry',
        tagline: 'Production stack traces, error triage, and release regressions',
        category: 'dev_code',
        curated: false,
        endpoint: 'https://mcp.sentry.dev/mcp',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'posthog',
        connectorId: 'remote-posthog',
        name: 'PostHog',
        tagline: 'Product analytics, funnels, feature flags, and session insights',
        category: 'cloud',
        curated: false,
        endpoint: 'https://mcp.posthog.com/mcp',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'figma',
        connectorId: 'remote-figma',
        name: 'Figma',
        tagline: 'Design frames, variables, tokens, and component specs',
        category: 'design',
        curated: false,
        endpoint: 'https://mcp.figma.com/mcp',
        oauthMode: 'oauth21_dcr',
        oauth21Ready: true,
        supportsDcr: true,
    },
    {
        providerId: 'context7',
        connectorId: 'remote-context7',
        name: 'Context7 Docs',
        tagline: 'Up-to-date framework & library documentation lookup',
        category: 'knowledge',
        curated: false,
        endpoint: 'https://mcp.context7.com/mcp',
        oauthMode: 'public',
        oauth21Ready: false,
        supportsDcr: false,
    },
    {
        providerId: 'deepwiki',
        connectorId: 'remote-deepwiki',
        name: 'DeepWiki',
        tagline: 'Repository architecture summaries and codebase Q&A',
        category: 'knowledge',
        curated: false,
        endpoint: 'https://mcp.deepwiki.com/mcp',
        oauthMode: 'public',
        oauth21Ready: false,
        supportsDcr: false,
    },
    {
        providerId: 'playwright',
        connectorId: 'stdio-playwright',
        name: 'Playwright Browser',
        tagline: 'Browser automation, DOM inspection, screenshots, and e2e checks',
        category: 'dev_code',
        curated: false,
        transport: 'stdio',
        endpoint: '',
        command: 'npx',
        args: ['-y', '@playwright/mcp@latest'],
        oauthMode: 'local_stdio',
        oauth21Ready: false,
        supportsDcr: false,
    },
];
const CATEGORY_ALIAS_MAP = {
    dev: 'dev_code',
    dev_repo: 'dev_code',
    'dev_&_code': 'dev_code',
    code: 'dev_code',
    productivity: 'knowledge',
    docs: 'knowledge',
    ai: 'knowledge',
    data_ai: 'cloud',
    data: 'cloud',
    database: 'cloud',
    comms: 'communication',
    chat: 'communication',
};
export function normalizeMarketplaceCategory(rawCategory = 'all') {
    const clean = String(rawCategory || 'all').trim().toLowerCase();
    if (!clean || clean === 'all')
        return 'all';
    if (clean === 'remote_mcp')
        return 'remote_mcp';
    return CATEGORY_ALIAS_MAP[clean] || clean;
}
export function inferMcpacificCategory(text = '') {
    const s = String(text || '').toLowerCase();
    if (/\b(figma|design|sketch|canvas|ui|svg|color|theme|prototype|font)\b/.test(s))
        return 'design';
    if (/\b(slack|discord|mail|gmail|calendar|chat|message|teams|zoom|sms|email|notification)\b/.test(s))
        return 'communication';
    if (/\b(postgres|sql|mysql|redis|mongo|supabase|neon|cloudflare|aws|gcp|azure|vercel|stripe|analytics|posthog|cloud|s3|bucket|billing|db|database)\b/.test(s))
        return 'cloud';
    if (/\b(github|gitlab|linear|jira|atlassian|sentry|playwright|docker|git|code|repo|issue|pr|build|test|debug|ci|cd|terminal)\b/.test(s))
        return 'dev_code';
    return 'knowledge';
}
export function filterMcpMarketplace(catalog = MCP_MARKETPLACE_CATALOG, { query = '', category = 'all' } = {}) {
    const list = Array.isArray(catalog) ? catalog : MCP_MARKETPLACE_CATALOG;
    const q = String(query || '').trim().toLowerCase();
    const cat = normalizeMarketplaceCategory(category);
    return list.filter((item) => {
        if (cat === 'remote_mcp') {
            const hasRemote = Boolean(item?.endpoint && String(item.endpoint).trim());
            if (!hasRemote)
                return false;
        }
        else if (cat && cat !== 'all') {
            if (String(item?.category || '').toLowerCase() !== cat) {
                return false;
            }
        }
        if (!q)
            return true;
        const hay = `${item?.name || ''} ${item?.tagline || ''} ${item?.description || ''} ${item?.providerId || ''} ${item?.registryName || ''} ${item?.category || ''} ${item?.endpoint || ''}`.toLowerCase();
        return hay.includes(q);
    });
}
function isBlockedPrivateHost(hostname = '') {
    const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
    if (!h)
        return true;
    if (h === '169.254.169.254' || h === 'metadata.google.internal' || h.endsWith('.internal'))
        return true;
    if (/^127\./.test(h) || h === 'localhost' || h === '::1' || h === '0.0.0.0')
        return true;
    if (/^10\./.test(h) || /^192\.168\./.test(h))
        return true;
    const m172 = h.match(/^172\.(\d+)\./);
    if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31)
        return true;
    if (/^fc[0-9a-f]{2}:/i.test(h) || /^fd[0-9a-f]{2}:/i.test(h) || /^fe80:/i.test(h))
        return true;
    return false;
}
export function validateRemoteOAuthUrl(rawUrl = '', { allowLocalhost = false } = {}) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed)
        return { ok: false, error: 'URL is required.' };
    let u;
    try {
        u = new URL(trimmed);
    }
    catch {
        return { ok: false, error: 'Invalid OAuth or MCP endpoint URL.' };
    }
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const isLoopback = h === 'localhost' || h === '127.0.0.1' || h === '::1';
    if (u.protocol === 'https:') {
        if (isBlockedPrivateHost(h) && !(allowLocalhost && isLoopback)) {
            return { ok: false, error: `Private or metadata host "${u.hostname}" is blocked.` };
        }
    }
    else if (u.protocol === 'http:' && allowLocalhost && isLoopback) {
        // Allowed only when explicitly permitted in local/test harnesses
    }
    else {
        return { ok: false, error: 'Remote OAuth endpoints must use https://.' };
    }
    if (u.username || u.password) {
        return { ok: false, error: 'Credentials inside URL are not permitted.' };
    }
    return {
        ok: true,
        url: u.toString(),
        origin: u.origin,
        hostname: u.hostname,
    };
}
function sanitizeSlug(raw = '', maxLen = 40) {
    return String(raw || '')
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, maxLen);
}
/**
 * Normalize an Official MCP Registry `server.json` record (v0 / v0.1 format: `{ server, _meta }` or direct object)
 * into a 1-click plug-and-play marketplace entry with SSRF-validated endpoints and command extraction.
 */
export function parseMcpRegistryServerEntry(rawEntry = {}, { allowLocalhost = false } = {}) {
    if (!rawEntry || typeof rawEntry !== 'object')
        return null;
    const server = rawEntry.server && typeof rawEntry.server === 'object' ? rawEntry.server : rawEntry;
    const meta = rawEntry._meta && typeof rawEntry._meta === 'object' ? rawEntry._meta : {};
    const registryName = String(server.name || '').trim();
    const displayNameRaw = String(server.title ||
        (registryName.includes('/') ? registryName.split('/').slice(1).join('/') : registryName) ||
        '').trim();
    if (!registryName && !displayNameRaw)
        return null;
    const displayName = displayNameRaw
        .replace(/^mcp[-_]?/i, '')
        .replace(/[-_]+/g, ' ')
        .replace(/\b\w/g, c => c.toUpperCase())
        .trim() || displayNameRaw;
    const description = String(server.description || '').trim().slice(0, 220);
    const version = String(server.version || '').trim().slice(0, 32);
    const remotes = Array.isArray(server.remotes) ? server.remotes : [];
    const packages = Array.isArray(server.packages) ? server.packages : [];
    let chosenEndpoint = '';
    let transport = '';
    let oauthMode = 'public';
    let command = '';
    let args = [];
    for (const r of remotes) {
        if (!r || typeof r !== 'object')
            continue;
        const rType = String(r.type || r.transportType || '').toLowerCase();
        const candidateUrl = String(r.url || '').trim();
        if (!candidateUrl || (rType && !/http|sse/.test(rType)))
            continue;
        const urlCheck = validateRemoteOAuthUrl(candidateUrl, { allowLocalhost });
        if (!urlCheck.ok || !urlCheck.url)
            continue;
        chosenEndpoint = urlCheck.url;
        transport = 'streamable_http';
        const headers = Array.isArray(r.headers) ? r.headers : [];
        const hasAuthHeader = headers.some((h) => /auth|token|key|bearer/i.test(String(h?.name || '')));
        oauthMode = hasAuthHeader ? 'token' : 'oauth21_dcr';
        break;
    }
    if (!chosenEndpoint) {
        for (const p of packages) {
            if (!p || typeof p !== 'object')
                continue;
            const regType = String(p.registryType || p.registry_name || '').toLowerCase();
            const ident = String(p.identifier || p.name || '').trim();
            if (!ident || /[;&|`$><\r\n]/.test(ident))
                continue;
            if (regType === 'npm') {
                command = 'npx';
                args = ['-y', ident];
                transport = 'stdio';
                oauthMode = 'local_stdio';
                break;
            }
            if (regType === 'pypi' || regType === 'uv') {
                command = 'uvx';
                args = [ident];
                transport = 'stdio';
                oauthMode = 'local_stdio';
                break;
            }
        }
    }
    if (!transport)
        return null;
    const slug = sanitizeSlug(registryName || displayName, 36) || 'mcp-server';
    const category = inferMcpacificCategory(`${registryName} ${displayName} ${description}`);
    const isOfficial = Boolean(meta?.['io.modelcontextprotocol.registry/official']?.status === 'active' ||
        server.repository?.url ||
        remotes.length ||
        packages.length);
    return {
        providerId: slug,
        connectorId: `reg-${slug}`.slice(0, 28),
        registryName,
        name: displayName,
        tagline: description || `${transport === 'streamable_http' ? 'Remote MCP' : 'Local package MCP'} (${registryName})`,
        description,
        version,
        category,
        curated: false,
        source: 'registry',
        isOfficial,
        transport,
        endpoint: chosenEndpoint,
        command,
        args,
        oauthMode,
        oauth21Ready: oauthMode === 'oauth21_dcr',
        supportsDcr: oauthMode === 'oauth21_dcr',
        websiteUrl: String(server.websiteUrl || server.repository?.url || '').trim(),
    };
}
export function normalizeMcpRegistrySearchResponse(payload = {}, { query = '', category = 'all', allowLocalhost = false } = {}) {
    const rawList = Array.isArray(payload?.servers)
        ? payload.servers
        : Array.isArray(payload?.items)
            ? payload.items
            : Array.isArray(payload)
                ? payload
                : [];
    const normalized = [];
    const seen = new Set();
    for (const raw of rawList) {
        const parsed = parseMcpRegistryServerEntry(raw, { allowLocalhost });
        if (!parsed)
            continue;
        const dedupeKey = parsed.endpoint ? parsed.endpoint.replace(/\/+$/, '').toLowerCase() : parsed.registryName.toLowerCase();
        if (seen.has(dedupeKey))
            continue;
        seen.add(dedupeKey);
        normalized.push(parsed);
    }
    const filtered = filterMcpMarketplace(normalized, { query, category });
    return {
        items: filtered,
        nextCursor: String(payload?.metadata?.nextCursor || payload?.nextCursor || '').trim(),
    };
}
export function mergeMcpMarketplaceWithRegistry({ catalog = MCP_MARKETPLACE_CATALOG, registryItems = [], connectors = [], query = '', category = 'all', } = {}) {
    const merged = [];
    const seenKeys = new Set();
    const addUnique = (item, defaultSource) => {
        if (!item)
            return;
        const endpointKey = item.endpoint ? String(item.endpoint).replace(/\/+$/, '').toLowerCase() : '';
        const providerKey = String(item.providerId || item.id || '').toLowerCase();
        const regKey = String(item.registryName || '').toLowerCase();
        if ((endpointKey && seenKeys.has(`ep:${endpointKey}`)) || (regKey && seenKeys.has(`reg:${regKey}`)) || (providerKey && seenKeys.has(`pid:${providerKey}`))) {
            return;
        }
        if (endpointKey)
            seenKeys.add(`ep:${endpointKey}`);
        if (regKey)
            seenKeys.add(`reg:${regKey}`);
        if (providerKey)
            seenKeys.add(`pid:${providerKey}`);
        merged.push({ source: defaultSource, ...item });
    };
    for (const item of Array.isArray(catalog) ? catalog : MCP_MARKETPLACE_CATALOG) {
        addUnique(item, item?.curated ? 'curated' : 'marketplace');
    }
    for (const item of Array.isArray(registryItems) ? registryItems : []) {
        addUnique(item, 'registry');
    }
    const byKey = new Map();
    for (const c of Array.isArray(connectors) ? connectors : []) {
        if (!c)
            continue;
        if (c.providerId)
            byKey.set(String(c.providerId).toLowerCase(), c);
        if (c.id)
            byKey.set(String(c.id).toLowerCase(), c);
        if (c.endpoint)
            byKey.set(String(c.endpoint).replace(/\/+$/, '').toLowerCase(), c);
    }
    const filtered = filterMcpMarketplace(merged, { query, category });
    return filtered.map((item) => {
        const conn = byKey.get(String(item.connectorId || '').toLowerCase()) ||
            byKey.get(String(item.id || '').toLowerCase()) ||
            byKey.get(String(item.providerId || '').toLowerCase()) ||
            (item.endpoint ? byKey.get(String(item.endpoint).replace(/\/+$/, '').toLowerCase()) : null) ||
            null;
        const connected = Boolean(conn && (conn.hasAuth || conn.status === 'connected' || conn.transport === 'builtin'));
        return {
            ...item,
            id: item.providerId || item.connectorId || item.id,
            connected,
            connectorStatus: conn ? conn.status : 'available',
            connectorId: conn ? conn.id : item.connectorId || item.id,
            activeToolCount: conn ? (conn.tools || []).length : (item.toolCount || 0),
        };
    });
}
function bytesToBase64Url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 1) {
        bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
export async function generatePkcePairAsync() {
    const rand = new Uint8Array(32);
    crypto.getRandomValues(rand);
    const codeVerifier = bytesToBase64Url(rand);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
    const codeChallenge = bytesToBase64Url(new Uint8Array(digest));
    return {
        codeVerifier,
        codeChallenge,
        codeChallengeMethod: 'S256',
    };
}
export function parseWwwAuthenticateResourceMetadata(headerValue = '') {
    const raw = String(headerValue || '').trim();
    if (!raw)
        return { scheme: '', resourceMetadataUrl: '', scope: '', error: '' };
    const schemeMatch = raw.match(/^([A-Za-z0-9_-]+)\s+/);
    const scheme = schemeMatch ? schemeMatch[1] : '';
    const extractParam = (name) => {
        const re = new RegExp(`${name}\\s*=\\s*"([^"]*)"`, 'i');
        const m = raw.match(re);
        if (m)
            return m[1];
        const re2 = new RegExp(`${name}\\s*=\\s*([^,\\s]+)`, 'i');
        const m2 = raw.match(re2);
        return m2 ? m2[1] : '';
    };
    return {
        scheme,
        resourceMetadataUrl: extractParam('resource_metadata'),
        scope: extractParam('scope'),
        error: extractParam('error'),
    };
}
export function buildProtectedResourceWellKnownUrls(resourceUrl = '') {
    const u = new URL(String(resourceUrl || ''));
    const cleanPath = u.pathname && u.pathname !== '/' ? u.pathname.replace(/\/+$/, '') : '';
    const urls = [];
    if (cleanPath) {
        urls.push(`${u.origin}/.well-known/oauth-protected-resource${cleanPath}`);
    }
    urls.push(`${u.origin}/.well-known/oauth-protected-resource`);
    return Array.from(new Set(urls));
}
export function normalizeProtectedResourceMetadata(raw = {}, fallbackResourceUrl = '') {
    const src = raw && typeof raw === 'object' ? raw : {};
    const authServers = Array.isArray(src.authorization_servers)
        ? src.authorization_servers.map((s) => String(s || '').trim()).filter(Boolean)
        : [];
    const scopesSupported = Array.isArray(src.scopes_supported)
        ? src.scopes_supported.map((s) => String(s || '').trim()).filter(Boolean)
        : [];
    return {
        resource: String(src.resource || fallbackResourceUrl || '').trim(),
        resourceName: String(src.resource_name || src.name || '').trim(),
        authorizationServers: authServers,
        scopesSupported,
        bearerMethodsSupported: Array.isArray(src.bearer_methods_supported) ? src.bearer_methods_supported : ['header'],
    };
}
export function buildAuthServerWellKnownUrls(issuerUrl = '') {
    const u = new URL(String(issuerUrl || ''));
    const cleanPath = u.pathname && u.pathname !== '/' ? u.pathname.replace(/\/+$/, '') : '';
    const urls = [];
    if (cleanPath) {
        urls.push(`${u.origin}/.well-known/oauth-authorization-server${cleanPath}`);
        urls.push(`${u.origin}/.well-known/openid-configuration${cleanPath}`);
        urls.push(`${u.origin}${cleanPath}/.well-known/openid-configuration`);
    }
    else {
        urls.push(`${u.origin}/.well-known/oauth-authorization-server`);
        urls.push(`${u.origin}/.well-known/openid-configuration`);
    }
    return Array.from(new Set(urls));
}
export function normalizeAuthorizationServerMetadata(raw = {}, issuerFallback = '') {
    const src = raw && typeof raw === 'object' ? raw : {};
    const codeChallengeMethodsSupported = Array.isArray(src.code_challenge_methods_supported)
        ? src.code_challenge_methods_supported.map(String)
        : ['S256'];
    const tokenEndpointAuthMethodsSupported = Array.isArray(src.token_endpoint_auth_methods_supported)
        ? src.token_endpoint_auth_methods_supported.map(String)
        : ['none'];
    return {
        issuer: String(src.issuer || issuerFallback || '').trim(),
        authorizationEndpoint: String(src.authorization_endpoint || '').trim(),
        tokenEndpoint: String(src.token_endpoint || '').trim(),
        registrationEndpoint: String(src.registration_endpoint || '').trim(),
        scopesSupported: Array.isArray(src.scopes_supported) ? src.scopes_supported.map(String) : [],
        tokenEndpointAuthMethodsSupported,
        codeChallengeMethodsSupported,
        supportsPkceS256: codeChallengeMethodsSupported.includes('S256'),
        clientIdMetadataDocumentSupported: Boolean(src.client_id_metadata_document_supported),
    };
}
export function buildDynamicClientRegistrationRequest({ redirectUri = '', clientName = 'AI Workspace MCP Client', clientUri = '', scopes = [], tokenEndpointAuthMethod = 'none', } = {}) {
    const scopeStr = Array.isArray(scopes) ? scopes.filter(Boolean).join(' ') : String(scopes || '').trim();
    const payload = {
        client_name: String(clientName || 'AI Workspace MCP Client').slice(0, 120),
        redirect_uris: redirectUri ? [String(redirectUri)] : [],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: String(tokenEndpointAuthMethod || 'none'),
    };
    if (clientUri)
        payload.client_uri = String(clientUri);
    if (scopeStr)
        payload.scope = scopeStr;
    return payload;
}
export function validateDynamicClientRegistrationResponse(json = {}) {
    const src = json && typeof json === 'object' ? json : {};
    const clientId = String(src.client_id || '').trim();
    if (!clientId) {
        return { ok: false, error: 'Dynamic Client Registration response missing client_id.' };
    }
    return {
        ok: true,
        clientId,
        clientSecret: String(src.client_secret || '').trim(),
        tokenEndpointAuthMethod: String(src.token_endpoint_auth_method || (src.client_secret ? 'client_secret_post' : 'none')).trim(),
        clientSecretExpiresAt: Number(src.client_secret_expires_at || 0) || 0,
    };
}
export function buildOAuth21AuthorizeUrl({ authorizationEndpoint = '', clientId = '', redirectUri = '', state = '', codeChallenge = '', codeChallengeMethod = 'S256', resource = '', scopes = [], } = {}) {
    const url = new URL(String(authorizationEndpoint));
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', String(clientId));
    if (redirectUri)
        url.searchParams.set('redirect_uri', String(redirectUri));
    if (state)
        url.searchParams.set('state', String(state));
    if (codeChallenge) {
        url.searchParams.set('code_challenge', String(codeChallenge));
        url.searchParams.set('code_challenge_method', String(codeChallengeMethod || 'S256'));
    }
    if (resource)
        url.searchParams.set('resource', String(resource));
    const scopeStr = Array.isArray(scopes) ? scopes.filter(Boolean).join(' ') : String(scopes || '').trim();
    if (scopeStr)
        url.searchParams.set('scope', scopeStr);
    return url.toString();
}
export function buildClientMetadataDocument({ appUrl = '', redirectUri = '', clientName = 'AI Workspace MCP Client', scopes = [], } = {}) {
    const cleanAppUrl = String(appUrl || '').replace(/\/+$/, '');
    const clientId = cleanAppUrl ? `${cleanAppUrl}/.well-known/oauth-client.json` : 'https://localhost/.well-known/oauth-client.json';
    return {
        client_id: clientId,
        client_name: String(clientName || 'AI Workspace MCP Client'),
        client_uri: cleanAppUrl || undefined,
        redirect_uris: redirectUri ? [redirectUri] : [],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: Array.isArray(scopes) ? scopes.filter(Boolean).join(' ') : String(scopes || ''),
    };
}
//# sourceMappingURL=mcp-oauth-dcr.js.map