import { isPrivateOrLocalHostname, randomHexToken } from '../security/primitives.js';

export const GATEWAY_PERSONAS = ['interactive_user', 'autonomous_agent'] as const;
export type GatewayPersona = (typeof GATEWAY_PERSONAS)[number];

export const GATEWAY_CREDENTIAL_MODES = [
  'google_sso_rfc8693',
  'oauth21_pkce',
  'byot',
  'gyot',
  'service_account',
  'none',
] as const;
export type GatewayCredentialMode = (typeof GATEWAY_CREDENTIAL_MODES)[number];

export const GATEWAY_TOKEN_EXCHANGE_MODES = ['auto', 'gateway_assertion', 'live_rfc8693'] as const;
export type GatewayTokenExchangeMode = (typeof GATEWAY_TOKEN_EXCHANGE_MODES)[number];

export const RFC8693_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:token-exchange';
export const RFC8693_TOKEN_TYPE_ID = 'urn:ietf:params:oauth:token-type:id_token';
export const RFC8693_TOKEN_TYPE_ACCESS = 'urn:ietf:params:oauth:token-type:access_token';
export const RFC8693_TOKEN_TYPE_JWT = 'urn:ietf:params:oauth:token-type:jwt';

export interface GatewayAuthPolicy {
  credentialMode: GatewayCredentialMode;
  allowInteractiveUser: boolean;
  allowAutonomousAgent: boolean;
  targetAudience: string;
  delegatedScopes: string[];
  rfc8693TokenEndpoint: string;
  tokenExchangeMode: GatewayTokenExchangeMode;
  maxTokenTtlSec: number;
}

export interface GoogleGatewayIdentity {
  authenticated: boolean;
  email?: string;
  subject?: string;
  displayName?: string;
  provider?: string;
  googleOfflineConfigured?: boolean;
  hasSubjectToken?: boolean;
}

export interface GatewayDelegationEvaluation {
  decision: 'allow' | 'require_hitl' | 'block';
  allowed: boolean;
  riskLevel: 'normal' | 'medium' | 'high' | 'critical';
  policyCode: string;
  reason: string;
  persona: GatewayPersona;
  credentialMode: GatewayCredentialMode;
  targetAudience: string;
  requestedScopes: string[];
  grantedScopes: string[];
  strippedScopes: string[];
  unauthenticatedRisk: boolean;
  policy: GatewayAuthPolicy;
}

const WRITE_SCOPE_RE = /(?:^|[:._-])(write|admin|delete|remove|drop|mutate|post|put|patch|manage)(?:$|[:._-])/i;

export function normalizeGatewayPersona(raw: any): GatewayPersona {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'autonomous_agent' || clean === 'autonomous' || clean === 'agent' || clean === 'non_user') {
    return 'autonomous_agent';
  }
  return 'interactive_user';
}

export function normalizeGatewayCredentialMode(raw: any, connector: any = {}): GatewayCredentialMode {
  const clean = String(raw || '').trim().toLowerCase();
  if ((GATEWAY_CREDENTIAL_MODES as readonly string[]).includes(clean)) {
    return clean as GatewayCredentialMode;
  }
  const builtIn = Boolean(connector?.builtIn || connector?.transport === 'builtin');
  if (builtIn) return 'service_account';

  const authMethod = String(connector?.authMethod || '').trim().toLowerCase();
  if (authMethod === 'google_sso_rfc8693' || authMethod === 'google_sso') {
    return 'google_sso_rfc8693';
  }
  if (connector?.oauthMeta?.tokenUrl || authMethod === 'oauth' || authMethod === 'oauth21') {
    return 'oauth21_pkce';
  }
  const hasAuth = Boolean(
    connector?.hasAuth ||
      connector?.authToken ||
      (connector?.headers && typeof connector.headers === 'object' && Object.keys(connector.headers).length > 0)
  );
  if (hasAuth) return 'byot';
  if (connector?.transport === 'stdio') return 'service_account';
  return 'none';
}

