/**
 * RFC 8291 Web Push encryption + VAPID JWT signing, async Outbox queue,
 * follow-up timers, companion node leases, and scoped push approval action tokens.
 */
export declare function generateVapidKeyPair(): Promise<{
    publicKey: string;
    privateKeyJwk: JsonWebKey;
    privateKey: string;
}>;
export declare function importVapidPrivateKey(privateKeyB64U: string, publicKeyB64U: string): Promise<CryptoKey>;
export declare function buildVapidAuthHeader({ endpoint, subject, publicKey, privateKey, ttlSec, nowSec, }: {
    endpoint: string;
    subject?: string;
    publicKey: string;
    privateKey: string;
    ttlSec?: number;
    nowSec?: number;
}): Promise<string>;
export declare function encryptWebPushPayload(subscription: any, payloadInput: any): Promise<Uint8Array>;
export declare const DEFAULT_OUTBOX_LIMIT = 50;
export declare function normalizeOutboxItem(raw?: any, nowIso?: string): {
    id: string;
    kind: string;
    title: string;
    summary: string;
    threadId: string;
    jobId: string;
    routineId: string;
    sessionId: string;
    runId: string;
    url: string;
    contentPreview: string;
    artifacts: any;
    status: string;
    priority: string;
    createdAt: string;
    readAt: string | null;
};
export declare function filterActiveOutboxItems(items?: any[], statusFilter?: string): {
    id: string;
    kind: string;
    title: string;
    summary: string;
    threadId: string;
    jobId: string;
    routineId: string;
    sessionId: string;
    runId: string;
    url: string;
    contentPreview: string;
    artifacts: any;
    status: string;
    priority: string;
    createdAt: string;
    readAt: string | null;
}[];
export declare function buildOutboxDigestSummary(items?: any[]): {
    count: number;
    text: string;
    titles: string[];
};
export declare const DEFAULT_FOLLOWUP_DELAY_MIN = 60;
export declare const MAX_FOLLOWUP_DELAY_MIN: number;
export declare function normalizeFollowupItem(raw?: any, nowMs?: number): {
    id: string;
    threadId: string;
    targetRole: string;
    dueAtMs: number;
    prompt: string;
    reason: string;
    status: string;
    createdAt: string;
};
export declare function isFollowupDue(followup: any, nowMs?: number): boolean;
export declare const LOCAL_NODE_DEFAULT_LEASE_MS: number;
export declare const LOCAL_NODE_ALLOWED_PLATFORMS: string[];
export declare const LOCAL_NODE_COMMAND_ALLOWLIST: Set<string>;
export declare function createLocalNodeLease({ nodeId, nodeName, platform, capabilities, nowMs, leaseMs, }?: {
    nodeId?: string;
    nodeName?: string;
    platform?: string;
    capabilities?: string[];
    nowMs?: number;
    leaseMs?: number;
}): {
    nodeId: string;
    nodeName: string;
    platform: string;
    status: string;
    capabilities: string[];
    leaseExpiresAtMs: number;
    pairedAt: string;
    lastHeartbeatAt: string;
    leaseDurationMs: number;
};
export declare function evaluateLocalNodeLease(nodeState: any, nowMs?: number): {
    valid: boolean;
    status: string;
    remainingMs: number;
    reason: string;
};
export declare function validateLocalNodeCommand(commandInput?: string, _opts?: {
    allowDangerous?: boolean;
}): {
    safe: boolean;
    allowed: boolean;
    binary: string;
    requiresApproval: boolean;
    reason: string;
    isDangerous?: undefined;
} | {
    safe: boolean;
    allowed: boolean;
    binary: string;
    requiresApproval: boolean;
    isDangerous: boolean;
    reason: string;
};
export declare const DEFAULT_PUSH_ACTION_TTL_MS: number;
export declare function createPushActionToken(payload: any | undefined, secretInput: string | Uint8Array, ttlMs?: number, nowMs?: number): Promise<string>;
export declare function verifyPushActionToken(token: string, secretInput: string | Uint8Array, { expectedJobId, expectedApprovalId, nowMs }?: {
    expectedJobId?: string;
    expectedApprovalId?: string;
    nowMs?: number;
}): Promise<{
    ok: true;
    payload: any;
} | {
    ok: false;
    reason: string;
}>;
export declare function doesApprovalRequireInput(pendingAction?: any, approval?: any): boolean;
export declare function buildApprovalPushPayload({ title, body, jobId, approvalId, runId, threadId, toolName, summary, pendingToolAction, approval, actionToken, resolveUrl, defaultUrl, }?: any): {
    title: string;
    body: string;
    kind: string;
    threadId: string;
    jobId: string;
    approvalId: string;
    runId: string;
    toolName: string;
    requiresInput: boolean;
    url: string;
    resolveUrl: string;
    choiceOptions?: any;
    previewDiffSummary?: string | undefined;
    argDigestSha256?: string | undefined;
    commitDigestSha256?: string | undefined;
    actionToken?: string | undefined;
    actions: any[];
};
//# sourceMappingURL=duet-push.d.ts.map