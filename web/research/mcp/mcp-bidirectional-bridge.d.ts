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
export declare const TWO_WAY_EVENT_KINDS: readonly ['resource_updated', 'tool_alert', 'elicitation_request', 'task_completed', 'outbound_callback'];
export type TwoWayEventKind = (typeof TWO_WAY_EVENT_KINDS)[number];
export declare const TWO_WAY_ELICITATION_ACTIONS: readonly ['accept', 'decline', 'cancel'];
export type TwoWayElicitationAction = (typeof TWO_WAY_ELICITATION_ACTIONS)[number];
export declare const MAX_TWO_WAY_EVENTS = 25;
export declare const MAX_PENDING_ELICITATIONS = 12;
export declare const USER_MASQUERADE_PATTERNS: RegExp[];
export declare function detectUserMasqueradeSignals(payload: unknown, claimedSenderRole?: string): {
    masqueradeDetected: boolean;
    spoofSignals: string[];
};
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
export declare function sanitizeBridgeConnectorId(rawId?: string, fallbackName?: string): string;
export declare function sanitizeSiteActionName(raw?: string, fallback?: string): string;
export declare function normalizeSiteOriginUrl(rawUrl?: string, allowLocalhost?: boolean): {
    ok: boolean;
    origin: string;
    url: string;
    hostname: string;
    error?: string;
};
export declare function normalizeSitePathOrUrl(rawInput?: string, siteOrigin?: string, fallbackPath?: string, allowLocalhost?: boolean): string;
export declare function parseWebMcpManifest(rawManifest?: Record<string, unknown>, siteOrigin?: string, allowLocalhost?: boolean): {
    name: string;
    callbackUrl: string;
    actions: WebMcpActionSpec[];
    resources: Array<{
        uri: string;
        name: string;
        description: string;
        mimeType: string;
    }>;
};
export declare function normalizeTwoWayChannelConfig(raw?: Record<string, unknown> | null, connector?: BridgeConnectorLike, allowLocalhost?: boolean, includeActions?: boolean): TwoWayChannelConfig | null;
export declare function synthesizeWebSiteConnectorSpec(input?: {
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
}): {
    id: string;
    name: string;
    transport: 'webmcp_bridge';
    endpoint: string;
    authMethod: string;
    enabled: boolean;
    builtIn: boolean;
    enabledRoles: string[];
    writePolicy: 'ask';
    gatewayAuthPolicy: import("./mcp-identity-gateway.js").GatewayAuthPolicy;
    twoWayChannel: TwoWayChannelConfig;
    tools: {
        name: string;
        description: string;
        annotations: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
        };
        inputSchema: Record<string, unknown>;
    }[];
    resources: {
        uri: string;
        name: string;
        description: string;
        mimeType: string;
    }[];
};
export declare function normalizeElicitationFields(rawFields: unknown): TwoWayElicitationField[];
export declare function normalizeInboundTwoWayEvent(connector?: BridgeConnectorLike, rawPayload?: Record<string, unknown>, { authVerifiedBy, nowMs, allowLocalhost, }?: {
    authVerifiedBy?: string;
    nowMs?: number;
    allowLocalhost?: boolean;
}): {
    event: TwoWayEventRecord;
    elicitation: TwoWayElicitationRecord | null;
};
export declare function appendBoundedTwoWayEvent(events: TwoWayEventRecord[] | undefined, nextEvent: TwoWayEventRecord): TwoWayEventRecord[];
export declare function upsertPendingElicitation(elicitations: TwoWayElicitationRecord[] | undefined, nextItem: TwoWayElicitationRecord): TwoWayElicitationRecord[];
export declare function summarizeTwoWayBridgeOverview(connectors?: BridgeConnectorLike[], baseOrigin?: string): {
    twoWaySiteCount: number;
    totalConnectorCount: number;
    totalEventsCount: number;
    pendingElicitationCount: number;
    injectionFlaggedCount: number;
    sites: BridgeSiteOverview[];
    events: TwoWayEventRecord[];
    elicitations: TwoWayElicitationRecord[];
};
//# sourceMappingURL=mcp-bidirectional-bridge.d.ts.map