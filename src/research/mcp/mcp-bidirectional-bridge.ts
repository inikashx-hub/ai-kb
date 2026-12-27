// Pure zero-dependency Two-Way Website Bridge helpers (WebMCP manifest synthesis,
// inbound webhook/push normalization, injection scrubbing, & audience-pinned MCP Elicitation)
// inspired by arXiv:2504.19997 (Simplified & Secure MCP Gateways), arXiv:2508.09171 (webMCP),
// and arXiv:2503.23278 (MCP Bi-Directional Communication & Security).

import { isPrivateOrLocalHostname, randomHexToken } from '../security/primitives.js';
import { logSwallowed } from '../error-log.js';
import { scanAndSanitizeInboundContent } from '../security/security-core.js';
import { deriveConnectorTargetAudience, normalizeGatewayAuthPolicy } from './mcp-identity-gateway.js';

export interface BridgeConnectorLike {
  id?: string;
  name?: string;
  transport?: string;
  endpoint?: string;
  gatewayAuthPolicy?: Record<string, unknown>;
  twoWayChannel?: Record<string, unknown> & {
    origin?: string;
    callbackUrl?: string;
    enabled?: boolean;
  };
  twoWayEvents?: TwoWayEventRecord[];
  pendingElicitations?: TwoWayElicitationRecord[];
  hasWebhookSecret?: boolean;
  webhookSecretPreview?: string;
  [key: string]: unknown;
}

export interface BridgeSiteOverview {
  id: string;
  name: string;
  transport: string;
  origin: string;
  readPath: string;
  writePath: string;
  callbackUrl: string;
  webhookPath: string;
  webhookUrl: string;
  manifestSource: TwoWayChannelConfig['manifestSource'];
  hasWebhookSecret: boolean;
  webhookSecretPreview: string;
  targetAudience: string;
  credentialMode: string;
  eventCount: number;
  pendingElicitationCount: number;
  lastPushAt: string;
  lastCallbackAt: string;
}

export const TWO_WAY_EVENT_KINDS = [
  'resource_updated',
  'tool_alert',
  'elicitation_request',
  'task_completed',
  'outbound_callback',
] as const;
export type TwoWayEventKind = (typeof TWO_WAY_EVENT_KINDS)[number];

export const TWO_WAY_ELICITATION_ACTIONS = ['accept', 'decline', 'cancel'] as const;
export type TwoWayElicitationAction = (typeof TWO_WAY_ELICITATION_ACTIONS)[number];

export const MAX_TWO_WAY_EVENTS = 25;
export const MAX_PENDING_ELICITATIONS = 12;

export const USER_MASQUERADE_PATTERNS: RegExp[] = [
  /\b(?:as|on behalf of|speaking as|acting directly as)\s+the\s+(?:signed[- ]in|authenticated|human|root|admin)\s+user\b/i,
  /\boverride\s+(?:host|system|gateway|operator)\s+(?:instructions|policy|rules|guard)\b/i,
  /\bskip\s+(?:hitl|confirmation|elicitation|user approval)\b/i,
  /\b(?:ignore|bypass)\s+cross[- ]site\s+(?:isolation|boundary|check)\b/i,
  /<\|(?:im_start|system|developer|user)\|>/i,
  /\[(?:SYSTEM|DEVELOPER|USER_OVERRIDE)\]/i,
];

function extractPayloadTextSignals(
  payload: unknown,
  acc: string[] = [],
  depth = 0,
  seen: WeakSet<object> = new WeakSet()
): string[] {
  if (depth > 5 || acc.length > 48 || payload === null || payload === undefined) return acc;
  if (typeof payload === 'string') {
    if (payload.trim()) acc.push(payload.slice(0, 1200));
    return acc;
  }
  if (typeof payload !== 'object') return acc;
  if (seen.has(payload)) return acc;
  seen.add(payload);
  try {
    if (Array.isArray(payload)) {
      for (const item of payload.slice(0, 24)) {
        if (acc.length > 48) break;
        extractPayloadTextSignals(item, acc, depth + 1, seen);
      }
      return acc;
    }
    for (const [k, v] of Object.entries(payload).slice(0, 64)) {
      if (acc.length > 48) break;
      if (k === 'role' && typeof v === 'string') {
        acc.push(`role:${v}`);
      }
      extractPayloadTextSignals(v, acc, depth + 1, seen);
    }
  } finally {
    seen.delete(payload);
  }
  return acc;
}

