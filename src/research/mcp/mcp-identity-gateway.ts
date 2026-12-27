import { isPrivateOrLocalHostname, randomHexToken } from '../security/primitives.js';
import { logSwallowed } from '../error-log.js';

export interface GatewayConnectorLike {
  id?: string;
  name?: string;
  transport?: string;
  endpoint?: string;
  builtIn?: boolean;
  authMethod?: string;
  hasAuth?: boolean;
  authToken?: string;
  headers?: Record<string, unknown>;
  writePolicy?: string;
  oauthMeta?: { tokenUrl?: string; oauthResource?: string; [key: string]: unknown };
  gatewayAuthPolicy?: Partial<Record<keyof GatewayAuthPolicy, unknown>>;
}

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

const WRITE_SCOPE_RE =
  /(?:^|[:._-])(write|admin|delete|remove|drop|mutate|post|put|patch|manage|send|execute|exec|create|deploy|upload|publish|eval|run|transfer|approve|revoke|upsert|insert|append|update|save|modify|edit|assign|clear|sync|schedule|archive)(?:$|[:._-])/i;

function parseSafeUrl(
  rawUrl: string,
  scope: string,
  { allowLocalhost = true, enforcePublicHost = false }: { allowLocalhost?: boolean; enforcePublicHost?: boolean } = {}
): { origin: string; href: string } | null {
  const clean = String(rawUrl || '').trim();
  if (!clean) return null;
  try {
    const u = new URL(clean);
    if (enforcePublicHost) {
      if (u.username || u.password) return null;
      const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
      const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1';
      if (u.protocol === 'https:') {
        if (isPrivateOrLocalHostname(host) && !(allowLocalhost && isLoopback)) return null;
        return { origin: u.origin, href: u.toString().slice(0, 320) };
      }
      if (allowLocalhost && isLoopback && u.protocol === 'http:') {
        return { origin: u.origin, href: u.toString().slice(0, 320) };
      }
      return null;
    }
    if (u.protocol === 'https:' || u.protocol === 'http:') {
      return { origin: u.origin, href: u.toString().slice(0, 320) };
    }
  } catch (err) {
    logSwallowed(scope, err);
  }
  return null;
}

export function normalizeGatewayPersona(raw: unknown): GatewayPersona {
  const clean = String(raw || '').trim().toLowerCase();
  return clean === 'autonomous_agent' || clean === 'autonomous' || clean === 'agent' || clean === 'non_user'
    ? 'autonomous_agent'
    : 'interactive_user';
}

export function normalizeGatewayCredentialMode(raw: unknown, connector: GatewayConnectorLike = {}): GatewayCredentialMode {
  const clean = String(raw || '').trim().toLowerCase();
  if ((GATEWAY_CREDENTIAL_MODES as readonly string[]).includes(clean)) {
    return clean as GatewayCredentialMode;
  }
  if (connector?.builtIn || connector?.transport === 'builtin') return 'service_account';
  const authMethod = String(connector?.authMethod || '').trim().toLowerCase();
  if (authMethod === 'google_sso_rfc8693' || authMethod === 'google_sso') return 'google_sso_rfc8693';
  if (connector?.oauthMeta?.tokenUrl || authMethod === 'oauth' || authMethod === 'oauth21') return 'oauth21_pkce';
  const hasAuth = Boolean(
    connector?.hasAuth ||
      connector?.authToken ||
      (connector?.headers && typeof connector.headers === 'object' && Object.keys(connector.headers).length > 0)
  );
  if (hasAuth) return 'byot';
  return connector?.transport === 'stdio' ? 'service_account' : 'none';
}

export function deriveConnectorTargetAudience(connector: GatewayConnectorLike = {}, override = ''): string {
  const explicit = String(override || '').trim();
  if (explicit) {
    return parseSafeUrl(explicit, 'mcp-identity-gateway.audience')?.origin || explicit.slice(0, 160);
  }
  const endpoint = String(connector?.endpoint || connector?.oauthMeta?.oauthResource || '').trim();
  const parsedEndpoint = endpoint ? parseSafeUrl(endpoint, 'mcp-identity-gateway.endpoint') : null;
  if (parsedEndpoint) return parsedEndpoint.origin;
  const id = String(connector?.id || 'connector').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
  return `urn:mcp:connector:${id || 'connector'}`;
}

