/**
 * Pure-ESM OAuth 2.1 + PKCE + RFC 9728 / RFC 8414 / RFC 7591 (DCR) + MCP Marketplace Core.
 * Shared across Express server, browser UI (marketplace filtering/rendering), and node:test suites.
 */

import { CURATED_MCP_DIRECTORY } from './mcp-directory-core.mjs';

const PRIVATE_OR_LOCAL_IPV4_RE = /^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/;
const PRIVATE_OR_LOCAL_HOST_RE = /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.arpa|ip6-localhost|metadata\.google\.internal|metadata)$/i;

export function isLocalhostHostname(hostname = '') {
  const clean = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '::1';
}

export function validateRemoteOAuthUrl(rawUrl = '', { allowLocalhost = false, requireHttps = true } = {}) {
  const input = String(rawUrl || '').trim();
  if (!input) {
    return { ok: false, error: 'URL is required.' };
  }
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isLocal = isLocalhostHostname(hostname);

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Credentials inside URL are not allowed.' };
  }

  if (parsed.protocol === 'http:') {
    if (!allowLocalhost || !isLocal) {
      return {
        ok: false,
        error: requireHttps ? 'OAuth/MCP URLs must use https:// (except localhost in dev mode).' : 'Invalid protocol.',
      };
    }
  } else if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only https:// URLs are allowed.' };
  }

  if (!isLocal) {
    if (
      PRIVATE_OR_LOCAL_IPV4_RE.test(hostname) ||
      PRIVATE_OR_LOCAL_HOST_RE.test(hostname) ||
      /^(::1|::|fe80:|fc00:|fd00:|::ffff:127\.|::ffff:10\.|::ffff:169\.254\.|::ffff:192\.168\.)/i.test(hostname)
    ) {
      return { ok: false, error: 'Private, loopback, or link-local hosts are blocked for SSRF safety.' };
    }
  } else if (!allowLocalhost) {
    return { ok: false, error: 'Localhost OAuth/MCP URLs are disabled in this environment.' };
  }

  parsed.hash = '';
  return { ok: true, url: parsed.toString(), origin: parsed.origin, parsed };
}

/**
 * Parse RFC 9728 `WWW-Authenticate: Bearer ...` challenge parameters.
 */
