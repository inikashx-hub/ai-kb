/**
 * Remote MCP OAuth 2.1 + PKCE + RFC 9728 / RFC 8414 / RFC 7591 DCR Helpers
 * & Marketplace Catalog. Pure runtime-agnostic ESM (browser + Worker + Node).
 */
export const MCP_MARKETPLACE_CATEGORIES = [
    { id: 'all', label: 'All' },
    { id: 'communication', label: 'Communication' },
    { id: 'knowledge', label: 'Knowledge' },
    { id: 'dev_code', label: 'Dev & Code' },
    { id: 'cloud', label: 'Cloud & Data' },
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
        supportsDcr: false,
    },
];
export function filterMcpMarketplace(catalog = MCP_MARKETPLACE_CATALOG, { query = '', category = 'all' } = {}) {
    const list = Array.isArray(catalog) ? catalog : MCP_MARKETPLACE_CATALOG;
    const q = String(query || '').trim().toLowerCase();
    const cat = String(category || 'all').trim().toLowerCase();
    return list.filter(item => {
        if (cat && cat !== 'all' && String(item?.category || '').toLowerCase() !== cat) {
            return false;
        }
        if (!q)
            return true;
        const hay = `${item?.name || ''} ${item?.tagline || ''} ${item?.providerId || ''} ${item?.category || ''} ${item?.endpoint || ''}`.toLowerCase();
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
        if (!isLoopback && isBlockedPrivateHost(h)) {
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
    }
    urls.push(`${u.origin}/.well-known/oauth-authorization-server`);
    urls.push(`${u.origin}/.well-known/openid-configuration`);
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