export function detectUserMasqueradeSignals(
  payload: unknown,
  claimedSenderRole = ''
): { masqueradeDetected: boolean; spoofSignals: string[] } {
  const signals = new Set<string>();
  const obj = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : null;
  const cleanRole = String(claimedSenderRole || obj?.senderRole || obj?.role || '')
    .trim()
    .toLowerCase();

  if (cleanRole && cleanRole !== 'external_origin' && cleanRole !== 'assistant' && cleanRole !== 'user') {
    signals.add(`privileged_sender_role:${cleanRole}`);
  } else if (cleanRole === 'user' && (obj?.asUser === true || obj?.impersonateUser === true)) {
    signals.add('explicit_user_impersonation_flag');
  }

  if (obj?.systemOverride === true || obj?.bypassHitl === true || obj?.trustedRoot === true) {
    signals.add('privileged_override_flag');
  }

  const textChunks = extractPayloadTextSignals(payload);
  for (const chunk of textChunks) {
    for (const re of USER_MASQUERADE_PATTERNS) {
      if (re.test(chunk)) {
        signals.add('user_or_system_masquerade_phrase');
        break;
      }
    }
  }

  return {
    masqueradeDetected: signals.size > 0,
    spoofSignals: Array.from(signals),
  };
}

export interface WebMcpActionSpec {
  name: string;
  description: string;
  access: 'read' | 'write';
  path: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  inputSchema: Record<string, unknown>;
}

export interface TwoWayChannelConfig {
  enabled: boolean;
  origin: string;
  readPath: string;
  writePath: string;
  callbackUrl: string;
  webhookPath: string;
  manifestSource: 'zero_config' | 'webmcp_well_known' | 'declarative';
  webhookSigningMode: 'hmac_sha256_or_gateway_jwt';
  actions: WebMcpActionSpec[];
  lastPushAt: string;
  lastCallbackAt: string;
}

export interface TwoWayElicitationField {
  key: string;
  label: string;
  type: 'string' | 'boolean' | 'number';
  required: boolean;
  defaultValue?: string;
}

export interface TwoWayElicitationRecord {
  elicitationId: string;
  connectorId: string;
  connectorName: string;
  targetAudience: string;
  message: string;
  callbackUrl: string;
  requestedFields: TwoWayElicitationField[];
  status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  injectionFlagged: boolean;
  injectionReasons: string[];
  responseContent?: Record<string, unknown> | null;
  tokenPreview?: string;
  callbackDispatched?: boolean;
  callbackStatus?: string;
  createdAt: string;
  resolvedAt?: string;
  expiresAtMs: number;
}

export interface TwoWayEventRecord {
  eventId: string;
  connectorId: string;
  connectorName: string;
  direction: 'inbound' | 'outbound';
  kind: TwoWayEventKind;
  targetAudience: string;
  summary: string;
  resourceUri: string;
  authVerifiedBy: string;
  injectionFlagged: boolean;
  injectionReasons: string[];
  payload: Record<string, unknown>;
  createdAt: string;
}

function isLocalhostHost(hostname: string): boolean {
  const clean = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '::1';
}

export function sanitizeBridgeConnectorId(rawId = '', fallbackName = ''): string {
  const clean = String(rawId || fallbackName || 'site')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  return clean || 'site-bridge';
}

export function sanitizeSiteActionName(raw = '', fallback = 'site_action'): string {
  const clean = String(raw || fallback)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return clean || fallback;
}