export function parseWwwAuthenticateResourceMetadata(headerValue = '') {
  const raw = String(headerValue || '').trim();
  if (!raw) {
    return { scheme: '', resourceMetadataUrl: '', scope: '', error: '', errorDescription: '' };
  }
  const schemeMatch = /^([A-Za-z0-9!#$%&'*+.^_`|~-]+)\s+(.*)$/.exec(raw);
  const scheme = schemeMatch ? schemeMatch[1] : '';
  const rest = schemeMatch ? schemeMatch[2] : raw;

  const params = {};
  const pairRe = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|([^,\s]+))/g;
  let m;
  while ((m = pairRe.exec(rest)) !== null) {
    const key = String(m[1] || '').toLowerCase();
    const val = m[2] !== undefined ? m[2] : (m[3] || '');
    params[key] = val.trim();
  }

  return {
    scheme,
    resourceMetadataUrl: params.resource_metadata || '',
    scope: params.scope || '',
    error: params.error || '',
    errorDescription: params.error_description || '',
  };
}

/**
 * RFC 9728 Section 3.1:
 * If resource URL has a non-root path, try `<origin>/.well-known/oauth-protected-resource<path>` first,
 * then fallback to `<origin>/.well-known/oauth-protected-resource`.
 */
export function buildProtectedResourceWellKnownUrls(resourceUrl = '') {
  const parsed = new URL(String(resourceUrl || '').trim());
  const origin = parsed.origin;
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const urls = [];
  if (cleanPath && cleanPath !== '/') {
    urls.push(`${origin}/.well-known/oauth-protected-resource${cleanPath}`);
  }
  urls.push(`${origin}/.well-known/oauth-protected-resource`);
  return Array.from(new Set(urls));
}

export function normalizeProtectedResourceMetadata(raw = {}, fallbackResourceUrl = '') {
  const src = raw && typeof raw === 'object' ? raw : {};
  const servers = Array.isArray(src.authorization_servers)
    ? src.authorization_servers.map(s => String(s || '').trim()).filter(Boolean)
    : [];
  const scopes = Array.isArray(src.scopes_supported)
    ? src.scopes_supported.map(s => String(s || '').trim()).filter(Boolean)
    : [];
  return {
    resource: String(src.resource || fallbackResourceUrl || '').trim(),
    resourceName: String(src.resource_name || '').trim(),
    authorizationServers: servers,
    scopesSupported: scopes,
    bearerMethodsSupported: Array.isArray(src.bearer_methods_supported)
      ? src.bearer_methods_supported.map(String)
      : ['header'],
  };
}

/**
 * RFC 8414 Section 3 + OIDC Discovery path construction.
 */
export function buildAuthServerWellKnownUrls(issuerUrl = '') {
  const parsed = new URL(String(issuerUrl || '').trim());
  const origin = parsed.origin;
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const urls = [];
  if (cleanPath && cleanPath !== '/') {
    urls.push(`${origin}/.well-known/oauth-authorization-server${cleanPath}`);
    urls.push(`${origin}/.well-known/openid-configuration${cleanPath}`);
    urls.push(`${origin}${cleanPath}/.well-known/openid-configuration`);
  } else {
    urls.push(`${origin}/.well-known/oauth-authorization-server`);
    urls.push(`${origin}/.well-known/openid-configuration`);
  }
  return Array.from(new Set(urls));
}

export function normalizeAuthorizationServerMetadata(raw = {}, fallbackIssuer = '') {
  const src = raw && typeof raw === 'object' ? raw : {};
  const pkceMethods = Array.isArray(src.code_challenge_methods_supported)
    ? src.code_challenge_methods_supported.map(s => String(s || '').trim())
    : [];
  const authMethods = Array.isArray(src.token_endpoint_auth_methods_supported)
    ? src.token_endpoint_auth_methods_supported.map(s => String(s || '').trim())
    : ['none', 'client_secret_post', 'client_secret_basic'];
  const scopes = Array.isArray(src.scopes_supported)
    ? src.scopes_supported.map(s => String(s || '').trim()).filter(Boolean)
    : [];

  return {
    issuer: String(src.issuer || fallbackIssuer || '').trim(),
    authorizationEndpoint: String(src.authorization_endpoint || '').trim(),
    tokenEndpoint: String(src.token_endpoint || '').trim(),
    registrationEndpoint: String(src.registration_endpoint || '').trim(),
    revocationEndpoint: String(src.revocation_endpoint || '').trim(),
    scopesSupported: scopes,
    grantTypesSupported: Array.isArray(src.grant_types_supported)
      ? src.grant_types_supported.map(String)
      : ['authorization_code', 'refresh_token'],
    responseTypesSupported: Array.isArray(src.response_types_supported)
      ? src.response_types_supported.map(String)
      : ['code'],
    codeChallengeMethodsSupported: pkceMethods,
    supportsPkceS256: pkceMethods.length === 0 || pkceMethods.includes('S256'),
    tokenEndpointAuthMethodsSupported: authMethods,
    clientIdMetadataDocumentSupported: Boolean(src.client_id_metadata_document_supported),
  };
}

export function buildDynamicClientRegistrationRequest({
  redirectUri = '',
  clientName = 'AI Workspace MCP Client',
  clientUri = '',
  softwareId = 'ai-kb-mcp-client',
  scopes = [],
  tokenEndpointAuthMethod = 'none',
} = {}) {
  const cleanRedirect = String(redirectUri || '').trim();
  if (!cleanRedirect) throw new Error('redirectUri is required for Dynamic Client Registration.');
  const payload = {
    client_name: String(clientName || 'AI Workspace MCP Client').slice(0, 120),
    redirect_uris: [cleanRedirect],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: String(tokenEndpointAuthMethod || 'none'),
    software_id: String(softwareId || 'ai-kb-mcp-client').slice(0, 80),
  };
  if (clientUri) payload.client_uri = String(clientUri).trim();
  if (Array.isArray(scopes) && scopes.length > 0) {
    payload.scope = scopes.map(s => String(s || '').trim()).filter(Boolean).join(' ');
  }
  return payload;
}

export function validateDynamicClientRegistrationResponse(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const clientId = String(src.client_id || '').trim();
  if (!clientId) {
    return { ok: false, error: 'DCR server response missing required client_id.' };
  }
  return {
    ok: true,
    clientId,
    clientSecret: String(src.client_secret || '').trim(),
    tokenEndpointAuthMethod: String(
      src.token_endpoint_auth_method || (src.client_secret ? 'client_secret_post' : 'none')
    ).trim(),
    redirectUris: Array.isArray(src.redirect_uris) ? src.redirect_uris.map(String) : [],
    clientIdIssuedAt: Number(src.client_id_issued_at || 0) || 0,
    clientSecretExpiresAt: Number(src.client_secret_expires_at || 0) || 0,
    registrationClientUri: String(src.registration_client_uri || '').trim(),
  };
}

export function buildClientMetadataDocument({
  appUrl = 'http://localhost:3000',
  redirectUri = '',
  clientName = 'AI Workspace MCP Client',
  scopes = [],
} = {}) {
  const cleanApp = String(appUrl || 'http://localhost:3000').replace(/\/+$/, '');
  const clientIdUrl = `${cleanApp}/.well-known/oauth-client.json`;
  const resolvedRedirect = String(redirectUri || `${cleanApp}/auth/callback`).trim();
  return {
    client_id: clientIdUrl,
    client_name: String(clientName || 'AI Workspace MCP Client'),
    client_uri: cleanApp,
    redirect_uris: [resolvedRedirect, `${resolvedRedirect}/`],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    ...(Array.isArray(scopes) && scopes.length > 0 ? { scope: scopes.join(' ') } : {}),
  };
}

function base64UrlEncodeBytes(bytes) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64url');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export async function generatePkcePairAsync(byteLength = 32) {
  const len = Math.max(32, Math.min(64, Number(byteLength) || 32));
  const randomBytes = new Uint8Array(len);
  globalThis.crypto.getRandomValues(randomBytes);
  const codeVerifier = base64UrlEncodeBytes(randomBytes);
  const encoded = new TextEncoder().encode(codeVerifier);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  const codeChallenge = base64UrlEncodeBytes(new Uint8Array(digest));
  return {
    codeVerifier,
    codeChallenge,
    codeChallengeMethod: 'S256',
  };
}

