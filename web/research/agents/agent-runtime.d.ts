/**
 * agent-runtime.ts
 *
 * Shared pure-ESM agent runtime & approval helpers used by both:
 *   - server.js (Express local runtime)
 *   - workers/worker-workspace/worker.mjs (Cloudflare Durable Object runtime)
 */
import { extractTrackTags } from '../studio/project-helpers.js';
export { extractTrackTags };
export declare function parseMemoryNotes(rawText: string): {
    cleanText: string;
    notes: string[];
};
export declare function mergeMemoryLines(existing: string, additions: string[], maxChars?: number): string;
export declare function parseWaitTag(rawText: string): {
    cleanText: string;
    waitRequest: {
        question: string;
        options: string[];
        detail: string;
    };
    pendingWait: boolean;
};
export interface ParsedArtifact {
    id: string;
    title: string;
    type: string;
    content: string;
}
export declare function parseArtifacts(rawText: string, idPrefix?: string, { artifactLabel }?: {
    artifactLabel?: string;
}): {
    cleanText: string;
    artifacts: ParsedArtifact[];
};
/**
 * Resolve effective Google Workspace OAuth tokens by merging ephemeral request
 * headers/body tokens over sealed Vault tokens (only when same-origin/internal).
 */
export declare function resolveMergedWorkspaceTokensCore({ request, activePack, seedTokens, resolveVaultedTokensAsync, allowVault, preferTransient, }?: any): Promise<Record<string, string>>;
/**
 * Shared system prompt builder across Express and Cloudflare Worker tutors.
 */
export declare function buildTutorSystemPromptLayoutCore({ instructions, sources, conflicts, preferArtifact, projectMemory, knowledgeGraphContext, threadRole, toolsEnabled, mcpConnectors, activePack, maxSources, maxSourceChars, readDiskSource, priorSourceOrder, }?: any): {
    systemInstruction: string;
    prefixText: string;
    deltaText: string;
    staticPrefixHash: string;
    fullSystemHash: string;
    sourceOrder: any[];
    deduplicatedSourceCount: number;
    prefixBytes: number;
    deltaBytes: number;
};
export declare function buildTutorSystemPromptCore(opts?: any): string;
/**
 * Strip raw tokens, API keys, and headers from checkpoint / serialized toolCtx objects,
 * replacing them with opaque enclave handle markers when present.
 */
export declare function sanitizeCheckpointTokens(value: any, depth?: number): any;
/**
 * Shared verification gate for POST /jobs/:jobId/resolve-tool across Express & Worker.
 */