export function deriveConnectorTargetAudience(connector: any = {}, override = ''): string {
  const explicit = String(override || '').trim();
  if (explicit) {
    try {
      const u = new URL(explicit);
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        return u.origin;
      }
    } catch {
      return explicit.slice(0, 160);
    }
  }
  const endpoint = String(connector?.endpoint || connector?.oauthMeta?.oauthResource || '').trim();
  if (endpoint) {
    try {
      const u = new URL(endpoint);
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        return u.origin;
      }
    } catch {}
  }
  const id = String(connector?.id || 'connector').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
  return `urn:mcp:connector:${id || 'connector'}`;
}

export function parseGatewayScopes(raw: any): string[] {
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[\s,]+/)
      : [];
  const deduped = new Set<string>();
  for (const item of items) {
    const clean = String(item || '').trim().slice(0, 64);
    if (clean && /^[a-z0-9:._/*-]+$/i.test(clean)) {
      deduped.add(clean);
    }
    if (deduped.size >= 16) break;
  }
  return Array.from(deduped);
}

export function validateRfc8693EndpointUrl(rawUrl: string, allowLocalhost = true): string {
  const clean = String(rawUrl || '').trim();
  if (!clean) return '';
  try {
    const u = new URL(clean);
    if (u.username || u.password) return '';
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const isLoopback = h === 'localhost' || h === '127.0.0.1' || h === '::1';
    if (u.protocol === 'https:') {
      if (isPrivateOrLocalHostname(h) && !(allowLocalhost && isLoopback)) {
        return '';
      }
      return u.toString().slice(0, 320);
    }
    if (allowLocalhost && isLoopback && u.protocol === 'http:') {
      return u.toString().slice(0, 320);
    }
  } catch {}
  return '';
}

export function normalizeGatewayAuthPolicy(rawPolicy: any = {}, connector: any = {}): GatewayAuthPolicy {
  const raw = rawPolicy && typeof rawPolicy === 'object' ? rawPolicy : {};
  const credentialMode = normalizeGatewayCredentialMode(raw.credentialMode, connector);
  const builtIn = Boolean(connector?.builtIn || connector?.transport === 'builtin');
  const writeDenied = connector?.writePolicy === 'deny';

  const defaultAllowAgent =
    credentialMode === 'google_sso_rfc8693'
      ? false
      : credentialMode === 'none'
        ? true
        : !writeDenied || builtIn;

  const allowInteractiveUser =
    typeof raw.allowInteractiveUser === 'boolean' ? raw.allowInteractiveUser : true;
  const allowAutonomousAgent =
    typeof raw.allowAutonomousAgent === 'boolean' ? raw.allowAutonomousAgent : defaultAllowAgent;

  const defaultScopes =
    writeDenied || !allowAutonomousAgent
      ? ['mcp:read']
      : ['mcp:read', 'mcp:tools'];
  const parsedScopes = parseGatewayScopes(raw.delegatedScopes);
  const delegatedScopes = parsedScopes.length ? parsedScopes : defaultScopes;

  const tokenExchangeRaw = String(raw.tokenExchangeMode || 'auto').trim().toLowerCase();
  const tokenExchangeMode: GatewayTokenExchangeMode = (GATEWAY_TOKEN_EXCHANGE_MODES as readonly string[]).includes(
    tokenExchangeRaw
  )
    ? (tokenExchangeRaw as GatewayTokenExchangeMode)
    : 'auto';

  const rawTtl = Number(raw.maxTokenTtlSec);
  const maxTokenTtlSec = Number.isFinite(rawTtl)
    ? Math.max(60, Math.min(3600, Math.round(rawTtl)))
    : 300;

  return {
    credentialMode,
    allowInteractiveUser,
    allowAutonomousAgent,
    targetAudience: deriveConnectorTargetAudience(connector, raw.targetAudience),
    delegatedScopes,
    rfc8693TokenEndpoint: validateRfc8693EndpointUrl(raw.rfc8693TokenEndpoint || '', true),
    tokenExchangeMode,
    maxTokenTtlSec,
  };
}

export function buildRfc8693TokenExchangeParams({
  subjectToken = '',
  subjectTokenType = RFC8693_TOKEN_TYPE_ID,
  audience = '',
  resource = '',
  scope = '',
  actorToken = '',
  actorTokenType = RFC8693_TOKEN_TYPE_JWT,
  requestedTokenType = RFC8693_TOKEN_TYPE_ACCESS,
}: {
  subjectToken?: string;
  subjectTokenType?: string;
  audience?: string;
  resource?: string;
  scope?: string | string[];
  actorToken?: string;
  actorTokenType?: string;
  requestedTokenType?: string;
} = {}): Record<string, string> {
  const scopeStr = Array.isArray(scope) ? scope.filter(Boolean).join(' ') : String(scope || '').trim();
  const out: Record<string, string> = {
    grant_type: RFC8693_GRANT_TYPE,
    subject_token: String(subjectToken || '').trim(),
    subject_token_type: String(subjectTokenType || RFC8693_TOKEN_TYPE_ID).trim(),
    requested_token_type: String(requestedTokenType || RFC8693_TOKEN_TYPE_ACCESS).trim(),
  };
  if (audience) out.audience = String(audience).trim();
  if (resource) out.resource = String(resource).trim();
  if (scopeStr) out.scope = scopeStr;
  if (actorToken) {
    out.actor_token = String(actorToken).trim();
    out.actor_token_type = String(actorTokenType || RFC8693_TOKEN_TYPE_JWT).trim();
  }
  return out;
}

export function attenuateScopesForPersona(
  delegatedScopes: string[] = ['mcp:read'],
  requestedScopes: string[] = [],
  opts: { persona?: GatewayPersona; writePolicy?: string; toolAccessLevel?: string } = {}
): { grantedScopes: string[]; strippedScopes: string[] } {
  const allowedBase = parseGatewayScopes(delegatedScopes);
  const requested = parseGatewayScopes(requestedScopes);
  const candidatePool = requested.length
    ? requested.filter(s => allowedBase.includes(s) || allowedBase.includes('*'))
    : allowedBase.slice();

  const persona = normalizeGatewayPersona(opts.persona);
  const writeDenied = opts.writePolicy === 'deny';
  const strippedScopes: string[] = [];
  const grantedScopes: string[] = [];

  for (const s of requested) {
    if (!allowedBase.includes(s) && !allowedBase.includes('*')) {
      strippedScopes.push(s);
    }
  }

  for (const s of candidatePool) {
    if (WRITE_SCOPE_RE.test(s) && (writeDenied || persona === 'autonomous_agent')) {
      strippedScopes.push(s);
    } else {
      grantedScopes.push(s);
    }
  }

  if (!grantedScopes.length && allowedBase.some(s => !WRITE_SCOPE_RE.test(s))) {
    const safeRead = allowedBase.find(s => !WRITE_SCOPE_RE.test(s));
    if (safeRead && (!requested.length || requested.includes(safeRead))) {
      grantedScopes.push(safeRead);
    }
  }

  return {
    grantedScopes: Array.from(new Set(grantedScopes)),
    strippedScopes: Array.from(new Set(strippedScopes)),
  };
}

function generateAssertionJti(iat: number): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `gw_${iat}_${globalThis.crypto.randomUUID()}`;
  }
  return `gw_${iat}_${randomHexToken(16)}`;
}

export function buildGatewayAssertionClaims({
  subject = 'anonymous',
  email = '',
  issuer = 'aikb-mcp-identity-gateway',
  audience = '',
  persona = 'interactive_user',
  scopes = ['mcp:read'],
  connectorId = '',
  ttlSec = 300,
  jti = '',
  nowMs = Date.now(),
}: {
  subject?: string;
  email?: string;
  issuer?: string;
  audience: string;
  persona?: GatewayPersona;
  scopes?: string[];
  connectorId?: string;
  ttlSec?: number;
  jti?: string;
  nowMs?: number;
}) {
  const iat = Math.floor(nowMs / 1000);
  const clampedTtl = Math.max(60, Math.min(3600, Math.round(Number(ttlSec) || 300)));
  const cleanPersona = normalizeGatewayPersona(persona);
  const cleanJti = String(jti || generateAssertionJti(iat));
  return {
    iss: String(issuer || 'aikb-mcp-identity-gateway'),
    sub: String(subject || 'workspace-user'),
    ...(email ? { email: String(email).slice(0, 120) } : {}),
    aud: String(audience),
    scope: parseGatewayScopes(scopes).join(' ') || 'mcp:read',
    act: {
      sub: cleanPersona === 'autonomous_agent' ? 'agent:autonomous' : 'user:interactive',
      persona: cleanPersona,
      ...(connectorId ? { connectorId: String(connectorId).slice(0, 64) } : {}),
    },
    iat,
    exp: iat + clampedTtl,
    jti: cleanJti,
  };
}

export function evaluateGatewayDelegationPolicy({
  connector = {},
  googleIdentity = { authenticated: false },
  persona: rawPersona = 'interactive_user',
  requestedScopes = [],
  targetAudienceOverride = '',
  toolAccessLevel = 'read',
  strictRequireAuth = false,
}: {
  connector?: any;
  googleIdentity?: GoogleGatewayIdentity | null;
  persona?: GatewayPersona | string;
  requestedScopes?: string[] | string;
  targetAudienceOverride?: string;
  toolAccessLevel?: string;
  strictRequireAuth?: boolean;
} = {}): GatewayDelegationEvaluation {
  const policy = normalizeGatewayAuthPolicy(connector?.gatewayAuthPolicy, connector);
  const persona = normalizeGatewayPersona(rawPersona);
  const reqScopes = parseGatewayScopes(requestedScopes);
  const { grantedScopes, strippedScopes } = attenuateScopesForPersona(policy.delegatedScopes, reqScopes, {
    persona,
    writePolicy: connector?.writePolicy,
    toolAccessLevel,
  });

  const connName = String(connector?.name || connector?.id || 'connector');
  const unauthenticatedRisk = policy.credentialMode === 'none';

  const makeResult = (
    decision: 'allow' | 'require_hitl' | 'block',
    riskLevel: 'normal' | 'medium' | 'high' | 'critical',
    policyCode: string,
    reason: string
  ): GatewayDelegationEvaluation => ({
    decision,
    allowed: decision === 'allow',
    riskLevel,
    policyCode,
    reason,
    persona,
    credentialMode: policy.credentialMode,
    targetAudience: policy.targetAudience,
    requestedScopes: reqScopes,
    grantedScopes: decision === 'block' ? [] : grantedScopes,
    strippedScopes,
    unauthenticatedRisk,
    policy,
  });

  if (targetAudienceOverride && String(targetAudienceOverride).trim() !== policy.targetAudience) {
    return makeResult(
      'block',
      'critical',
      'gateway_audience_mismatch',
      `Blocked cross-site token replay: requested audience "${String(targetAudienceOverride).trim()}" does not match pinned origin "${policy.targetAudience}".`
    );
  }

  if (persona === 'interactive_user' && !policy.allowInteractiveUser) {
    return makeResult(
      'block',
      'high',
      'gateway_persona_denied',
      `Interactive User persona is disabled for "${connName}".`
    );
  }

  if (persona === 'autonomous_agent' && !policy.allowAutonomousAgent) {
    return makeResult(
      'block',
      'high',
      'gateway_autonomous_persona_denied',
      `Autonomous Agent persona is denied for "${connName}" (Non-User Persona isolation).`
    );
  }

  if (unauthenticatedRisk) {
    if (strictRequireAuth) {
      return makeResult(
        'block',
        'high',
        'gateway_unauthenticated_endpoint',
        `Remote connector "${connName}" has no authentication configured; promote to Google SSO (RFC 8693) or OAuth 2.1.`
      );
    }
    return makeResult(
      'allow',
      'high',
      'gateway_unauthenticated_risk',
      `Remote connector "${connName}" is unauthenticated (credentialMode=none). Recommend switching to Google SSO (RFC 8693) delegation.`
    );
  }

  if (policy.credentialMode === 'google_sso_rfc8693' && !googleIdentity?.authenticated) {
    return makeResult(
      'block',
      'high',
      'gateway_google_signin_required',
      `Google SSO delegation requires an active authenticated Google identity before minting an audience-bound token for "${policy.targetAudience}".`
    );
  }

  const normalizedAccessLevel = String(toolAccessLevel || 'read').trim().toLowerCase() === 'write' ? 'write' : 'read';
  if (normalizedAccessLevel === 'write') {
    if (connector?.writePolicy === 'deny') {
      return makeResult(
        'block',
        'high',
        'connector_read_only_policy',
        `Write action blocked by connector read-only policy on "${connName}".`
      );
    }
    if (persona === 'autonomous_agent') {
      return makeResult(
        'require_hitl',
        'high',
        'gateway_autonomous_write_hitl',
        `Autonomous agent write escalation requires interactive user HITL approval on "${connName}" (write scopes stripped during silent delegation).`
      );
    }
  }

  if (reqScopes.length > 0 && grantedScopes.length === 0) {
    return makeResult(
      'block',
      'high',
      'gateway_scope_attenuated_empty',
      `All requested scopes (${reqScopes.join(', ')}) exceed the delegated ${persona} persona policy for "${connName}".`
    );
  }

  const attenuatedNote = strippedScopes.length
    ? ` (attenuated: stripped ${strippedScopes.join(', ')})`
    : '';
  return makeResult(
    'allow',
    'normal',
    policy.credentialMode === 'google_sso_rfc8693' ? 'gateway_rfc8693_delegated' : 'gateway_policy_allow',
    `Approved ${persona} delegation for "${connName}" bound to "${policy.targetAudience}" with scopes [${grantedScopes.join(' ') || 'mcp:read'}]${attenuatedNote}.`
  );
}

export function summarizeGatewayAuthPosture(
  connectors: any[] = [],
  googleIdentity: GoogleGatewayIdentity | null = null
) {
  const list = Array.isArray(connectors) ? connectors : [];
  let googleSsoCount = 0;
  let oauth21Count = 0;
  let byotCount = 0;
  let gyotCount = 0;
  let serviceAccountCount = 0;
  let unauthenticatedCount = 0;
  let interactiveReadyCount = 0;
  let autonomousReadyCount = 0;

  const perConnector = list.map((c: any) => {
    const policy = normalizeGatewayAuthPolicy(c?.gatewayAuthPolicy, c);
    if (policy.credentialMode === 'google_sso_rfc8693') googleSsoCount += 1;
    else if (policy.credentialMode === 'oauth21_pkce') oauth21Count += 1;
    else if (policy.credentialMode === 'byot') byotCount += 1;
    else if (policy.credentialMode === 'gyot') gyotCount += 1;
    else if (policy.credentialMode === 'service_account') serviceAccountCount += 1;
    else unauthenticatedCount += 1;

    if (policy.allowInteractiveUser && policy.credentialMode !== 'none') interactiveReadyCount += 1;
    if (policy.allowAutonomousAgent && policy.credentialMode !== 'none') autonomousReadyCount += 1;

    return {
      id: String(c?.id || ''),
      name: String(c?.name || c?.id || ''),
      transport: String(c?.transport || 'streamable_http'),
      endpoint: String(c?.endpoint || ''),
      credentialMode: policy.credentialMode,
      allowInteractiveUser: policy.allowInteractiveUser,
      allowAutonomousAgent: policy.allowAutonomousAgent,
      targetAudience: policy.targetAudience,
      delegatedScopes: policy.delegatedScopes,
      rfc8693TokenEndpoint: policy.rfc8693TokenEndpoint,
      unauthenticatedRisk: policy.credentialMode === 'none',
    };
  });

  const totalConnectors = list.length;
  const governedCount = totalConnectors - unauthenticatedCount;
  const governedPct = totalConnectors > 0 ? Math.round((governedCount / totalConnectors) * 100) : 100;

  return {
    totalConnectors,
    googleSsoCount,
    oauth21Count,
    byotCount,
    gyotCount,
    serviceAccountCount,
    unauthenticatedCount,
    interactiveReadyCount,
    autonomousReadyCount,
    governedPct,
    googleIdentity: {
      authenticated: Boolean(googleIdentity?.authenticated),
      email: String(googleIdentity?.email || ''),
      subject: String(googleIdentity?.subject || ''),
      displayName: String(googleIdentity?.displayName || ''),
      provider: String(googleIdentity?.provider || 'google'),
      googleOfflineConfigured: Boolean(googleIdentity?.googleOfflineConfigured),
    },
    perConnector,
  };
}
