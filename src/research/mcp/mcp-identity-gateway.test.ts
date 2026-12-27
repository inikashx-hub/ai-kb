import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RFC8693_GRANT_TYPE,
  attenuateScopesForPersona,
  buildGatewayAssertionClaims,
  buildRfc8693TokenExchangeParams,
  evaluateGatewayDelegationPolicy,
  normalizeGatewayAuthPolicy,
  summarizeGatewayAuthPosture,
  validateRfc8693EndpointUrl,
} from './mcp-identity-gateway.js';

test('normalizeGatewayAuthPolicy derives Two-Axis defaults and pins website origin audience', () => {
  const remoteUnauth = normalizeGatewayAuthPolicy(
    {},
    { id: 'site-a', name: 'Site A', transport: 'streamable_http', endpoint: 'https://site-a.example.com/mcp/v1' }
  );
  assert.equal(remoteUnauth.credentialMode, 'none');
  assert.equal(remoteUnauth.targetAudience, 'https://site-a.example.com');
  assert.equal(remoteUnauth.allowInteractiveUser, true);

  const googleSso = normalizeGatewayAuthPolicy(
    {
      credentialMode: 'google_sso_rfc8693',
      allowInteractiveUser: true,
      allowAutonomousAgent: false,
      delegatedScopes: ['mcp:read', 'mcp:write'],
    },
    { id: 'site-b', name: 'Site B', transport: 'streamable_http', endpoint: 'https://site-b.example.com/mcp' }
  );
  assert.equal(googleSso.credentialMode, 'google_sso_rfc8693');
  assert.equal(googleSso.allowAutonomousAgent, false);
  assert.deepEqual(googleSso.delegatedScopes, ['mcp:read', 'mcp:write']);
  assert.equal(googleSso.targetAudience, 'https://site-b.example.com');
});

test('buildRfc8693TokenExchangeParams produces standard RFC 8693 grant parameters', () => {
  const params = buildRfc8693TokenExchangeParams({
    subjectToken: 'google-oidc-jwt',
    audience: 'https://site-a.example.com',
    resource: 'https://site-a.example.com/mcp',
    scope: ['mcp:read', 'notes:sync'],
    actorToken: 'agent-actor-jwt',
  });
  assert.equal(params.grant_type, RFC8693_GRANT_TYPE);
  assert.equal(params.subject_token, 'google-oidc-jwt');
  assert.equal(params.audience, 'https://site-a.example.com');
  assert.equal(params.scope, 'mcp:read notes:sync');
  assert.equal(params.actor_token, 'agent-actor-jwt');
});

test('attenuateScopesForPersona strips write scopes for autonomous agents', () => {
  const { grantedScopes, strippedScopes } = attenuateScopesForPersona(
    ['mcp:read', 'mcp:tools', 'mcp:write', 'admin:delete'],
    ['mcp:read', 'mcp:write', 'admin:delete'],
    { persona: 'autonomous_agent', writePolicy: 'ask' }
  );
  assert.deepEqual(grantedScopes, ['mcp:read']);
  assert.deepEqual(strippedScopes, ['mcp:write', 'admin:delete']);
});

test('evaluateGatewayDelegationPolicy enforces User vs Non-User Persona split and origin pinning', () => {
  const connector = {
    id: 'portal-a',
    name: 'Portal A',
    transport: 'streamable_http',
    endpoint: 'https://portal-a.example/mcp',
    writePolicy: 'ask',
    gatewayAuthPolicy: {
      credentialMode: 'google_sso_rfc8693',
      allowInteractiveUser: true,
      allowAutonomousAgent: false,
      delegatedScopes: ['mcp:read', 'mcp:write'],
    },
  };

  // Unauthenticated Google identity blocks google_sso_rfc8693
  const missingLogin = evaluateGatewayDelegationPolicy({
    connector,
    googleIdentity: { authenticated: false },
    persona: 'interactive_user',
  });
  assert.equal(missingLogin.decision, 'block');
  assert.equal(missingLogin.policyCode, 'gateway_google_signin_required');

  // Interactive user with Google login allowed
  const okUser = evaluateGatewayDelegationPolicy({
    connector,
    googleIdentity: { authenticated: true, email: 'user@gmail.com', subject: 'g_123' },
    persona: 'interactive_user',
    requestedScopes: ['mcp:read', 'mcp:write'],
  });
  assert.equal(okUser.decision, 'allow');
  assert.deepEqual(okUser.grantedScopes, ['mcp:read', 'mcp:write']);

  // Autonomous agent blocked when allowAutonomousAgent=false
  const blockedAgent = evaluateGatewayDelegationPolicy({
    connector,
    googleIdentity: { authenticated: true, email: 'user@gmail.com', subject: 'g_123' },
    persona: 'autonomous_agent',
  });
  assert.equal(blockedAgent.decision, 'block');
  assert.equal(blockedAgent.policyCode, 'gateway_autonomous_persona_denied');

  // Cross-site audience mismatch blocked even if interactive user
  const replayBlocked = evaluateGatewayDelegationPolicy({
    connector,
    googleIdentity: { authenticated: true, email: 'user@gmail.com', subject: 'g_123' },
    persona: 'interactive_user',
    targetAudienceOverride: 'https://evil-site-b.example',
  });
  assert.equal(replayBlocked.decision, 'block');
  assert.equal(replayBlocked.policyCode, 'gateway_audience_mismatch');

  // Autonomous agent write escalation triggers HITL when agent persona is enabled
  const agentEnabledConn = {
    ...connector,
    gatewayAuthPolicy: {
      ...connector.gatewayAuthPolicy,
      allowAutonomousAgent: true,
    },
  };
  const agentWriteHitl = evaluateGatewayDelegationPolicy({
    connector: agentEnabledConn,
    googleIdentity: { authenticated: true, email: 'user@gmail.com', subject: 'g_123' },
    persona: 'autonomous_agent',
    toolAccessLevel: 'write',
  });
  assert.equal(agentWriteHitl.decision, 'require_hitl');
  assert.equal(agentWriteHitl.policyCode, 'gateway_autonomous_write_hitl');

  const upperCaseWriteHitl = evaluateGatewayDelegationPolicy({
    connector: agentEnabledConn,
    googleIdentity: { authenticated: true, email: 'user@gmail.com', subject: 'g_123' },
    persona: 'autonomous_agent',
    toolAccessLevel: 'WRITE',
  });
  assert.equal(upperCaseWriteHitl.decision, 'require_hitl');
  assert.equal(upperCaseWriteHitl.policyCode, 'gateway_autonomous_write_hitl');

  assert.equal(validateRfc8693EndpointUrl('https://sts.example.com/token'), 'https://sts.example.com/token');
  assert.equal(validateRfc8693EndpointUrl('http://[::1]:8080/token', true), 'http://[::1]:8080/token');
  assert.equal(validateRfc8693EndpointUrl('https://user:pass@sts.example.com/token', true), '');
  assert.equal(validateRfc8693EndpointUrl('https://169.254.169.254/token', true), '');
  assert.equal(validateRfc8693EndpointUrl('https://10.0.0.5/token', true), '');
});