export declare function validateAndAuthorizeToolApprovalCore({ jobId, expectedApprovalId, body, pendingArgs, pendingToolName, pendingArgDigestSha256, requiresPasskey, requiresEndorsement, requiresDeclassification, passkeyCount, verifyPasskey, pushToken, pushAuthMode, verifyAndConsumePushActionToken, verifySameOrigin, hasOriginOrReferer, }?: any): Promise<{
    ok: boolean;
    status: number;
    body: {
        error: string;
        reason?: undefined;
        expectedArgDigestSha256?: undefined;
        lockedArgDigestSha256?: undefined;
        submittedArgDigestSha256?: undefined;
        blockedByDlp?: undefined;
        dlpTier?: undefined;
        enrollmentRequired?: undefined;
        requiresPasskey?: undefined;
        passkeyRequired?: undefined;
        requiresEndorsement?: undefined;
        requiresDeclassification?: undefined;
        code?: undefined;
        argDigestSha256?: undefined;
    };
    submittedArgDigestSha256?: undefined;
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
} | {
    ok: boolean;
    status: number;
    body: {
        error: string;
        reason: any;
        expectedArgDigestSha256?: undefined;
        lockedArgDigestSha256?: undefined;
        submittedArgDigestSha256?: undefined;
        blockedByDlp?: undefined;
        dlpTier?: undefined;
        enrollmentRequired?: undefined;
        requiresPasskey?: undefined;
        passkeyRequired?: undefined;
        requiresEndorsement?: undefined;
        requiresDeclassification?: undefined;
        code?: undefined;
        argDigestSha256?: undefined;
    };
    submittedArgDigestSha256?: undefined;
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
} | {
    ok: boolean;
    status: number;
    body: {
        reason?: undefined;
        error: string;
        code: string;
        expectedArgDigestSha256: string;
        lockedArgDigestSha256?: undefined;
        submittedArgDigestSha256?: undefined;
        blockedByDlp?: undefined;
        dlpTier?: undefined;
        enrollmentRequired?: undefined;
        requiresPasskey?: undefined;
        passkeyRequired?: undefined;
        requiresEndorsement?: undefined;
        requiresDeclassification?: undefined;
        argDigestSha256?: undefined;
    };
    submittedArgDigestSha256?: undefined;
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
} | {
    ok: boolean;
    status: number;
    body: {
        reason?: undefined;
        expectedArgDigestSha256?: undefined;
        error: string;
        code: string;
        lockedArgDigestSha256: string;
        submittedArgDigestSha256: string;
        blockedByDlp?: undefined;
        dlpTier?: undefined;
        enrollmentRequired?: undefined;
        requiresPasskey?: undefined;
        passkeyRequired?: undefined;
        requiresEndorsement?: undefined;
        requiresDeclassification?: undefined;
        argDigestSha256?: undefined;
    };
    submittedArgDigestSha256?: undefined;
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
} | {
    submittedArgDigestSha256?: undefined;
    ok: boolean;
    status: number;
    body: {
        reason?: undefined;
        expectedArgDigestSha256?: undefined;
        lockedArgDigestSha256?: undefined;
        submittedArgDigestSha256?: undefined;
        error: string;
        blockedByDlp: boolean;
        dlpTier: "clean" | "tier1_block" | "tier2_consent";
        enrollmentRequired?: undefined;
        requiresPasskey?: undefined;
        passkeyRequired?: undefined;
        requiresEndorsement?: undefined;
        requiresDeclassification?: undefined;
        code?: undefined;
        argDigestSha256?: undefined;
    };
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
} | {
    submittedArgDigestSha256?: undefined;
    ok: boolean;
    status: number;
    body: {
        reason?: undefined;
        expectedArgDigestSha256?: undefined;
        lockedArgDigestSha256?: undefined;
        submittedArgDigestSha256?: undefined;
        blockedByDlp?: undefined;
        dlpTier?: undefined;
        error: string;
        requiresPasskey: boolean;
        passkeyRequired: boolean;
        requiresEndorsement: boolean;
        requiresDeclassification: boolean;
        enrollmentRequired: boolean;
        code: string;
        argDigestSha256: string;
    };
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
} | {
    submittedArgDigestSha256?: undefined;
    ok: boolean;
    status: number;
    body: {
        reason?: undefined;
        expectedArgDigestSha256?: undefined;
        lockedArgDigestSha256?: undefined;
        submittedArgDigestSha256?: undefined;
        blockedByDlp?: undefined;
        dlpTier?: undefined;
        enrollmentRequired?: undefined;
        error: string;
        requiresPasskey: boolean;
        passkeyRequired: boolean;
        requiresEndorsement: boolean;
        requiresDeclassification: boolean;
        code?: undefined;
        argDigestSha256?: undefined;
    };
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
} | {
    submittedArgDigestSha256?: undefined;
    ok: boolean;
    status: any;
    body: {
        reason?: undefined;
        expectedArgDigestSha256?: undefined;
        lockedArgDigestSha256?: undefined;
        submittedArgDigestSha256?: undefined;
        blockedByDlp?: undefined;
        dlpTier?: undefined;
        enrollmentRequired?: undefined;
        error: any;
        requiresPasskey: boolean;
        passkeyRequired: boolean;
        requiresEndorsement: boolean;
        requiresDeclassification: boolean;
        code: any;
        argDigestSha256: string;
    };
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
} | {
    status?: undefined;
    body?: undefined;
    ok: boolean;
    approvalId: string;
    approved: boolean;
    verifiedByPushToken: boolean;
    submittedArgDigestSha256: string;
    requiresEndorsement: boolean;
    requiresDeclassification: boolean;
}>;
export declare function buildApprovalResolvedEvent({ jobId, approvalId, threadId, approved, status, }?: any): {
    type: string;
    jobId: string;
    approvalId: string;
    threadId: string;
    approved: boolean;
    status: any;
};
export declare function buildWorkerWaitClarification({ pendingAction, targetNodeId }?: any): {
    kind: string;
    question: string;
    detail: any;
    options: string[];
    modelNodeId: any;
    resolvedAnswer: string;
    pendingToolAction: any;
};
export declare function buildApprovalNotificationPayload({ threadId, jobId, runId, pendingAction, approval, resolveUrl, }?: any): {
    kind: string;
    threadId: any;
    title: string;
    body: any;
    extraPush: {
        jobId: any;
        approvalId: any;
        runId: any;
        toolName: any;
        summary: any;
        pendingToolAction: any;
        approval: any;
        resolveUrl: any;
    };
};
//# sourceMappingURL=agent-runtime.d.ts.map