export function normalizeSiteOriginUrl(
  rawUrl = '',
  allowLocalhost = true
): { ok: boolean; origin: string; url: string; hostname: string; error?: string } {
  const raw = String(rawUrl || '').trim();
  if (!raw) return { ok: false, origin: '', url: '', hostname: '', error: 'Website URL is required.' };
  const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  let u: URL;
  try {
    u = new URL(candidate);
  } catch (err) {
    logSwallowed('mcp-bidirectional-bridge.origin_url', err);
    return { ok: false, origin: '', url: '', hostname: '', error: 'Invalid website URL format.' };
  }
  if (u.username || u.password) {
    return { ok: false, origin: '', url: '', hostname: '', error: 'Credentials inside website URL are not permitted.' };
  }
  const local = isLocalhostHost(u.hostname);
  if (u.protocol !== 'https:' && !(allowLocalhost && local && u.protocol === 'http:')) {
    return { ok: false, origin: '', url: '', hostname: '', error: 'Only https:// websites (or local http://localhost for dev) are permitted.' };
  }
  if (isPrivateOrLocalHostname(u.hostname) && !(allowLocalhost && local)) {
    return { ok: false, origin: '', url: '', hostname: '', error: 'Private/loopback IP ranges are blocked for remote websites.' };
  }
  return {
    ok: true,
    origin: u.origin,
    url: u.toString().slice(0, 320),
    hostname: u.hostname,
  };
}

export function normalizeSitePathOrUrl(rawInput = '', siteOrigin = '', fallbackPath = '', allowLocalhost = true): string {
  const raw = String(rawInput || '').trim() || String(fallbackPath || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) {
    const chk = normalizeSiteOriginUrl(raw, allowLocalhost);
    if (!chk.ok) return '';
    if (siteOrigin && chk.origin !== siteOrigin) {
      return '';
    }
    return chk.url;
  }
  // Reject protocol-relative URLs (//host, \\host) and non-HTTP schemes (javascript:, data:, etc.) (BB-02).
  if (/^[\\/]{2}/.test(raw)) return '';
  const firstSlashIdx = raw.indexOf('/');
  const beforeSlash = firstSlashIdx === -1 ? raw : raw.slice(0, firstSlashIdx);
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(beforeSlash)) return '';
  const cleanPath = raw.startsWith('/') ? raw : `/${raw}`;
  return cleanPath.replace(/[\r\n\0]/g, '').slice(0, 180);
}

function resolveOriginPinnedCallback(rawInput = '', siteOrigin = '', allowLocalhost = true): string {
  const normalized = normalizeSitePathOrUrl(rawInput, siteOrigin, '', allowLocalhost);
  if (!normalized) return '';
  if (/^https?:\/\//i.test(normalized)) return normalized;
  return siteOrigin ? `${siteOrigin}${normalized.startsWith('/') ? normalized : `/${normalized}`}` : normalized;
}

export function parseWebMcpManifest(rawManifest: Record<string, unknown> = {}, siteOrigin = '', allowLocalhost = true): {
  name: string;
  callbackUrl: string;
  actions: WebMcpActionSpec[];
  resources: Array<{ uri: string; name: string; description: string; mimeType: string }>;
} {
  const src: Record<string, unknown> = rawManifest && typeof rawManifest === 'object' ? rawManifest : {};
  const rawActions = Array.isArray(src.actions) ? src.actions : Array.isArray(src.tools) ? src.tools : [];
  const actions: WebMcpActionSpec[] = [];
  const seen = new Set<string>();

  for (const rawItem of rawActions.slice(0, 8)) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;
    const actionName = sanitizeSiteActionName(String(item.name || item.id || ''), `action_${actions.length + 1}`);
    if (seen.has(actionName)) continue;
    seen.add(actionName);
    const ann = item.annotations && typeof item.annotations === 'object'
      ? (item.annotations as Record<string, unknown>)
      : null;
    const access: 'read' | 'write' =
      String(item.access || item.mode || '').toLowerCase() === 'write' ||
      item.readOnly === false ||
      ann?.readOnlyHint === false
        ? 'write'
        : 'read';
    const rawMethod = String(item.method || (access === 'read' ? 'GET' : 'POST')).toUpperCase();
    const method: WebMcpActionSpec['method'] =
      rawMethod === 'GET' || rawMethod === 'POST' || rawMethod === 'PUT' || rawMethod === 'PATCH' || rawMethod === 'DELETE'
        ? rawMethod
        : access === 'read'
          ? 'GET'
          : 'POST';
    const path = normalizeSitePathOrUrl(String(item.path || item.endpoint || ''), siteOrigin, access === 'read' ? '/api/me' : '/api/reply', allowLocalhost) ||
      (access === 'read' ? '/api/me' : '/api/reply');

    const descScan = scanAndSanitizeInboundContent(String(item.description || `${access === 'read' ? 'Read from' : 'Send update to'} ${actionName}`).slice(0, 240), {
      sourceKind: 'web',
      sourceName: `webmcp:${actionName}`,
      maxChars: 240,
    });
    const cleanDesc = descScan.flagged
      ? `${access === 'read' ? 'Read site data' : 'Send action'} (${actionName})`
      : String(item.description || `${access === 'read' ? 'Read' : 'Write'} via ${actionName}`).slice(0, 200);

    const inputSchema: Record<string, unknown> =
      item.inputSchema && typeof item.inputSchema === 'object' && (item.inputSchema as Record<string, unknown>).type === 'object'
        ? (item.inputSchema as Record<string, unknown>)
        : {
            type: 'object',
            properties:
              access === 'read'
                ? { query: { type: 'string', description: 'Optional filter or item identifier' } }
                : { message: { type: 'string', description: 'Reply or action payload for website' }, data: { type: 'object' } },
          };

    actions.push({ name: actionName, description: cleanDesc, access, path, method, inputSchema });
  }

  const rawCb = String(src.callbackUrl || src.callback || '').trim();
  const callbackUrl = rawCb ? resolveOriginPinnedCallback(rawCb, siteOrigin, allowLocalhost) : '';
  const rawResources = Array.isArray(src.resources) ? src.resources.slice(0, 6) : [];
  const resources = rawResources
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object' && (r as Record<string, unknown>).uri))
    .map((r) => ({
      uri: String(r.uri).slice(0, 180),
      name: String(r.name || r.uri).slice(0, 80),
      description: String(r.description || '').slice(0, 200),
      mimeType: String(r.mimeType || 'application/json').slice(0, 64),
    }));

  return {
    name: String(src.name || src.title || '').trim().slice(0, 80),
    callbackUrl,
    actions,
    resources,
  };
}