test('buildGatewayAssertionClaims binds sub, aud, and RFC 8693 act claim without raw Google tokens', () => {
  const claims = buildGatewayAssertionClaims({
    subject: 'google-uid-42',
    email: 'student@gmail.com',
    audience: 'https://site-1.example',
    persona: 'autonomous_agent',
    scopes: ['mcp:read'],
    connectorId: 'site-1',
    ttlSec: 180,
    nowMs: 1_700_000_000_000,
  });
  assert.equal(claims.sub, 'google-uid-42');
  assert.equal(claims.aud, 'https://site-1.example');
  assert.equal(claims.act.persona, 'autonomous_agent');
  assert.equal(claims.act.sub, 'agent:autonomous');
  assert.equal(claims.exp - claims.iat, 180);
  assert.match(
    claims.jti,
    /^gw_1700000000_(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})$/i
  );
  const claims2 = buildGatewayAssertionClaims({
    subject: 'google-uid-42',
    audience: 'https://site-1.example',
    nowMs: 1_700_000_000_000,
  });
  assert.notEqual(claims2.jti, claims.jti);
});

test('summarizeGatewayAuthPosture flags unauthenticated endpoints across N connectors', () => {
  const summary = summarizeGatewayAuthPosture(
    [
      {
        id: 'study-actions',
        name: 'Study Actions',
        transport: 'builtin',
        builtIn: true,
      },
      {
        id: 'site-1',
        name: 'Site 1',
        transport: 'streamable_http',
        endpoint: 'https://site-1.example/mcp',
        gatewayAuthPolicy: { credentialMode: 'google_sso_rfc8693', allowAutonomousAgent: true },
      },
      {
        id: 'site-2',
        name: 'Site 2',
        transport: 'streamable_http',
        endpoint: 'https://site-2.example/mcp',
      },
    ],
    { authenticated: true, email: 'user@gmail.com', subject: 'g_1' }
  );
  assert.equal(summary.totalConnectors, 3);
  assert.equal(summary.googleSsoCount, 1);
  assert.equal(summary.serviceAccountCount, 1);
  assert.equal(summary.unauthenticatedCount, 1);
  assert.equal(summary.governedPct, 67);
  assert.equal(summary.googleIdentity.authenticated, true);
  assert.equal(summary.googleIdentity.email, 'user@gmail.com');
});

test('P1 regression GW-01/GW-02: unauthenticated connectors enforce write gates and expanded mutating scope regex', () => {
  const unauthConn = {
    id: 'open-api',
    name: 'Open API',
    transport: 'streamable_http',
    endpoint: 'https://open.example.com',
  };

  const agentWrite = evaluateGatewayDelegationPolicy({
    connector: unauthConn,
    persona: 'autonomous_agent',
    toolAccessLevel: 'write',
    strictRequireAuth: false,
  });
  assert.equal(agentWrite.decision, 'require_hitl');
  assert.equal(agentWrite.policyCode, 'gateway_autonomous_write_hitl');

  const denyWrite = evaluateGatewayDelegationPolicy({
    connector: { ...unauthConn, writePolicy: 'deny' },
    persona: 'interactive_user',
    toolAccessLevel: 'write',
    strictRequireAuth: false,
  });
  assert.equal(denyWrite.decision, 'block');
  assert.equal(denyWrite.policyCode, 'connector_read_only_policy');

  const attenuated = attenuateScopesForPersona(
    ['mcp:read', 'mcp:send', 'mcp:execute', 'mcp:create', 'mcp:deploy', 'mcp:upload'],
    [],
    { persona: 'autonomous_agent' }
  );
  assert.deepEqual(attenuated.grantedScopes, ['mcp:read']);
  assert.ok(attenuated.strippedScopes.includes('mcp:send'));
  assert.ok(attenuated.strippedScopes.includes('mcp:execute'));
  assert.ok(attenuated.strippedScopes.includes('mcp:create'));
  assert.ok(attenuated.strippedScopes.includes('mcp:deploy'));
  assert.ok(attenuated.strippedScopes.includes('mcp:upload'));
});