export function buildOAuth21AuthorizeUrl({
  authorizationEndpoint = '',
  clientId = '',
  redirectUri = '',
  state = '',
  codeChallenge = '',
  codeChallengeMethod = 'S256',
  resource = '',
  scopes = [],
  extraParams = {},
} = {}) {
  if (!authorizationEndpoint) throw new Error('authorizationEndpoint is required.');
  if (!clientId) throw new Error('clientId is required.');
  if (!redirectUri) throw new Error('redirectUri is required.');
  if (!state) throw new Error('state is required.');
  if (!codeChallenge) throw new Error('codeChallenge (PKCE S256) is required.');

  const url = new URL(authorizationEndpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', String(clientId));
  url.searchParams.set('redirect_uri', String(redirectUri));
  url.searchParams.set('state', String(state));
  url.searchParams.set('code_challenge', String(codeChallenge));
  url.searchParams.set('code_challenge_method', String(codeChallengeMethod || 'S256'));
  if (resource) {
    url.searchParams.set('resource', String(resource));
  }
  const cleanScopes = Array.isArray(scopes)
    ? scopes.map(s => String(s || '').trim()).filter(Boolean)
    : String(scopes || '').split(/\s+/).filter(Boolean);
  if (cleanScopes.length > 0) {
    url.searchParams.set('scope', cleanScopes.join(' '));
  }
  if (extraParams && typeof extraParams === 'object') {
    for (const [k, v] of Object.entries(extraParams)) {
      if (v !== undefined && v !== null && String(v) !== '') {
        url.searchParams.set(k, String(v));
      }
    }
  }
  return url.toString();
}

export const MCP_MARKETPLACE_CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'dev_code', label: 'Dev & Code' },
  { id: 'knowledge', label: 'Knowledge' },
  { id: 'productivity', label: 'Productivity' },
  { id: 'remote_mcp', label: 'Remote OAuth 2.1' },
];