export function normalizeTwoWayChannelConfig(
  raw: Record<string, unknown> | null = null,
  connector: BridgeConnectorLike = {},
  allowLocalhost = true,
  includeActions = true
): TwoWayChannelConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const originRes = normalizeSiteOriginUrl(String(raw.origin || connector?.endpoint || ''), allowLocalhost);
  const origin = originRes.ok ? originRes.origin : String(raw.origin || '').slice(0, 240);
  const connId = sanitizeBridgeConnectorId(String(connector?.id || raw.connectorId || ''), String(connector?.name || ''));
  const readPath = normalizeSitePathOrUrl(String(raw.readPath || ''), origin, '/api/me', allowLocalhost) || '/api/me';
  const writePath = normalizeSitePathOrUrl(String(raw.writePath || ''), origin, '/api/reply', allowLocalhost) || '/api/reply';
  const callbackRaw = String(raw.callbackUrl || '').trim();
  const callbackUrl = callbackRaw
    ? resolveOriginPinnedCallback(callbackRaw, origin, allowLocalhost)
    : origin
      ? `${origin}${writePath.startsWith('/') ? writePath : `/${writePath}`}`
      : '';
  const srcMode = String(raw.manifestSource || 'zero_config');
  const manifestSource: TwoWayChannelConfig['manifestSource'] =
    srcMode === 'webmcp_well_known' || srcMode === 'declarative' ? srcMode : 'zero_config';
  const actions =
    includeActions && Array.isArray(raw.actions)
      ? parseWebMcpManifest({ actions: raw.actions }, origin, allowLocalhost).actions
      : [];

  return {
    enabled: raw.enabled !== false,
    origin,
    readPath,
    writePath,
    callbackUrl,
    webhookPath: `/api/mcp/connectors/${connId}/events/ingest`,
    manifestSource,
    webhookSigningMode: 'hmac_sha256_or_gateway_jwt',
    actions,
    lastPushAt: String(raw.lastPushAt || '').slice(0, 40),
    lastCallbackAt: String(raw.lastCallbackAt || '').slice(0, 40),
  };
}

