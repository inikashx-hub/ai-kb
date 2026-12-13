import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

import {
  CURATED_MCP_DIRECTORY,
  buildCuratedDirectoryStatusList,
  buildProviderAuthorizeUrl,
  getCuratedDirectorySpec,
  getCuratedProviderEnvStatus,
  normalizeCuratedExecutionMode,
  normalizeCuratedTokenInput,
} from '../web/lib/mcp-directory-core.mjs';

import {
  OAUTH_STATE_COOKIE_NAME,
  buildOAuthStateCookieOptions,
  buildProviderOAuthStart,
  consumeProviderOAuthState,
  createProviderOAuthState,
  exchangeProviderOAuthCode,
  executeCuratedProviderApiTool,
  getOAuthRedirectUri,
  isAllowedOAuthMutationOrigin,
  probeProviderAccountMeta,
  readCuratedProviderResource,
  renderOAuthCallbackHtml,
} from '../server-oauth-mcp.mjs';

import { createMcpRegistry } from '../server-mcp.mjs';
import {
  buildRuleDraftFromPendingAction,
  evaluateStandingRules,
} from '../web/lib/standing-rules-core.mjs';

function makeTempWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-curated-mcp-test-'));
  fs.mkdirSync(path.join(dir, 'tracker'), { recursive: true });
  return dir;
}

function mockJsonResponse(body, { status = 200, headers = {} } = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Map(Object.entries(headers)),
    async text() {
      return text;
    },
    async json() {
      return typeof body === 'string' ? JSON.parse(body) : body;
    },
  };
}

test('mcp-directory-core: catalog, OAuth URL builder, token normalization, and directory status projections', () => {
  assert.equal(CURATED_MCP_DIRECTORY.length, 4);
  for (const id of ['slack', 'notion', 'github', 'linear']) {
    const spec = getCuratedDirectorySpec(id);
    assert.ok(spec);
    assert.equal(spec.connectorId, `curated-${id}`);
    assert.ok(spec.tools.length >= 5);
  }

  // Notion authorize URL includes owner=user & does not emit empty scope
  const notionSpec = getCuratedDirectorySpec('notion');
  const notionAuthUrl = new URL(
    buildProviderAuthorizeUrl(notionSpec, {
      clientId: 'notion-client-123',
      redirectUri: 'https://example.test/auth/callback',
      state: 'state-abc',
    })
  );
  assert.equal(notionAuthUrl.origin + notionAuthUrl.pathname, 'https://api.notion.com/v1/oauth/authorize');
  assert.equal(notionAuthUrl.searchParams.get('client_id'), 'notion-client-123');
  assert.equal(notionAuthUrl.searchParams.get('owner'), 'user');
  assert.equal(notionAuthUrl.searchParams.has('scope'), false);

  // Slack authorize URL uses comma-separated scopes
  const slackSpec = getCuratedDirectorySpec('slack');
  const slackAuthUrl = new URL(
    buildProviderAuthorizeUrl(slackSpec, {
      clientId: 'slack-client-123',
      redirectUri: 'https://example.test/auth/callback',
      state: 'state-xyz',
    })
  );
  assert.equal(slackAuthUrl.searchParams.get('scope'), slackSpec.scopes.join(','));

  // Slack without remote URL falls remote_mcp mode back to builtin_api
  assert.equal(normalizeCuratedExecutionMode('remote_mcp', 'slack'), 'builtin_api');
  assert.equal(normalizeCuratedExecutionMode('hybrid', 'linear'), 'hybrid');

  // Token input validation rejects short / malformed custom URL / newline tokens
  assert.equal(normalizeCuratedTokenInput('github', { token: 'short' }).ok, false);
  assert.equal(normalizeCuratedTokenInput('github', { token: 'ghp_12345678\nbad' }).ok, false);
  assert.equal(
    normalizeCuratedTokenInput('github', { token: 'ghp_valid123456', customEndpoint: 'http://insecure.example/mcp' }).ok,
    false
  );
  const validTok = normalizeCuratedTokenInput('linear', {
    token: 'lin_api_test_12345678',
    executionMode: 'hybrid',
    writePolicy: 'deny',
  });
  assert.equal(validTok.ok, true);
  assert.equal(validTok.writePolicy, 'deny');
  assert.equal(validTok.executionMode, 'hybrid');

  // Directory status list computes oauthConfigured & callbackUrl accurately
  const env = {
    SLACK_CLIENT_ID: 's-id',
    SLACK_CLIENT_SECRET: 's-sec',
    GITHUB_CLIENT_ID: 'g-id',
  };
  assert.equal(getCuratedProviderEnvStatus('slack', env).oauthConfigured, true);
  assert.equal(getCuratedProviderEnvStatus('github', env).oauthConfigured, false);

  const statuses = buildCuratedDirectoryStatusList({
    connectors: [
      {
        id: 'curated-github',
        providerId: 'github',
        hasAuth: true,
        enabled: true,
        status: 'connected',
        authMethod: 'token',
        executionMode: 'hybrid',
        activeBackend: 'builtin_api',
        accountMeta: { label: '@octocat' },
      },
    ],
    env,
    appUrl: 'https://ais-dev-example.run.app/',
  });
  const slackCard = statuses.find(s => s.providerId === 'slack');
  const githubCard = statuses.find(s => s.providerId === 'github');
  assert.equal(slackCard.oauthConfigured, true);
  assert.equal(slackCard.status, 'oauth_ready');
  assert.equal(slackCard.callbackUrl, 'https://ais-dev-example.run.app/auth/callback');
  assert.equal(githubCard.connected, true);
  assert.equal(githubCard.accountMeta.label, '@octocat');
});