const CURATED_CATEGORY_BY_ID = {
  github: 'dev_code',
  linear: 'productivity',
  notion: 'knowledge',
  slack: 'productivity',
};

const REMOTE_MARKETPLACE_ENTRIES = [
  {
    id: 'marketplace-sentry',
    providerId: 'sentry',
    name: 'Sentry',
    category: 'dev_code',
    tagline: 'Issues, stack traces, release health, and Seer root-cause diagnostics',
    endpoint: 'https://mcp.sentry.dev/mcp',
    transport: 'streamable_http',
    authModes: ['oauth2_dcr', 'token'],
    oauth21Ready: true,
    curated: false,
    docsUrl: 'https://docs.sentry.io/product/sentry-mcp/',
    scopes: ['org:read', 'project:read', 'event:read'],
  },
  {
    id: 'marketplace-cloudflare',
    providerId: 'cloudflare',
    name: 'Cloudflare',
    category: 'dev_code',
    tagline: 'Workers, Durable Objects, R2 buckets, KV, and live developer docs',
    endpoint: 'https://docs.mcp.cloudflare.com/mcp',
    transport: 'streamable_http',
    authModes: ['oauth2_dcr', 'public'],
    oauth21Ready: true,
    curated: false,
    docsUrl: 'https://developers.cloudflare.com/agents/model-context-protocol/mcp-servers-for-cloudflare/',
    scopes: ['workers:read', 'docs:read'],
  },
  {
    id: 'marketplace-figma',
    providerId: 'figma',
    name: 'Figma Dev',
    category: 'dev_code',
    tagline: 'Inspect component specs, design tokens, Dev Mode variables, and layout frames',
    endpoint: 'https://mcp.figma.com/mcp',
    transport: 'streamable_http',
    authModes: ['oauth2_dcr', 'token'],
    oauth21Ready: true,
    curated: false,
    docsUrl: 'https://help.figma.com/hc/en-us/articles/32132100833559',
    scopes: ['file_content:read', 'dev_resources:read'],
  },
  {
    id: 'marketplace-atlassian',
    providerId: 'atlassian',
    name: 'Atlassian (Jira & Confluence)',
    category: 'productivity',
    tagline: 'Search Jira sprints, triage tickets, read Confluence specs, and link PRs',
    endpoint: 'https://mcp.atlassian.com/v1/mcp',
    transport: 'streamable_http',
    authModes: ['oauth2_dcr'],
    oauth21Ready: true,
    curated: false,
    docsUrl: 'https://support.atlassian.com/atlassian-rovo/docs/getting-started-with-atlassian-remote-mcp-server/',
    scopes: ['read:jira-work', 'read:confluence-content.all'],
  },
  {
    id: 'marketplace-neon',
    providerId: 'neon',
    name: 'Neon Postgres',
    category: 'dev_code',
    tagline: 'Branching Postgres databases, schema migrations, and read-only SQL inspection',
    endpoint: 'https://mcp.neon.tech/mcp',
    transport: 'streamable_http',
    authModes: ['oauth2_dcr', 'token'],
    oauth21Ready: true,
    curated: false,
    docsUrl: 'https://neon.tech/docs/ai/neon-mcp-server',
    scopes: ['projects:read', 'branches:read'],
  },
  {
    id: 'marketplace-stripe',
    providerId: 'stripe',
    name: 'Stripe',
    category: 'productivity',
    tagline: 'Customers, invoices, subscriptions, and Stripe documentation search',
    endpoint: 'https://mcp.stripe.com',
    transport: 'streamable_http',
    authModes: ['oauth2_dcr', 'token'],
    oauth21Ready: true,
    curated: false,
    docsUrl: 'https://docs.stripe.com/mcp',
    scopes: ['read_only'],
  },
  {
    id: 'marketplace-context7',
    providerId: 'context7',
    name: 'Context7 Docs',
    category: 'knowledge',
    tagline: 'Up-to-date framework API references and version-pinned code examples',
    endpoint: 'https://mcp.context7.com/mcp',
    transport: 'streamable_http',
    authModes: ['public', 'token'],
    oauth21Ready: false,
    curated: false,
    docsUrl: 'https://context7.com/',
    scopes: [],
  },
  {
    id: 'marketplace-huggingface',
    providerId: 'huggingface',
    name: 'Hugging Face Hub',
    category: 'knowledge',
    tagline: 'Search open datasets, papers, Spaces, and model cards across HF Hub',
    endpoint: 'https://huggingface.co/mcp',
    transport: 'streamable_http',
    authModes: ['oauth2_dcr', 'public', 'token'],
    oauth21Ready: true,
    curated: false,
    docsUrl: 'https://huggingface.co/docs/hub/en/mcp',
    scopes: ['read-repos'],
  },
  {
    id: 'marketplace-gitlab',
    providerId: 'gitlab',
    name: 'GitLab',
    category: 'dev_code',
    tagline: 'Merge requests, CI pipelines, diffs, and project issue boards',
    endpoint: 'https://gitlab.com/api/v4/mcp',
    transport: 'streamable_http',
    authModes: ['oauth2_dcr', 'token'],
    oauth21Ready: true,
    curated: false,
    docsUrl: 'https://docs.gitlab.com/user/gitlab_duo/model_context_protocol/mcp_server/',
    scopes: ['read_api'],
  },
  {
    id: 'marketplace-asana',
    providerId: 'asana',
    name: 'Asana',
    category: 'productivity',
    tagline: 'Projects, tasks, milestones, and cross-team status summaries',
    endpoint: 'https://mcp.asana.com/mcp',
    transport: 'streamable_http',
    authModes: ['oauth2_dcr', 'token'],
    oauth21Ready: true,
    curated: false,
    docsUrl: 'https://developers.asana.com/docs/mcp-server',
    scopes: ['default'],
  },
];