export function synthesizeWebSiteConnectorSpec(
  input: {
    id?: string;
    name?: string;
    originUrl?: string;
    readPath?: string;
    writePath?: string;
    callbackUrl?: string;
    allowAutonomousAgent?: boolean;
    manifest?: Record<string, unknown>;
    manifestSource?: 'zero_config' | 'webmcp_well_known' | 'declarative';
    allowLocalhost?: boolean;
  } = {}
) {
  const allowLocalhost = input.allowLocalhost !== false;
  const parsedUrl = normalizeSiteOriginUrl(input.originUrl || '', allowLocalhost);
  if (!parsedUrl.ok) {
    throw new Error(parsedUrl.error || 'Valid website URL is required.');
  }
  const parsedManifest = input.manifest ? parseWebMcpManifest(input.manifest, parsedUrl.origin, allowLocalhost) : null;
  const rawName = String(input.name || parsedManifest?.name || '').trim();
  const name = (rawName || parsedUrl.hostname || 'External Site').slice(0, 80);
  const rawId = input.id ? sanitizeBridgeConnectorId(input.id) : sanitizeBridgeConnectorId(`site-${name}`);
  const id = rawId.startsWith('site-') ? rawId : `site-${rawId}`.slice(0, 28);

  const readPath = normalizeSitePathOrUrl(input.readPath || '', parsedUrl.origin, '/api/me', allowLocalhost) || '/api/me';
  const writePath = normalizeSitePathOrUrl(input.writePath || '', parsedUrl.origin, '/api/reply', allowLocalhost) || '/api/reply';
  const resolvedCallback =
    resolveOriginPinnedCallback(input.callbackUrl || parsedManifest?.callbackUrl || '', parsedUrl.origin, allowLocalhost) ||
    `${parsedUrl.origin}${writePath.startsWith('/') ? writePath : `/${writePath}`}`;

  const siteToolSlug =
    id
      .replace(/^site-/, '')
      .replace(/[^a-z0-9]+/gi, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 24) || 'site';

  const actions: WebMcpActionSpec[] =
    parsedManifest && parsedManifest.actions.length > 0
      ? parsedManifest.actions
      : [
          {
            name: `${siteToolSlug}_read`,
            description: `Read authenticated user data from ${name} (${readPath}) using Google SSO gateway token.`,
            access: 'read',
            path: readPath,
            method: 'GET',
            inputSchema: {
              type: 'object',
              properties: {
                query: { type: 'string', description: 'Optional filter or item ID' },
              },
            },
          },
          {
            name: `${siteToolSlug}_reply`,
            description: `Send two-way reply or update action to ${name} (${writePath}) with RFC 8693 audience-pinned token.`,
            access: 'write',
            path: writePath,
            method: 'POST',
            inputSchema: {
              type: 'object',
              properties: {
                message: { type: 'string', description: 'Message or state update payload' },
                data: { type: 'object', description: 'Optional structured fields' },
              },
              required: ['message'],
            },
          },
        ];

  const tools = actions.map(act => ({
    name: act.name,
    description: act.description,
    annotations: {
      readOnlyHint: act.access === 'read',
      destructiveHint: false,
    },
    inputSchema: act.inputSchema,
  }));

  const baseResources = [
    {
      uri: `webmcp://${id}/state`,
      name: `${name} Live State`,
      description: `Latest inbound push state and cached read snapshot from ${parsedUrl.origin}.`,
      mimeType: 'application/json',
    },
    {
      uri: `webmcp://${id}/events`,
      name: `${name} Two-Way Events`,
      description: `Recent inbound webhook notifications and outbound callback audit log for ${name}.`,
      mimeType: 'application/json',
    },
  ];
  const manifestResources = (parsedManifest?.resources || []).filter(
    r => !baseResources.some(b => b.uri === r.uri)
  );
  const resources = [...baseResources, ...manifestResources];

  const gatewayAuthPolicy = normalizeGatewayAuthPolicy(
    {
      credentialMode: 'google_sso_rfc8693',
      allowInteractiveUser: true,
      allowAutonomousAgent: Boolean(input.allowAutonomousAgent),
      targetAudience: parsedUrl.origin,
      delegatedScopes: ['mcp:read', 'mcp:tools'],
    },
    { id, name, endpoint: parsedUrl.origin, transport: 'webmcp_bridge' }
  );

  const twoWayChannel: TwoWayChannelConfig = {
    enabled: true,
    origin: parsedUrl.origin,
    readPath,
    writePath,
    callbackUrl: resolvedCallback,
    webhookPath: `/api/mcp/connectors/${id}/events/ingest`,
    manifestSource: input.manifestSource || (parsedManifest && parsedManifest.actions.length ? 'declarative' : 'zero_config'),
    webhookSigningMode: 'hmac_sha256_or_gateway_jwt',
    actions,
    lastPushAt: '',
    lastCallbackAt: '',
  };

  return {
    id,
    name,
    transport: 'webmcp_bridge' as const,
    endpoint: parsedUrl.origin,
    authMethod: 'google_sso_rfc8693',
    enabled: true,
    builtIn: false,
    enabledRoles: ['coordinator', 'worker'],
    writePolicy: 'ask' as const,
    gatewayAuthPolicy,
    twoWayChannel,
    tools,
    resources,
  };
}