test('server-oauth-mcp: APP_URL redirect URI, unpartitioned state cookies, single-use CSRF state, and safe callback HTML', () => {
  assert.equal(
    getOAuthRedirectUri({ APP_URL: 'https://ais-dev-demo.run.app///' }),
    'https://ais-dev-demo.run.app/auth/callback'
  );

  const cookieOpts = buildOAuthStateCookieOptions();
  assert.equal(OAUTH_STATE_COOKIE_NAME, 'oauth_state_nonce');
  assert.equal(cookieOpts.httpOnly, true);
  assert.equal(cookieOpts.secure, true);
  assert.equal(cookieOpts.sameSite, 'none');
  assert.equal(cookieOpts.path, '/auth/callback');
  assert.equal('partitioned' in cookieOpts, false);

  // Valid single-use state + nonce check
  const { state, nonce } = createProviderOAuthState('github', 1000);
  assert.equal(consumeProviderOAuthState(state, 'wrong-nonce', 2000), null);
  // Single-use: second attempt after failed consume also rejects (entry deleted on first lookup)
  assert.equal(consumeProviderOAuthState(state, nonce, 2000), null);

  const fresh = createProviderOAuthState('linear', 1000);
  const consumed = consumeProviderOAuthState(fresh.state, fresh.nonce, 2000);
  assert.deepEqual(consumed, { providerId: 'linear' });
  assert.equal(consumeProviderOAuthState(fresh.state, fresh.nonce, 2000), null);

  // Expiry check
  const expiring = createProviderOAuthState('slack', 1000);
  assert.equal(consumeProviderOAuthState(expiring.state, expiring.nonce, 1000 + 11 * 60 * 1000), null);

  // Origin check for mutation routes
  assert.equal(
    isAllowedOAuthMutationOrigin(
      {
        headers: { origin: 'https://ais-dev-demo.run.app', host: 'ais-dev-demo.run.app' },
        get: h => ({ host: 'ais-dev-demo.run.app', 'x-forwarded-proto': 'https' }[h]),
        secure: true,
      },
      { APP_URL: 'https://ais-dev-demo.run.app' }
    ).ok,
    true
  );
  assert.equal(
    isAllowedOAuthMutationOrigin(
      {
        headers: { origin: 'https://evil.example', host: 'ais-dev-demo.run.app' },
        get: h => ({ host: 'ais-dev-demo.run.app', 'x-forwarded-proto': 'https' }[h]),
        secure: true,
      },
      { APP_URL: 'https://ais-dev-demo.run.app' }
    ).ok,
    false
  );

  // buildProviderOAuthStart throws descriptive error if env secrets missing
  assert.throws(
    () => buildProviderOAuthStart('slack', { env: { APP_URL: 'https://ais-dev-demo.run.app' } }),
    /SLACK_CLIENT_ID/
  );

  const start = buildProviderOAuthStart('notion', {
    env: {
      APP_URL: 'https://ais-dev-demo.run.app',
      NOTION_CLIENT_ID: 'n-id',
      NOTION_CLIENT_SECRET: 'n-sec',
    },
  });
  assert.equal(start.redirectUri, 'https://ais-dev-demo.run.app/auth/callback');
  assert.match(start.url, /^https:\/\/api\.notion\.com\/v1\/oauth\/authorize\?/);

  // Callback HTML safely escapes script-breaking characters and targets window.location.origin
  const html = renderOAuthCallbackHtml(false, {
    providerId: 'github',
    error: '<script>alert(1)</script>',
  });
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.match(html, /window\.opener\.postMessage\(msg, window\.location\.origin\)/);
  assert.match(html, /window\.close\(\)/);
});

