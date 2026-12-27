import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  MCP_MARKETPLACE_CATALOG,
  buildAuthServerWellKnownUrls,
  buildClientMetadataDocument,
  buildDynamicClientRegistrationRequest,
  buildOAuth21AuthorizeUrl,
  buildProtectedResourceWellKnownUrls,
  filterMcpMarketplace,
  generatePkcePairAsync,
  parseWwwAuthenticateResourceMetadata,
  validateDynamicClientRegistrationResponse,
  validateRemoteOAuthUrl,
} from '../web/lib/mcp-oauth-dcr-core.mjs';
import {
  discoverRemoteMcpOAuth,
  refreshOAuthAccessToken,
  registerOrLoadDcrClient,
} from '../server-oauth-mcp.mjs';

test('validateRemoteOAuthUrl enforces HTTPS and blocks SSRF loopback/private targets', () => {
  assert.equal(validateRemoteOAuthUrl('https://mcp.sentry.dev/mcp').ok, true);
  assert.equal(validateRemoteOAuthUrl('http://mcp.sentry.dev/mcp').ok, false);
  assert.equal(validateRemoteOAuthUrl('https://127.0.0.1/mcp').ok, false);
  assert.equal(validateRemoteOAuthUrl('https://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(validateRemoteOAuthUrl('https://10.0.0.5/internal').ok, false);
  assert.equal(validateRemoteOAuthUrl('https://100.64.0.1/internal').ok, false);
  assert.equal(validateRemoteOAuthUrl('https://169.254.1.1/internal').ok, false);
  assert.equal(validateRemoteOAuthUrl('https://[::ffff:7f00:1]/mcp').ok, false);
  assert.equal(validateRemoteOAuthUrl('https://[::ffff:a9fe:a9fe]/mcp').ok, false);
  assert.equal(validateRemoteOAuthUrl('https://[fe90::1]/mcp').ok, false);
  assert.equal(validateRemoteOAuthUrl('https://metadata.google.internal/').ok, false);
  assert.equal(validateRemoteOAuthUrl('https://localhost./mcp').ok, false);
  assert.equal(validateRemoteOAuthUrl('https://user:pass@mcp.example.com/mcp').ok, false);
  assert.equal(validateRemoteOAuthUrl('http://localhost:3100/mcp', { allowLocalhost: true }).ok, true);
});

test('RFC 9728 WWW-Authenticate parser and well-known URL builders work for root and subpaths', () => {
  const challenge = parseWwwAuthenticateResourceMetadata(
    'Bearer error="invalid_token", resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/v1/mcp", scope="repo:read issues:write"'
  );
  assert.equal(challenge.scheme, 'Bearer');
  assert.equal(challenge.resourceMetadataUrl, 'https://mcp.example.com/.well-known/oauth-protected-resource/v1/mcp');
  assert.equal(challenge.scope, 'repo:read issues:write');

  const prUrls = buildProtectedResourceWellKnownUrls('https://mcp.example.com/v1/mcp');
  assert.deepEqual(prUrls, [
    'https://mcp.example.com/.well-known/oauth-protected-resource/v1/mcp',
    'https://mcp.example.com/.well-known/oauth-protected-resource',
  ]);

  const asUrls = buildAuthServerWellKnownUrls('https://auth.example.com/tenant/a');
  assert.deepEqual(asUrls, [
    'https://auth.example.com/.well-known/oauth-authorization-server/tenant/a',
    'https://auth.example.com/.well-known/openid-configuration/tenant/a',
    'https://auth.example.com/tenant/a/.well-known/openid-configuration',
  ]);
});

test('PKCE S256 generation, OAuth 2.1 authorize URL, and RFC 7591 DCR helpers', async () => {
  const pkce = await generatePkcePairAsync();
  assert.equal(pkce.codeChallengeMethod, 'S256');
  assert.ok(pkce.codeVerifier.length >= 43);
  const expectedChallenge = crypto.createHash('sha256').update(pkce.codeVerifier).digest('base64url');
  assert.equal(pkce.codeChallenge, expectedChallenge);

  const authUrl = buildOAuth21AuthorizeUrl({
    authorizationEndpoint: 'https://auth.example.com/authorize',
    clientId: 'dcr_client_123',
    redirectUri: 'https://app.example.com/auth/callback',
    state: 'state_abc',
    codeChallenge: pkce.codeChallenge,
    resource: 'https://mcp.example.com/mcp',
    scopes: ['read', 'write'],
  });
  const parsed = new URL(authUrl);
  assert.equal(parsed.searchParams.get('response_type'), 'code');
  assert.equal(parsed.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(parsed.searchParams.get('code_challenge'), pkce.codeChallenge);
  assert.equal(parsed.searchParams.get('resource'), 'https://mcp.example.com/mcp');
  assert.equal(parsed.searchParams.get('scope'), 'read write');

  const dcrReq = buildDynamicClientRegistrationRequest({
    redirectUri: 'https://app.example.com/auth/callback',
    scopes: ['read'],
  });
  assert.equal(dcrReq.token_endpoint_auth_method, 'none');
  assert.deepEqual(dcrReq.redirect_uris, ['https://app.example.com/auth/callback']);

  const validated = validateDynamicClientRegistrationResponse({
    client_id: 'dyn_987',
    client_secret: '',
    token_endpoint_auth_method: 'none',
    redirect_uris: ['https://app.example.com/auth/callback'],
  });
  assert.equal(validated.ok, true);
  assert.equal(validated.clientId, 'dyn_987');

  const doc = buildClientMetadataDocument({ appUrl: 'https://app.example.com' });
  assert.equal(doc.client_id, 'https://app.example.com/.well-known/oauth-client.json');
  assert.equal(doc.token_endpoint_auth_method, 'none');
});

test('MCP Marketplace catalog exposes curated + remote OAuth 2.1 servers and filters accurately', () => {
  assert.ok(MCP_MARKETPLACE_CATALOG.length >= 12);
  const sentryOnly = filterMcpMarketplace(MCP_MARKETPLACE_CATALOG, { query: 'sentry', category: 'dev_code' });
  assert.equal(sentryOnly.length, 1);
  assert.equal(sentryOnly[0].providerId, 'sentry');
  assert.equal(sentryOnly[0].oauth21Ready, true);

  const remoteOAuth = filterMcpMarketplace(MCP_MARKETPLACE_CATALOG, { category: 'remote_mcp' });
  assert.ok(remoteOAuth.some(x => x.providerId === 'cloudflare'));
  assert.ok(remoteOAuth.some(x => x.providerId === 'atlassian'));
});

test('discoverRemoteMcpOAuth, registerOrLoadDcrClient, and refreshOAuthAccessToken work with mock fetch', async () => {
  const fetchCalls = [];
  const mockFetch = async (url, init = {}) => {
    fetchCalls.push({ url: String(url), method: init.method || 'GET', body: init.body });
    if (String(url) === 'https://mcp.remote.test/mcp' && init.method === 'POST') {
      return new Response('Unauthorized', {
        status: 401,
        headers: {
          'www-authenticate': 'Bearer resource_metadata="https://mcp.remote.test/.well-known/oauth-protected-resource", scope="mcp:tools mcp:read"',
        },
      });
    }
    if (String(url) === 'https://mcp.remote.test/.well-known/oauth-protected-resource') {
      return new Response(
        JSON.stringify({
          resource: 'https://mcp.remote.test/mcp',
          authorization_servers: ['https://auth.remote.test'],
          scopes_supported: ['mcp:tools', 'mcp:read'],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (String(url) === 'https://auth.remote.test/.well-known/oauth-authorization-server') {
      return new Response(
        JSON.stringify({
          issuer: 'https://auth.remote.test',
          authorization_endpoint: 'https://auth.remote.test/oauth/authorize',
          token_endpoint: 'https://auth.remote.test/oauth/token',
          registration_endpoint: 'https://auth.remote.test/oauth/register',
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (String(url) === 'https://auth.remote.test/oauth/register' && init.method === 'POST') {
      return new Response(
        JSON.stringify({
          client_id: 'dcr_auto_client_42',
          token_endpoint_auth_method: 'none',
          redirect_uris: ['http://localhost:3000/auth/callback'],
        }),
        { status: 201, headers: { 'content-type': 'application/json' } }
      );
    }
    if (String(url) === 'https://auth.remote.test/oauth/token' && init.method === 'POST') {
      return new Response(
        JSON.stringify({
          access_token: 'fresh_access_tok_99',
          refresh_token: 'fresh_refresh_tok_99',
          token_type: 'Bearer',
          expires_in: 3600,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response('{}', { status: 404 });
  };

  const discovery = await discoverRemoteMcpOAuth('https://mcp.remote.test/mcp', {
    fetchImpl: mockFetch,
  });
  assert.equal(discovery.supportsOAuth, true);
  assert.equal(discovery.supportsDcr, true);
  assert.equal(discovery.authorizationServer.issuer, 'https://auth.remote.test');
  assert.deepEqual(discovery.scopes, ['mcp:tools', 'mcp:read']);

  const reg = await registerOrLoadDcrClient({
    workspaceId: 'ws_test',
    authorizationServer: discovery.authorizationServer,
    resourceUrl: discovery.resourceUrl,
    scopes: discovery.scopes,
    fetchImpl: mockFetch,
  });
  assert.equal(reg.registrationMode, 'rfc7591_dcr');
  assert.equal(reg.clientId, 'dcr_auto_client_42');

  const refreshed = await refreshOAuthAccessToken({
    tokenUrl: discovery.authorizationServer.tokenEndpoint,
    refreshToken: 'old_refresh_tok',
    clientId: reg.clientId,
    tokenAuthMethod: 'none',
    resource: 'https://mcp.remote.test/mcp',
    fetchImpl: mockFetch,
  });
  assert.equal(refreshed.accessToken, 'fresh_access_tok_99');
  assert.equal(refreshed.refreshToken, 'fresh_refresh_tok_99');
  assert.ok(refreshed.expiresAtMs > Date.now());
  assert.ok(fetchCalls.some(c => c.url.endsWith('/oauth/register')));
});