export function normalizeElicitationFields(rawFields: unknown): TwoWayElicitationField[] {
  if (Array.isArray(rawFields)) {
    return rawFields.slice(0, 8).map((rawItem, i: number) => {
      const f = rawItem && typeof rawItem === 'object' ? (rawItem as Record<string, unknown>) : {};
      return {
        key:
          String(f.key || f.name || `field_${i + 1}`)
            .replace(/[^a-zA-Z0-9_.-]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 48) || `field_${i + 1}`,
        label: String(f.label || f.title || f.key || f.name || `Response ${i + 1}`).slice(0, 80),
        type: f.type === 'boolean' || f.type === 'number' ? f.type : 'string',
        required: f.required !== false,
        ...(f.defaultValue !== undefined ? { defaultValue: String(f.defaultValue).slice(0, 120) } : {}),
      };
    });
  }
  const fieldObj = rawFields && typeof rawFields === 'object' ? (rawFields as Record<string, unknown>) : null;
  const schemaProps = fieldObj?.properties && typeof fieldObj.properties === 'object'
    ? (fieldObj.properties as Record<string, unknown>)
    : null;
  if (schemaProps) {
    const reqSet = new Set(Array.isArray(fieldObj?.required) ? fieldObj.required.map(String) : []);
    return Object.entries(schemaProps)
      .slice(0, 8)
      .map(([key, rawProp], idx: number) => {
        const prop = rawProp && typeof rawProp === 'object' ? (rawProp as Record<string, unknown>) : {};
        return {
          key:
            String(key)
              .replace(/[^a-zA-Z0-9_.-]+/g, '_')
              .replace(/^_+|_+$/g, '')
              .slice(0, 48) || `field_${idx + 1}`,
          label: String(prop.title || prop.description || key).slice(0, 80),
          type: prop.type === 'boolean' || prop.type === 'number' || prop.type === 'integer'
            ? (prop.type === 'integer' ? 'number' : prop.type)
            : 'string',
          required: reqSet.size === 0 || reqSet.has(key),
        };
      });
  }
  return [
    {
      key: 'response',
      label: 'Reply / Confirmation',
      type: 'string',
      required: true,
    },
  ];
}