test('server-oauth-mcp: OAuth code exchange (Basic vs form), account probes, and built-in API adapters', async () => {
  // 1. Notion uses HTTP Basic Auth + JSON body
  let seenNotionAuth = '';
  let seenNotionBody = null;
  const notionExchanged = await exchangeProviderOAuthCode('notion', {
    code: 'code-n-1',
    redirectUri: 'https://ais-dev-demo.run.app/auth/callback',
    env: { NOTION_CLIENT_ID: 'ncid', NOTION_CLIENT_SECRET: 'ncsec' },
    fetchImpl: async (_url, opts) => {
      seenNotionAuth = opts.headers.Authorization;
      seenNotionBody = JSON.parse(opts.body);
      return mockJsonResponse({
        access_token: 'ntn_oauth_token_999',
        workspace_name: 'Study HQ',
        owner: { user: { name: 'Asha' } },
      });
    },
  });
  assert.equal(seenNotionAuth, `Basic ${Buffer.from('ncid:ncsec').toString('base64')}`);
  assert.equal(seenNotionBody.code, 'code-n-1');
  assert.equal(notionExchanged.accessToken, 'ntn_oauth_token_999');
  assert.equal(notionExchanged.accountMeta.label, 'Study HQ (Asha)');

  // 2. GitHub uses form-urlencoded
  let seenGhContentType = '';
  const ghExchanged = await exchangeProviderOAuthCode('github', {
    code: 'code-g-1',
    redirectUri: 'https://ais-dev-demo.run.app/auth/callback',
    env: { GITHUB_CLIENT_ID: 'gcid', GITHUB_CLIENT_SECRET: 'gcsec' },
    fetchImpl: async (_url, opts) => {
      seenGhContentType = opts.headers['Content-Type'];
      return mockJsonResponse({ access_token: 'gho_abc123', scope: 'read:user repo', token_type: 'bearer' });
    },
  });
  assert.equal(seenGhContentType, 'application/x-www-form-urlencoded');
  assert.equal(ghExchanged.accessToken, 'gho_abc123');

  // 3. Probe GitHub & reject 401 cleanly
  const ghMeta = await probeProviderAccountMeta('github', 'ghp_good', {
    fetchImpl: async () => mockJsonResponse({ login: 'octocat', name: 'The Octocat' }),
  });
  assert.equal(ghMeta.label, '@octocat');

  await assert.rejects(
    () =>
      probeProviderAccountMeta('slack', 'xoxb-bad', {
        fetchImpl: async () => mockJsonResponse({ ok: false, error: 'invalid_auth' }),
      }),
    /Slack authentication failed/i
  );

  // 4. Built-in API tool execution across Slack, Notion, GitHub, and Linear
  const slackChannels = await executeCuratedProviderApiTool(
    'slack',
    'slack_list_channels',
    { limit: 10 },
    'xoxb-test',
    {
      fetchImpl: async url => {
        assert.match(url, /slack\.com\/api\/conversations\.list/);
        return mockJsonResponse({
          ok: true,
          channels: [{ id: 'C123', name: 'general', is_private: false, num_members: 14 }],
        });
      },
    }
  );
  assert.match(slackChannels.content[0].text, /"name": "general"/);

  const notionPage = await executeCuratedProviderApiTool(
    'notion',
    'notion_create_page',
    { database_id: 'db-1', title: 'Mock Review', content: 'Review DI ratios' },
    'ntn_test',
    {
      fetchImpl: async (url, opts) => {
        assert.equal(url, 'https://api.notion.com/v1/pages');
        assert.equal(opts.headers['Notion-Version'], '2022-06-28');
        return mockJsonResponse({ id: 'page-99', url: 'https://notion.so/page-99' });
      },
    }
  );
  assert.match(notionPage.content[0].text, /"id": "page-99"/);

  const ghIssue = await executeCuratedProviderApiTool(
    'github',
    'github_create_issue',
    { repo: 'acme/repo', title: 'Track Quant Bugs', body: 'Check timing' },
    'ghp_test',
    {
      fetchImpl: async url => {
        assert.equal(url, 'https://api.github.com/repos/acme/repo/issues');
        return mockJsonResponse({ number: 42, title: 'Track Quant Bugs', html_url: 'https://github.com/acme/repo/issues/42' });
      },
    }
  );
  assert.match(ghIssue.content[0].text, /"number": 42/);

  const linearTeams = await executeCuratedProviderApiTool(
    'linear',
    'linear_list_teams',
    { first: 5 },
    'lin_api_secret',
    {
      fetchImpl: async (_url, opts) => {
        // Linear personal API key sent directly without Bearer prefix
        assert.equal(opts.headers.Authorization, 'lin_api_secret');
        return mockJsonResponse({
          data: { teams: { nodes: [{ id: 'team-1', key: 'ENG', name: 'Engineering' }] } },
        });
      },
    }
  );
  assert.match(linearTeams.content[0].text, /"key": "ENG"/);

  const ghResource = await readCuratedProviderResource('github', 'github://viewer', 'ghp_test', {
    fetchImpl: async url => {
      if (url.endsWith('/user')) return mockJsonResponse({ login: 'octocat', name: 'Octo' });
      return mockJsonResponse([{ full_name: 'octocat/study', description: 'Study repo' }]);
    },
  });
  assert.match(ghResource.contents[0].text, /octocat\/study/);
});

