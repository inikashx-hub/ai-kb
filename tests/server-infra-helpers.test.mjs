import test from 'node:test';
import assert from 'node:assert/strict';
import {
  convertQuestionPlaceholdersToDollar,
  extractMutatedTableNames,
} from '../server-postgres.mjs';
import {
  MAX_JOB_TOOLS,
  MAX_JOB_TRACE_STEPS,
  isValidBackgroundJobId,
  normalizeBackgroundJobId,
} from '../server-jobs.mjs';
import { buildBrokerSanitizedEnv } from '../server-credential-broker.mjs';
import { isPrivateOrBlockedIpAddress } from '../server-egress-proxy.mjs';
import {
  isAllowedOAuthMutationOrigin,
  mintSignedGatewayAssertionToken,
  renderOAuthCallbackHtml,
  verifySignedGatewayAssertionToken,
} from '../server-oauth-mcp.mjs';

test('server-postgres converts placeholders outside quotes and extracts mutated tables', () => {
  const sql = "SELECT * FROM items WHERE name = '?' AND id = ? AND status = ?";
  assert.equal(
    convertQuestionPlaceholdersToDollar(sql),
    "SELECT * FROM items WHERE name = '?' AND id = $1 AND status = $2"
  );
  assert.deepEqual(
    extractMutatedTableNames('INSERT INTO jobs VALUES (?); UPDATE runs SET state = ?; DELETE FROM temp_rows').sort(),
    ['jobs', 'runs', 'temp_rows']
  );
});

test('server-jobs validates and normalizes background job IDs', () => {
  assert.ok(MAX_JOB_TOOLS > 0);
  assert.ok(MAX_JOB_TRACE_STEPS > 0);
  assert.equal(isValidBackgroundJobId('job_12345-abc'), true);
  assert.equal(isValidBackgroundJobId('../bad'), false);
  assert.equal(normalizeBackgroundJobId('  job_12345-abc  '), 'job_12345-abc');
  assert.equal(normalizeBackgroundJobId('invalid space'), '');
});

test('server-credential-broker strips host secrets while preserving broker-allowlisted keys', () => {
  const sanitized = buildBrokerSanitizedEnv({
    PATH: '/usr/bin',
    HOME: '/tmp',
    NODE_USE_ENV_PROXY: '1',
    HTTP_PROXY: 'http://proxy.internal:8080',
    HTTPS_PROXY: 'http://proxy.internal:8443',
    NO_PROXY: 'localhost,127.0.0.1',
    http_proxy: 'http://proxy.internal:8080',
    https_proxy: 'http://proxy.internal:8443',
    no_proxy: 'localhost,127.0.0.1',
    GEMINI_API_KEY: 'kept-for-broker',
    GEMINI_API_KEY_1: 'kept-slot-1',
    DATABASE_URL: 'postgres://secret',
    SESSION_SECRET: 'super-secret-session',
    CUSTOM_FLAG: '1',
  }, ['CUSTOM_FLAG']);
  assert.equal(sanitized.PATH, '/usr/bin');
  assert.equal(sanitized.NODE_USE_ENV_PROXY, '1');
  assert.equal(sanitized.HTTP_PROXY, 'http://proxy.internal:8080');
  assert.equal(sanitized.HTTPS_PROXY, 'http://proxy.internal:8443');
  assert.equal(sanitized.NO_PROXY, 'localhost,127.0.0.1');
  assert.equal(sanitized.http_proxy, 'http://proxy.internal:8080');
  assert.equal(sanitized.https_proxy, 'http://proxy.internal:8443');
  assert.equal(sanitized.no_proxy, 'localhost,127.0.0.1');
  assert.equal(sanitized.GEMINI_API_KEY, 'kept-for-broker');
  assert.equal(sanitized.GEMINI_API_KEY_1, 'kept-slot-1');
  assert.equal(sanitized.CUSTOM_FLAG, '1');
  assert.equal(sanitized.DATABASE_URL, undefined);
  assert.equal(sanitized.SESSION_SECRET, undefined);
});

test('server-egress-proxy blocks loopback, private ranges, and link-local IPs', () => {
  assert.ok(isPrivateOrBlockedIpAddress('127.0.0.1'));
  assert.ok(isPrivateOrBlockedIpAddress('10.0.0.5'));
  assert.ok(isPrivateOrBlockedIpAddress('169.254.169.254'));
  assert.ok(isPrivateOrBlockedIpAddress('192.168.1.1'));
  assert.ok(isPrivateOrBlockedIpAddress('::1'));
  assert.equal(isPrivateOrBlockedIpAddress('127.0.0.1', { allowLoopbackForTest: true }), '');
  assert.equal(isPrivateOrBlockedIpAddress('93.184.216.34'), '');
});

test('server-oauth-mcp mints/verifies gateway assertions, checks origins, and escapes callback HTML', () => {
  const secret = 'test-signing-secret-123456';
  const nowMs = Date.now();
  const token = mintSignedGatewayAssertionToken({
    claims: { sub: 'u1', aud: 'mcp-gw', exp: Math.floor(nowMs / 1000) + 60 },
    secret,
  });
  const ok = verifySignedGatewayAssertionToken(token, { secret, expectedAudience: 'mcp-gw', nowMs });
  assert.equal(ok.valid, true);
  assert.equal(ok.claims.sub, 'u1');

  const wrongSecret = verifySignedGatewayAssertionToken(token, { secret: 'wrong-secret', expectedAudience: 'mcp-gw', nowMs });
  assert.equal(wrongSecret.valid, false);

  const html = renderOAuthCallbackHtml(false, { providerName: '<b>Bad</b>', error: '<script>x</script>' });
  assert.doesNotMatch(html, /<script>x<\/script>/);
  assert.match(html, /&lt;script&gt;x&lt;\/script&gt;/);

  const makeReq = (origin) => ({
    headers: { origin },
    secure: false,
    get: (k) => (k.toLowerCase() === 'host' ? 'localhost:3000' : k.toLowerCase() === 'origin' ? origin : ''),
  });
  assert.equal(isAllowedOAuthMutationOrigin(makeReq('http://localhost:3000'), {}).ok, true);
  assert.equal(isAllowedOAuthMutationOrigin(makeReq('https://evil.example'), {}).ok, false);
});