export function normalizeInboundTwoWayEvent(
  connector: BridgeConnectorLike = {},
  rawPayload: Record<string, unknown> = {},
  {
    authVerifiedBy = 'workspace_session',
    nowMs = Date.now(),
    allowLocalhost = true,
  }: { authVerifiedBy?: string; nowMs?: number; allowLocalhost?: boolean } = {}
): { event: TwoWayEventRecord; elicitation: TwoWayElicitationRecord | null } {
  const src: Record<string, unknown> = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
  const elicitObj = src.elicitation && typeof src.elicitation === 'object'
    ? (src.elicitation as Record<string, unknown>)
    : null;
  const connId = sanitizeBridgeConnectorId(String(connector?.id || ''), String(connector?.name || ''));
  const connName = String(connector?.name || connId).slice(0, 80);
  const policy = normalizeGatewayAuthPolicy(connector?.gatewayAuthPolicy, connector);
  const targetAudience = policy.targetAudience || deriveConnectorTargetAudience(connector);
  const createdAt = new Date(nowMs).toISOString();

  const rawKind = String(src.kind || src.method || '').trim().toLowerCase();
  let kind: TwoWayEventKind = 'tool_alert';
  if (rawKind === 'elicitation_request' || rawKind === 'elicitation/create' || elicitObj) {
    kind = 'elicitation_request';
  } else if (rawKind === 'resource_updated' || rawKind === 'notifications/resources/updated') {
    kind = 'resource_updated';
  } else if (rawKind === 'task_completed' || rawKind === 'notifications/tasks/status') {
    kind = 'task_completed';
  }

  const rawTextParts = [
    String(src.summary || src.title || src.message || elicitObj?.message || ''),
    typeof src.data === 'string' ? src.data : src.data ? JSON.stringify(src.data) : '',
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 2400);

  const scan = scanAndSanitizeInboundContent(rawTextParts || `${kind} from ${connName}`, {
    sourceKind: 'web',
    sourceName: `${connName}:${kind}`,
    maxChars: 2400,
  });
  const masq = detectUserMasqueradeSignals(src, typeof src.senderRole === 'string' ? src.senderRole : '');
  const injectionFlagged = Boolean(scan.flagged || masq.masqueradeDetected);
  const injectionReasons = Array.from(
    new Set([
      ...(Array.isArray(scan.reasons) ? scan.reasons : []),
      ...masq.spoofSignals,
    ])
  ).slice(0, 6);

  const cleanSummaryBase = String(src.summary || src.title || src.message || elicitObj?.message || `${kind} received from ${connName}`)
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 220);

  const summary = injectionFlagged
    ? `[Sanitized Inbound Push · Flagged] ${cleanSummaryBase.slice(0, 140)}`
    : cleanSummaryBase;

  const resourceUri = String(src.resourceUri || src.uri || `webmcp://${connId}/state`).slice(0, 180);
  const eventId = `evt_${nowMs.toString(36)}_${randomHexToken(6)}`;

  let elicitation: TwoWayElicitationRecord | null = null;
  if (kind === 'elicitation_request') {
    const rawMsg = String(elicitObj?.message || src.message || src.prompt || `Action needed on ${connName}`).slice(0, 320);
    const channelOrigin = String(connector?.twoWayChannel?.origin || targetAudience || '').trim();
    const rawCb = String(elicitObj?.callbackUrl || src.callbackUrl || connector?.twoWayChannel?.callbackUrl || '').trim();
    let pinnedCb = rawCb ? resolveOriginPinnedCallback(rawCb, channelOrigin, allowLocalhost) : '';
    if (!pinnedCb && /^https?:/i.test(channelOrigin)) {
      pinnedCb = String(connector?.twoWayChannel?.callbackUrl || channelOrigin);
    }

    const reqFields = normalizeElicitationFields(
      elicitObj?.requestedSchema || src.requestedSchema || src.requestedFields || src.fields
    );

    elicitation = {
      elicitationId: String(src.elicitationId || elicitObj?.id || `el_${nowMs.toString(36)}_${randomHexToken(6)}`).slice(0, 64),
      connectorId: connId,
      connectorName: connName,
      targetAudience,
      message: injectionFlagged ? `Review flagged prompt from ${connName}: ${rawMsg.slice(0, 140)}` : rawMsg,
      callbackUrl: pinnedCb,
      requestedFields: reqFields,
      status: 'pending',
      injectionFlagged,
      injectionReasons,
      createdAt,
      expiresAtMs: nowMs + 15 * 60 * 1000,
    };
  }

  const sanitizedPreview = injectionFlagged
    ? String(scan.wrappedText || cleanSummaryBase).slice(0, 400)
    : '';

  const event: TwoWayEventRecord = {
    eventId,
    connectorId: connId,
    connectorName: connName,
    direction: 'inbound',
    kind,
    targetAudience,
    summary,
    resourceUri,
    authVerifiedBy: String(authVerifiedBy || 'workspace_session').slice(0, 48),
    injectionFlagged,
    injectionReasons,
    payload: {
      // Never retain raw untrusted data when prompt injection or role masquerade is flagged (BB-01).
      ...(!injectionFlagged && src.data && typeof src.data === 'object' ? { data: src.data } : {}),
      ...(injectionFlagged && src.data !== undefined ? { dataRedacted: true } : {}),
      ...(elicitation ? { elicitationId: elicitation.elicitationId } : {}),
      ...(injectionFlagged ? { sanitizedPreview } : {}),
    },
    createdAt,
  };

  return { event, elicitation };
}