export const MCP_MARKETPLACE_CATALOG = [
  ...CURATED_MCP_DIRECTORY.map(spec => ({
    id: spec.connectorId,
    providerId: spec.providerId,
    name: spec.name,
    category: CURATED_CATEGORY_BY_ID[spec.providerId] || 'productivity',
    tagline: spec.tagline,
    endpoint: spec.remoteMcpUrl || '',
    transport: 'curated_hybrid',
    authModes: ['oauth2', 'token'],
    oauth21Ready: Boolean(spec.remoteMcpUrl),
    curated: true,
    docsUrl: spec.developerPortalUrl || '',
    scopes: [...(spec.scopes || [])],
    toolCount: Array.isArray(spec.tools) ? spec.tools.length : 0,
  })),
  ...REMOTE_MARKETPLACE_ENTRIES,
];

export function filterMcpMarketplace(
  items = MCP_MARKETPLACE_CATALOG,
  { query = '', category = 'all' } = {}
) {
  const cleanCat = String(category || 'all').trim().toLowerCase();
  const q = String(query || '').trim().toLowerCase();
  return (Array.isArray(items) ? items : []).filter(item => {
    if (!item) return false;
    if (cleanCat && cleanCat !== 'all') {
      if (cleanCat === 'remote_mcp') {
        if (!item.endpoint && !item.oauth21Ready) return false;
      } else if (String(item.category || '').toLowerCase() !== cleanCat) {
        return false;
      }
    }
    if (!q) return true;
    const hay = [
      item.name,
      item.providerId,
      item.tagline,
      item.category,
      item.endpoint,
      ...(Array.isArray(item.authModes) ? item.authModes : []),
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });
}