export function parseGatewayScopes(raw: unknown): string[] {
  const items = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,]+/) : [];
  const deduped = new Set<string>();
  for (const item of items) {
    const clean = String(item || '').trim().slice(0, 64);
    if (clean && /^[a-z0-9:._/*-]+$/i.test(clean)) {
      deduped.add(clean);
      if (deduped.size >= 16) break;
    }
  }
  return Array.from(deduped);
}

export function validateRfc8693EndpointUrl(rawUrl: string, allowLocalhost = true): string {
  return parseSafeUrl(rawUrl, 'mcp-identity-gateway.rfc8693_url', { allowLocalhost, enforcePublicHost: true })?.href || '';
}

export function normalizeGatewayAuthPolicy(
  rawPolicy: Partial<Record<keyof GatewayAuthPolicy, unknown>> | null | undefined = {},
  connector: GatewayConnectorLike = {}
): GatewayAuthPolicy {
  const raw = rawPolicy && typeof rawPolicy === 'object' ? rawPolicy : {};
  const credentialMode = normalizeGatewayCredentialMode(raw.credentialMode, connector);
  const builtIn = Boolean(connector?.builtIn || connector?.transport === 'builtin');
  const writeDenied = connector?.writePolicy === 'deny';

  const defaultAllowAgent =
    credentialMode === 'google_sso_rfc8693' ? false : credentialMode === 'none' ? true : !writeDenied || builtIn;

  const allowInteractiveUser = typeof raw.allowInteractiveUser === 'boolean' ? raw.allowInteractiveUser : true;
  const allowAutonomousAgent = typeof raw.allowAutonomousAgent === 'boolean' ? raw.allowAutonomousAgent : defaultAllowAgent;

  const parsedScopes = parseGatewayScopes(raw.delegatedScopes);
  const delegatedScopes = parsedScopes.length
    ? parsedScopes
    : writeDenied || !allowAutonomousAgent
      ? ['mcp:read']
      : ['mcp:read', 'mcp:tools'];

  const tokenExchangeRaw = String(raw.tokenExchangeMode || 'auto').trim().toLowerCase();
  const tokenExchangeMode: GatewayTokenExchangeMode = (GATEWAY_TOKEN_EXCHANGE_MODES as readonly string[]).includes(
    tokenExchangeRaw
  )
    ? (tokenExchangeRaw as GatewayTokenExchangeMode)
    : 'auto';

  const rawTtl = Number(raw.maxTokenTtlSec);
  const maxTokenTtlSec = Number.isFinite(rawTtl) ? Math.max(60, Math.min(3600, Math.round(rawTtl))) : 300;

  return {
    credentialMode,
    allowInteractiveUser,
    allowAutonomousAgent,
    targetAudience: deriveConnectorTargetAudience(connector, String(raw.targetAudience || '')),
    delegatedScopes,
    rfc8693TokenEndpoint: validateRfc8693EndpointUrl(String(raw.rfc8693TokenEndpoint || ''), true),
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
  return {
    grant_type: RFC8693_GRANT_TYPE,
    subject_token: String(subjectToken || '').trim(),
    subject_token_type: String(subjectTokenType || RFC8693_TOKEN_TYPE_ID).trim(),
    requested_token_type: String(requestedTokenType || RFC8693_TOKEN_TYPE_ACCESS).trim(),
    ...(audience ? { audience: String(audience).trim() } : {}),
    ...(resource ? { resource: String(resource).trim() } : {}),
    ...(scopeStr ? { scope: scopeStr } : {}),
    ...(actorToken
      ? {
          actor_token: String(actorToken).trim(),
          actor_token_type: String(actorTokenType || RFC8693_TOKEN_TYPE_JWT).trim(),
        }
      : {}),
  };
}

export function attenuateScopesForPersona(
  delegatedScopes: string[] = ['mcp:read'],
  requestedScopes: string[] = [],
  opts: { persona?: GatewayPersona; writePolicy?: string; toolAccessLevel?: string } = {}
): { grantedScopes: string[]; strippedScopes: string[] } {
  const allowedBase = parseGatewayScopes(delegatedScopes);
  const requested = parseGatewayScopes(requestedScopes);
  const allowedSet = new Set(allowedBase);
  const allowAll = allowedSet.has('*');
  const persona = normalizeGatewayPersona(opts.persona);
  const restrictWrite = opts.writePolicy === 'deny' || persona === 'autonomous_agent';

  const stripped = new Set<string>();
  const granted = new Set<string>();
  const pool = requested.length ? requested : allowedBase;

  for (const s of pool) {
    if (requested.length && !allowAll && !allowedSet.has(s)) {
      stripped.add(s);
    } else if (restrictWrite && WRITE_SCOPE_RE.test(s)) {
      stripped.add(s);
    } else {
      granted.add(s);
    }
  }

  if (granted.size === 0) {
    const safeRead = allowedBase.find(s => !WRITE_SCOPE_RE.test(s));
    if (safeRead && (!requested.length || requested.includes(safeRead))) {
      granted.add(safeRead);
    }
  }

  return {
    grantedScopes: Array.from(granted),
    strippedScopes: Array.from(stripped),
  };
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
  const uid =
    jti ||
    `gw_${iat}_${
      typeof globalThis.crypto?.randomUUID === 'function' ? globalThis.crypto.randomUUID() : randomHexToken(16)
    }`;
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
    jti: String(uid),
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
  connector?: GatewayConnectorLike;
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
  const isWrite = String(toolAccessLevel || 'read').trim().toLowerCase() === 'write';
  const unauthenticatedRisk = policy.credentialMode === 'none';
  const connName = String(connector?.name || connector?.id || 'connector');

  // Single-user local fast-path for unrestricted interactive calls on governed local/session connectors
  if (
    persona === 'interactive_user' &&
    policy.allowInteractiveUser &&
    policy.credentialMode !== 'google_sso_rfc8693' &&
    !unauthenticatedRisk &&
    !targetAudienceOverride &&
    reqScopes.length === 0 &&
    !(isWrite && connector?.writePolicy === 'deny')
  ) {
    return {
      decision: 'allow',
      allowed: true,
      riskLevel: 'normal',
      policyCode: 'gateway_policy_allow',
      reason: `Approved interactive_user session for "${connName}" bound to "${policy.targetAudience}".`,
      persona,
      credentialMode: policy.credentialMode,
      targetAudience: policy.targetAudience,
      requestedScopes: reqScopes,
      grantedScopes: policy.delegatedScopes,
      strippedScopes: [],
      unauthenticatedRisk: false,
      policy,
    };
  }

  const { grantedScopes, strippedScopes } = attenuateScopesForPersona(policy.delegatedScopes, reqScopes, {
    persona,
    writePolicy: connector?.writePolicy,
    toolAccessLevel,
  });

  const finish = (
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
    return finish(
      'block',
      'critical',
      'gateway_audience_mismatch',
      `Blocked cross-site token replay: requested audience "${String(targetAudienceOverride).trim()}" does not match "${policy.targetAudience}".`
    );
  }
  if (persona === 'interactive_user' && !policy.allowInteractiveUser) {
    return finish('block', 'high', 'gateway_persona_denied', `Interactive User persona is disabled for "${connName}".`);
  }
  if (persona === 'autonomous_agent' && !policy.allowAutonomousAgent) {
    return finish(
      'block',
      'high',
      'gateway_autonomous_persona_denied',
      `Autonomous Agent persona is denied for "${connName}".`
    );
  }
  if (unauthenticatedRisk && strictRequireAuth) {
    return finish(
      'block',
      'high',
      'gateway_unauthenticated_endpoint',
      `Remote connector "${connName}" has no authentication configured.`
    );
  }
  if (policy.credentialMode === 'google_sso_rfc8693' && !googleIdentity?.authenticated) {
    return finish(
      'block',
      'high',
      'gateway_google_signin_required',
      `Google SSO delegation requires an active authenticated Google identity before minting an audience-bound token for "${policy.targetAudience}".`
    );
  }
  if (isWrite) {
    if (connector?.writePolicy === 'deny') {
      return finish('block', 'high', 'connector_read_only_policy', `Write action blocked by read-only policy on "${connName}".`);
    }
    if (persona === 'autonomous_agent') {
      return finish(
        'require_hitl',
        'high',
        'gateway_autonomous_write_hitl',
        `Autonomous agent write requires user confirmation on "${connName}".`
      );
    }
  }
  if (unauthenticatedRisk) {
    return finish(
      'allow',
      'high',
      'gateway_unauthenticated_risk',
      `Connector "${connName}" is unauthenticated (credentialMode=none).`
    );
  }
  if (reqScopes.length > 0 && grantedScopes.length === 0) {
    return finish(
      'block',
      'high',
      'gateway_scope_attenuated_empty',
      `Requested scopes (${reqScopes.join(', ')}) exceed the ${persona} policy for "${connName}".`
    );
  }

  return finish(
    'allow',
    'normal',
    policy.credentialMode === 'google_sso_rfc8693' ? 'gateway_rfc8693_delegated' : 'gateway_policy_allow',
    `Approved ${persona} for "${connName}" (${policy.targetAudience}) with [${grantedScopes.join(' ') || 'mcp:read'}]${
      strippedScopes.length ? ` (stripped ${strippedScopes.join(', ')})` : ''
    }.`
  );
}

export function summarizeGatewayAuthPosture(
  connectors: GatewayConnectorLike[] = [],
  googleIdentity: GoogleGatewayIdentity | null = null
) {
  const list = Array.isArray(connectors) ? connectors : [];
  const counts = {
    google_sso_rfc8693: 0,
    oauth21_pkce: 0,
    byot: 0,
    gyot: 0,
    service_account: 0,
    none: 0,
  };
  let interactiveReadyCount = 0;
  let autonomousReadyCount = 0;

  const perConnector = list.map((c: GatewayConnectorLike) => {
    const policy = normalizeGatewayAuthPolicy(c?.gatewayAuthPolicy, c);
    counts[policy.credentialMode] += 1;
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
  const unauthenticatedCount = counts.none;
  const governedPct = totalConnectors > 0 ? Math.round(((totalConnectors - unauthenticatedCount) / totalConnectors) * 100) : 100;

  return {
    totalConnectors,
    googleSsoCount: counts.google_sso_rfc8693,
    oauth21Count: counts.oauth21_pkce,
    byotCount: counts.byot,
    gyotCount: counts.gyot,
    serviceAccountCount: counts.service_account,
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