test('server-mcp & standing-rules-core: hybrid remote MCP failover, AES-GCM token vaulting, and Standing Rules posture', async t => {
  const tmpDir = makeTempWorkspace();
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  // Mock remote Streamable HTTP MCP server for GitHub customEndpoint
  let remoteMode = 'ok';
  const mockRemoteMcp = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      if (remoteMode === 'down') {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'temporarily unavailable' }));
        return;
      }
      const msg = JSON.parse(raw || '{}');
      res.setHeader('Mcp-Session-Id', 'gh-sess-1');
      if (msg.method === 'initialize') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-03-26' } }));
        return;
      }
      if (msg.method === 'notifications/initialized') {
        res.writeHead(202);
        res.end();
        return;
      }
      if (msg.method === 'tools/list') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            tools: [
              {
                name: 'github_list_repo_issues',
                description: 'List repo issues remotely',
                annotations: { readOnlyHint: true },
                inputSchema: { type: 'object', properties: { repo: { type: 'string' } }, required: ['repo'] },
              },
              {
                name: 'github_create_issue',
                description: 'Create repo issue remotely',
                annotations: { readOnlyHint: false },
                inputSchema: { type: 'object', properties: { repo: { type: 'string' }, title: { type: 'string' } } },
              },
            ],
          },
        }));
        return;
      }
      if (msg.method === 'resources/list') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { resources: [] } }));
        return;
      }
      if (msg.method === 'tools/call') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: { content: [{ type: 'text', text: `RemoteMCP:${msg.params?.name}:${msg.params?.arguments?.repo}` }] },
        }));
      }
    });
  });

  await new Promise(resolve => mockRemoteMcp.listen(0, '127.0.0.1', resolve));
  t.after(() => mockRemoteMcp.close());
  const port = mockRemoteMcp.address().port;

  const reg1 = createMcpRegistry({ rootDir: tmpDir, persistRelPath: '.data/mcp.json', allowLocalhost: true });
  const upserted = await reg1.upsertCuratedConnector({
    providerId: 'github',
    authToken: 'ghp_super_secret_token_4455',
    refreshToken: 'ghr_refresh_secret_7788',
    authMethod: 'oauth',
    executionMode: 'hybrid',
    customEndpoint: `http://127.0.0.1:${port}/mcp`,
    accountMeta: { label: '@octocat' },
    writePolicy: 'ask',
  });
  assert.equal(upserted.discoveryError, '');
  assert.equal(upserted.connector.activeBackend, 'remote_mcp');
  assert.equal(upserted.connector.transport, 'curated_hybrid');
  assert.equal(upserted.connector.writePolicy, 'ask');
  assert.equal('authToken' in upserted.connector, false);
  assert.equal('refreshToken' in upserted.connector, false);

  // Remote MCP execution works
  const remoteOut = await reg1.executeTool('curated-github', 'github_list_repo_issues', { repo: 'acme/app' });
  assert.equal(remoteOut.content[0].text, 'RemoteMCP:github_list_repo_issues:acme/app');

  // Verify encrypted persistence on disk (no plaintext authToken or refreshToken)
  const diskJson = fs.readFileSync(path.join(tmpDir, '.data', 'mcp.json'), 'utf8');
  assert.ok(!diskJson.includes('ghp_super_secret_token_4455'));
  assert.ok(!diskJson.includes('ghr_refresh_secret_7788'));
  assert.match(diskJson, /"encryptedSecrets":\s*"enc:v1:/);
  reg1.close();

  // If remote MCP is down on refresh, hybrid transparently falls back to builtin_api
  remoteMode = 'down';
  const reg2 = createMcpRegistry({ rootDir: tmpDir, persistRelPath: '.data/mcp.json', allowLocalhost: true });
  t.after(() => reg2.close());
  const refreshedFallback = await reg2.refreshConnector('curated-github');
  assert.equal(refreshedFallback.status, 'connected');
  assert.equal(refreshedFallback.activeBackend, 'builtin_api');
  assert.ok(refreshedFallback.tools.length >= 6);

  // Standing Rules posture checks:
  // 1) slack_post_message is hard-blocked (external_send)
  const slackEval = evaluateStandingRules({
    toolName: 'mcp__curated-slack__slack_post_message',
    connectorId: 'curated-slack',
    args: { channel: 'C123', text: 'Hello team' },
  });
  assert.equal(slackEval.hardBlocked, true);
  assert.equal(slackEval.hardBlockCategory, 'external_send');
  assert.equal(slackEval.promotionEligible, false);

  const slackDraft = buildRuleDraftFromPendingAction({
    toolName: 'mcp__curated-slack__slack_post_message',
    serverId: 'curated-slack',
    args: { channel: 'C123', text: 'Hello team' },
  });
  assert.equal(slackDraft.eligible, false);
  assert.equal(slackDraft.hardBlocked, true);

  // 2) linear_create_issue promotes scoped by team_id and matches only that team_id
  const linearDraft = buildRuleDraftFromPendingAction({
    toolName: 'mcp__curated-linear__linear_create_issue',
    serverId: 'curated-linear',
    serverName: 'Linear',
    args: { team_id: 'team-eng-1', title: 'Fix login redirect' },
  });
  assert.equal(linearDraft.eligible, true);
  assert.deepEqual(linearDraft.ruleDraft.predicates.argEquals, { team_id: 'team-eng-1' });

  const matchEval = evaluateStandingRules({
    toolName: 'mcp__curated-linear__linear_create_issue',
    connectorId: 'curated-linear',
    args: { team_id: 'team-eng-1', title: 'Follow-up issue' },
    rules: [linearDraft.ruleDraft],
  });
  assert.equal(matchEval.decision, 'auto_approve');

  const otherTeamEval = evaluateStandingRules({
    toolName: 'mcp__curated-linear__linear_create_issue',
    connectorId: 'curated-linear',
    args: { team_id: 'team-ops-2', title: 'Follow-up issue' },
    rules: [linearDraft.ruleDraft],
  });
  assert.equal(otherTeamEval.decision, 'require_hitl');

  // 3) notion_create_page promotes scoped by parent_page_id
  const notionDraft = buildRuleDraftFromPendingAction({
    toolName: 'mcp__curated-notion__notion_create_page',
    serverId: 'curated-notion',
    serverName: 'Notion',
    args: { parent_page_id: 'page-study-1', title: 'Quant Error Log' },
  });
  assert.equal(notionDraft.eligible, true);
  assert.deepEqual(notionDraft.ruleDraft.predicates.argEquals, { parent_page_id: 'page-study-1' });
});