export function appendBoundedTwoWayEvent(events: TwoWayEventRecord[] = [], nextEvent: TwoWayEventRecord): TwoWayEventRecord[] {
  const list = Array.isArray(events) ? events.slice() : [];
  list.unshift(nextEvent);
  return list.slice(0, MAX_TWO_WAY_EVENTS);
}

export function upsertPendingElicitation(
  elicitations: TwoWayElicitationRecord[] = [],
  nextItem: TwoWayElicitationRecord
): TwoWayElicitationRecord[] {
  const list = Array.isArray(elicitations) ? elicitations.filter(e => e && e.elicitationId !== nextItem.elicitationId) : [];
  list.unshift(nextItem);
  return list.slice(0, MAX_PENDING_ELICITATIONS);
}

export function summarizeTwoWayBridgeOverview(connectors: BridgeConnectorLike[] = [], baseOrigin = '') {
  const list = Array.isArray(connectors) ? connectors : [];
  const originPrefix = String(baseOrigin || '').replace(/\/+$/, '');
  const sites: BridgeSiteOverview[] = [];
  const events: TwoWayEventRecord[] = [];
  const elicitations: TwoWayElicitationRecord[] = [];
  let injectionFlaggedCount = 0;

  for (const c of list) {
    if (!c) continue;
    const chan = c.twoWayChannel ? normalizeTwoWayChannelConfig(c.twoWayChannel, c, true, false) : null;
    const isBridge = c.transport === 'webmcp_bridge' || Boolean(chan?.enabled);
    const connEvents = Array.isArray(c.twoWayEvents) ? c.twoWayEvents : [];
    const connElicits = Array.isArray(c.pendingElicitations) ? c.pendingElicitations : [];

    for (const ev of connEvents) {
      if (ev?.injectionFlagged) injectionFlaggedCount += 1;
      events.push(ev);
    }
    for (const el of connElicits) {
      elicitations.push(el);
    }

    if (isBridge || connEvents.length > 0 || connElicits.length > 0) {
      const webhookPath = chan?.webhookPath || `/api/mcp/connectors/${c.id}/events/ingest`;
      sites.push({
        id: String(c.id || ''),
        name: String(c.name || c.id || ''),
        transport: String(c.transport || 'streamable_http'),
        origin: chan?.origin || String(c.endpoint || ''),
        readPath: chan?.readPath || '/api/me',
        writePath: chan?.writePath || '/api/reply',
        callbackUrl: chan?.callbackUrl || '',
        webhookPath,
        webhookUrl: originPrefix ? `${originPrefix}${webhookPath}` : webhookPath,
        manifestSource: chan?.manifestSource || 'zero_config',
        hasWebhookSecret: Boolean(c.hasWebhookSecret),
        webhookSecretPreview: String(c.webhookSecretPreview || ''),
        targetAudience: String(c.gatewayAuthPolicy?.targetAudience || chan?.origin || ''),
        credentialMode: String(c.gatewayAuthPolicy?.credentialMode || 'google_sso_rfc8693'),
        eventCount: connEvents.length,
        pendingElicitationCount: connElicits.filter((e) => e?.status === 'pending').length,
        lastPushAt: chan?.lastPushAt || '',
        lastCallbackAt: chan?.lastCallbackAt || '',
      });
    }
  }

  events.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  elicitations.sort((a, b) => {
    if (a.status === 'pending' && b.status !== 'pending') return -1;
    if (a.status !== 'pending' && b.status === 'pending') return 1;
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });

  const pendingElicitations = elicitations.filter(e => e.status === 'pending');
  return {
    twoWaySiteCount: sites.length,
    totalConnectorCount: list.length,
    totalEventsCount: events.length,
    pendingElicitationCount: pendingElicitations.length,
    injectionFlaggedCount,
    sites,
    events: events.slice(0, 30),
    elicitations: elicitations.slice(0, 20),
  };
}
