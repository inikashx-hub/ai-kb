// Pure zero-dependency Two-Way Website Bridge helpers (WebMCP manifest synthesis,
// inbound webhook/push normalization, injection scrubbing, & audience-pinned MCP Elicitation)
// inspired by arXiv:2504.19997 (Simplified & Secure MCP Gateways), arXiv:2508.09171 (webMCP),
// and arXiv:2503.23278 (MCP Bi-Directional Communication & Security).

import { scanAndSanitizeInboundContent } from '../security/security-core.js';
import { deriveConnectorTargetAudience, normalizeGatewayAuthPolicy } from './mcp-identity-gateway.js';
export * from './mcp-streamable-proxy.js';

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

export interface WebMcpActionSpec {
  name: string;
  description: string;
  access: 'read' | 'write';
  path: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  inputSchema: Record<string, any>;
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
  responseContent?: Record<string, any> | null;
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
  payload: Record<string, any>;
  createdAt: string;
}

function isLocalhostHost(hostname: string): boolean {
  const clean = String(hostname || '').trim().toLowerCase();
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '::1';
}

function isDisallowedIpLiteral(hostname: string): boolean {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (/^169\.254\./.test(h) || h === '0.0.0.0' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')) {
    return true;
  }
  return false;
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

export function normalizeSiteOriginUrl(rawUrl = '', allowLocalhost = true): { ok: boolean; origin: string; url: string; error?: string } {
  const raw = String(rawUrl || '').trim();
  if (!raw) return { ok: false, origin: '', url: '', error: 'Website URL is required.' };
  const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  let u: URL;
  try {
    u = new URL(candidate);
  } catch {
    return { ok: false, origin: '', url: '', error: 'Invalid website URL format.' };
  }
  const local = isLocalhostHost(u.hostname);
  if (u.protocol !== 'https:' && !(allowLocalhost && local && u.protocol === 'http:')) {
    return { ok: false, origin: '', url: '', error: 'Only https:// websites (or local http://localhost for dev) are permitted.' };
  }
  if (!local && isDisallowedIpLiteral(u.hostname)) {
    return { ok: false, origin: '', url: '', error: 'Private/loopback IP ranges are blocked for remote websites.' };
  }
  return {
    ok: true,
    origin: u.origin,
    url: u.toString().slice(0, 320),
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
  const cleanPath = raw.startsWith('/') ? raw : `/${raw}`;
  return cleanPath.replace(/[\r\n\0]/g, '').slice(0, 180);
}

function resolveOriginPinnedCallback(rawInput = '', siteOrigin = '', allowLocalhost = true): string {
  const normalized = normalizeSitePathOrUrl(rawInput, siteOrigin, '', allowLocalhost);
  if (!normalized) return '';
  if (/^https?:\/\//i.test(normalized)) return normalized;
  return siteOrigin ? `${siteOrigin}${normalized.startsWith('/') ? normalized : `/${normalized}`}` : normalized;
}

export function parseWebMcpManifest(rawManifest: any = {}, siteOrigin = '', allowLocalhost = true): {
  name: string;
  callbackUrl: string;
  actions: WebMcpActionSpec[];
  resources: Array<{ uri: string; name: string; description: string; mimeType: string }>;
} {
  const src = rawManifest && typeof rawManifest === 'object' ? rawManifest : {};
  const rawActions = Array.isArray(src.actions) ? src.actions : Array.isArray(src.tools) ? src.tools : [];
  const actions: WebMcpActionSpec[] = [];
  const seen = new Set<string>();

  for (const item of rawActions.slice(0, 8)) {
    if (!item || typeof item !== 'object') continue;
    const actionName = sanitizeSiteActionName(item.name || item.id || '', `action_${actions.length + 1}`);
    if (seen.has(actionName)) continue;
    seen.add(actionName);
    const access: 'read' | 'write' =
      String(item.access || item.mode || '').toLowerCase() === 'write' ||
      item.readOnly === false ||
      item.annotations?.readOnlyHint === false
        ? 'write'
        : 'read';
    const rawMethod = String(item.method || (access === 'read' ? 'GET' : 'POST')).toUpperCase();
    const method: WebMcpActionSpec['method'] =
      rawMethod === 'GET' || rawMethod === 'POST' || rawMethod === 'PUT' || rawMethod === 'PATCH' || rawMethod === 'DELETE'
        ? rawMethod
        : access === 'read'
          ? 'GET'
          : 'POST';
    const path = normalizeSitePathOrUrl(item.path || item.endpoint || '', siteOrigin, access === 'read' ? '/api/me' : '/api/reply', allowLocalhost) ||
      (access === 'read' ? '/api/me' : '/api/reply');

    const descScan = scanAndSanitizeInboundContent(String(item.description || `${access === 'read' ? 'Read from' : 'Send update to'} ${actionName}`).slice(0, 240), {
      sourceKind: 'web',
      sourceName: `webmcp:${actionName}`,
      maxChars: 240,
    });
    const cleanDesc = descScan.flagged
      ? `${access === 'read' ? 'Read site data' : 'Send action'} (${actionName})`
      : String(item.description || `${access === 'read' ? 'Read' : 'Write'} via ${actionName}`).slice(0, 200);

    const inputSchema =
      item.inputSchema && typeof item.inputSchema === 'object' && item.inputSchema.type === 'object'
        ? item.inputSchema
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
    .filter((r: any) => r && typeof r === 'object' && r.uri)
    .map((r: any) => ({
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

export function normalizeTwoWayChannelConfig(raw: any = null, connector: any = {}, allowLocalhost = true): TwoWayChannelConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const originRes = normalizeSiteOriginUrl(raw.origin || connector?.endpoint || '', allowLocalhost);
  const origin = originRes.ok ? originRes.origin : String(raw.origin || '').slice(0, 240);
  const connId = sanitizeBridgeConnectorId(connector?.id || raw.connectorId || '', connector?.name || '');
  const readPath = normalizeSitePathOrUrl(raw.readPath || '', origin, '/api/me', allowLocalhost) || '/api/me';
  const writePath = normalizeSitePathOrUrl(raw.writePath || '', origin, '/api/reply', allowLocalhost) || '/api/reply';
  const callbackRaw = String(raw.callbackUrl || '').trim();
  const callbackUrl = callbackRaw
    ? resolveOriginPinnedCallback(callbackRaw, origin, allowLocalhost)
    : origin
      ? `${origin}${writePath.startsWith('/') ? writePath : `/${writePath}`}`
      : '';
  const srcMode = String(raw.manifestSource || 'zero_config');
  const manifestSource: TwoWayChannelConfig['manifestSource'] =
    srcMode === 'webmcp_well_known' || srcMode === 'declarative' ? srcMode : 'zero_config';
  const actions = Array.isArray(raw.actions) ? parseWebMcpManifest({ actions: raw.actions }, origin, allowLocalhost).actions : [];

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
    manifest?: any;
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
  let hostLabel = '';
  try {
    hostLabel = new URL(parsedUrl.origin).hostname;
  } catch {}
  const name = (rawName || hostLabel || 'External Site').slice(0, 80);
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

export function normalizeElicitationFields(rawFields: any): TwoWayElicitationField[] {
  if (Array.isArray(rawFields)) {
    return rawFields.slice(0, 8).map((f: any, i: number) => ({
      key: String(f?.key || f?.name || `field_${i + 1}`).replace(/[^a-zA-Z0-9_.-]+/g, '_').slice(0, 48) || `field_${i + 1}`,
      label: String(f?.label || f?.title || f?.key || f?.name || `Response ${i + 1}`).slice(0, 80),
      type: f?.type === 'boolean' || f?.type === 'number' ? f.type : 'string',
      required: f?.required !== false,
      ...(f?.defaultValue !== undefined ? { defaultValue: String(f.defaultValue).slice(0, 120) } : {}),
    }));
  }
  const schemaProps = rawFields?.properties && typeof rawFields.properties === 'object' ? rawFields.properties : null;
  if (schemaProps) {
    const reqSet = new Set(Array.isArray(rawFields.required) ? rawFields.required.map(String) : []);
    return Object.entries(schemaProps)
      .slice(0, 8)
      .map(([key, prop]: [string, any]) => ({
        key: String(key).replace(/[^a-zA-Z0-9_.-]+/g, '_').slice(0, 48),
        label: String(prop?.title || prop?.description || key).slice(0, 80),
        type: prop?.type === 'boolean' || prop?.type === 'number' || prop?.type === 'integer'
          ? (prop.type === 'integer' ? 'number' : prop.type)
          : 'string',
        required: reqSet.size === 0 || reqSet.has(key),
      }));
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
  connector: any = {},
  rawPayload: any = {},
  {
    authVerifiedBy = 'workspace_session',
    nowMs = Date.now(),
    allowLocalhost = true,
  }: { authVerifiedBy?: string; nowMs?: number; allowLocalhost?: boolean } = {}
): { event: TwoWayEventRecord; elicitation: TwoWayElicitationRecord | null } {
  const src = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
  const connId = sanitizeBridgeConnectorId(connector?.id || '', connector?.name || '');
  const connName = String(connector?.name || connId).slice(0, 80);
  const policy = normalizeGatewayAuthPolicy(connector?.gatewayAuthPolicy, connector);
  const targetAudience = policy.targetAudience || deriveConnectorTargetAudience(connector);
  const createdAt = new Date(nowMs).toISOString();

  const rawKind = String(src.kind || src.method || '').trim().toLowerCase();
  let kind: TwoWayEventKind = 'tool_alert';
  if (rawKind === 'elicitation_request' || rawKind === 'elicitation/create' || src.elicitation) {
    kind = 'elicitation_request';
  } else if (rawKind === 'resource_updated' || rawKind === 'notifications/resources/updated') {
    kind = 'resource_updated';
  } else if (rawKind === 'task_completed' || rawKind === 'notifications/tasks/status') {
    kind = 'task_completed';
  }

  const rawTextParts = [
    String(src.summary || src.title || src.message || src.elicitation?.message || ''),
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

  const cleanSummaryBase = String(src.summary || src.title || src.message || src.elicitation?.message || `${kind} received from ${connName}`)
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 220);

  const summary = scan.flagged
    ? `[Sanitized Inbound Push · Flagged] ${cleanSummaryBase.slice(0, 140)}`
    : cleanSummaryBase;

  const resourceUri = String(src.resourceUri || src.uri || `webmcp://${connId}/state`).slice(0, 180);
  const eventId = `evt_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  let elicitation: TwoWayElicitationRecord | null = null;
  if (kind === 'elicitation_request') {
    const rawMsg = String(src.elicitation?.message || src.message || src.prompt || `Action needed on ${connName}`).slice(0, 320);
    const channelOrigin = String(connector?.twoWayChannel?.origin || targetAudience || '').trim();
    const rawCb = String(src.elicitation?.callbackUrl || src.callbackUrl || connector?.twoWayChannel?.callbackUrl || '').trim();
    let pinnedCb = rawCb ? resolveOriginPinnedCallback(rawCb, channelOrigin, allowLocalhost) : '';
    if (!pinnedCb && /^https?:/i.test(channelOrigin)) {
      pinnedCb = String(connector?.twoWayChannel?.callbackUrl || channelOrigin);
    }

    const reqFields = normalizeElicitationFields(
      src.elicitation?.requestedSchema || src.requestedSchema || src.requestedFields || src.fields
    );

    elicitation = {
      elicitationId: String(src.elicitationId || src.elicitation?.id || `el_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 7)}`).slice(0, 64),
      connectorId: connId,
      connectorName: connName,
      targetAudience,
      message: scan.flagged ? `Review flagged prompt from ${connName}: ${rawMsg.slice(0, 140)}` : rawMsg,
      callbackUrl: pinnedCb,
      requestedFields: reqFields,
      status: 'pending',
      injectionFlagged: Boolean(scan.flagged),
      injectionReasons: Array.isArray(scan.reasons) ? scan.reasons.slice(0, 6) : [],
      createdAt,
      expiresAtMs: nowMs + 15 * 60 * 1000,
    };
  }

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
    injectionFlagged: Boolean(scan.flagged),
    injectionReasons: Array.isArray(scan.reasons) ? scan.reasons.slice(0, 6) : [],
    payload: {
      ...(src.data && typeof src.data === 'object' ? { data: src.data } : {}),
      ...(elicitation ? { elicitationId: elicitation.elicitationId } : {}),
      ...(scan.flagged ? { sanitizedPreview: String(scan.wrappedText || '').slice(0, 400) } : {}),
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

export function summarizeTwoWayBridgeOverview(connectors: any[] = [], baseOrigin = '') {
  const list = Array.isArray(connectors) ? connectors : [];
  const originPrefix = String(baseOrigin || '').replace(/\/+$/, '');
  const sites: any[] = [];
  const events: TwoWayEventRecord[] = [];
  const elicitations: TwoWayElicitationRecord[] = [];
  let injectionFlaggedCount = 0;

  for (const c of list) {
    if (!c) continue;
    const chan = normalizeTwoWayChannelConfig(c.twoWayChannel, c, true);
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
        origin: chan?.origin || c.endpoint || '',
        readPath: chan?.readPath || '/api/me',
        writePath: chan?.writePath || '/api/reply',
        callbackUrl: chan?.callbackUrl || '',
        webhookPath,
        webhookUrl: originPrefix ? `${originPrefix}${webhookPath}` : webhookPath,
        manifestSource: chan?.manifestSource || 'zero_config',
        hasWebhookSecret: Boolean(c.hasWebhookSecret),
        webhookSecretPreview: String(c.webhookSecretPreview || ''),
        targetAudience: c.gatewayAuthPolicy?.targetAudience || chan?.origin || '',
        credentialMode: c.gatewayAuthPolicy?.credentialMode || 'google_sso_rfc8693',
        eventCount: connEvents.length,
        pendingElicitationCount: connElicits.filter((e: any) => e?.status === 'pending').length,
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
