/**
 * agent-runtime.ts
 *
 * Shared pure-ESM agent runtime & approval helpers used by both:
 *   - server.js (Express local runtime)
 *   - workers/worker-workspace/worker.mjs (Cloudflare Durable Object runtime)
 */
import { extractTrackTags } from '../studio/project-helpers.js';
export { extractTrackTags };
type UnknownRecord = Record<string, unknown>;
interface McpConnectorLike {
    id?: string;
    name?: string;
    enabled?: boolean;
    transport?: string;
    tools?: Array<{
        name?: string;
        [key: string]: unknown;
    }>;
    [key: string]: unknown;
}
interface PromptSourceLike {
    citeKey?: string;
    title?: string;
    relPath?: string;
    text?: string;
    [key: string]: unknown;
}
interface PendingActionLike {
    kind?: string;
    category?: string;
    checkpointKind?: string;
    checkpointEnvelope?: unknown;
    requestedSchema?: unknown;
    requestedFields?: unknown;
    question?: string;
    choiceQuestion?: string;
    choiceOptions?: PreferenceChoiceOption[];
    detail?: string;
    summary?: string;
    rawToolName?: string;
    toolName?: string;
    serverName?: string;
    approvalId?: string;
    runId?: string;
    externalStateEpoch?: string;
    progentReauth?: boolean;
    previewReceipt?: {
        receiptId?: string;
        runId?: string;
        argDigestSha256?: string;
        approvalBindingDigestSha256?: string;
        effectClasses?: string[];
        primaryRisk?: string;
        requiresPasskey?: boolean;
        hardBlocked?: boolean;
        externalStateEpoch?: string;
        commitDigestSha256?: string;
        diffSummary?: string;
        verdicts?: {
            camel?: {
                tainted?: boolean;
                hasHandles?: boolean;
                handles?: string[];
            };
            fides?: {
                decision?: string;
                requiresEndorsement?: boolean;
                requiresDeclassification?: boolean;
            };
            progent?: {
                violationKind?: string;
                policyDigest?: string;
                [key: string]: unknown;
            };
            dlp?: unknown;
            financial?: {
                decision?: string;
                amountCents?: number;
                currency?: string;
                merchantOrigin?: string;
            };
            libos?: unknown;
            standing?: {
                eligible?: boolean;
            };
        };
        [key: string]: unknown;
    } | null;
    [key: string]: unknown;
}
export declare function parseMemoryNotes(rawText: string): {
    cleanText: string;
    notes: string[];
};
export declare function mergeMemoryLines(existing: string, additions: string[], maxChars?: number): string;
export declare function parseWaitTag(rawText: string): {
    cleanText: string;
    waitRequest: null;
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
export declare function resolveMergedWorkspaceTokensCore({ request, activePack, seedTokens, resolveVaultedTokensAsync, allowVault, preferTransient, }?: {
    request?: unknown;
    activePack?: {
        id?: string;
        workspaceSlots?: unknown;
        [key: string]: unknown;
    } | null;
    seedTokens?: Record<string, string> | null;
    resolveVaultedTokensAsync?: ((ctx: {
        packId?: string;
        slotDefs?: unknown;
    }) => Promise<Record<string, string>>) | null;
    allowVault?: boolean;
    preferTransient?: boolean;
}): Promise<Record<string, string>>;
/**
 * Shared system prompt builder across Express and Cloudflare Worker tutors.
 */
export declare function buildTutorSystemPromptLayoutCore({ instructions, sources, conflicts, preferArtifact, visualArtifacts, projectMemory, knowledgeGraphContext, threadRole, toolsEnabled, mcpConnectors, activePack, maxSources, maxSourceChars, readDiskSource, priorSourceOrder, standingRulesPrompt, securityPolicyParts, trustedPolicyParts, untrustedDynamicSections, codingSessionContext, repoRulesContext, planMode, socraticFrictionContext, maxTotalChars, untrustedDynamicMaxChars, }?: {
    instructions?: string;
    sources?: PromptSourceLike[];
    conflicts?: Array<{
        recencyNote?: string;
        [key: string]: unknown;
    }>;
    preferArtifact?: boolean;
    visualArtifacts?: boolean;
    projectMemory?: string;
    knowledgeGraphContext?: string;
    threadRole?: string;
    toolsEnabled?: boolean;
    mcpConnectors?: McpConnectorLike[];
    activePack?: {
        id?: string;
        name?: string;
        persona?: Record<string, string | undefined>;
        [key: string]: unknown;
    } | null;
    maxSources?: number;
    maxSourceChars?: number;
    readDiskSource?: ((relPath: string) => string) | null;
    priorSourceOrder?: string[];
    standingRulesPrompt?: string;
    securityPolicyParts?: string[];
    trustedPolicyParts?: string[];
    untrustedDynamicSections?: Array<{
        heading: string;
        body: string;
    }>;
    codingSessionContext?: string;
    repoRulesContext?: string;
    planMode?: boolean;
    socraticFrictionContext?: string;
    maxTotalChars?: number;
    untrustedDynamicMaxChars?: number;
}): {
    systemInstruction: string;
    prefixText: string;
    deltaText: string;
    staticPrefixHash: string;
    fullSystemHash: string;
    deduplicatedSourceCount: number;
    prefixBytes: number;
    deltaBytes: number;
    comaPartition: {
        isolated: boolean;
        policyFloorProtected: boolean;
        truncatedDynamicChars: number;
        budgets: unknown;
    };
    sourceOrder: string[];
} | {
    systemInstruction: string;
    prefixText: string;
    deltaText: string;
    staticPrefixHash: string;
    fullSystemHash: string;
    deduplicatedSourceCount: number;
    prefixBytes: number;
    deltaBytes: number;
    comaPartition: {
        isolated: boolean;
        policyFloorProtected: boolean;
        truncatedDynamicChars: number;
        budgets: {
            policyFloorProtected: boolean;
            maxTotalChars: number;
            trustedPolicyChars: number;
            trustedWorkspaceChars: number;
            untrustedDynamicChars: number;
            untrustedDynamicMaxChars: number;
        };
    };
    sourceOrder: any[];
};
export declare function buildTutorSystemPromptCore(opts?: Parameters<typeof buildTutorSystemPromptLayoutCore>[0]): string;
/**
 * Strip raw tokens, API keys, and headers from checkpoint / serialized toolCtx objects,
 * replacing them with opaque enclave handle markers when present.
 */
export declare function sanitizeCheckpointTokens(value: unknown, depth?: number): unknown;
export declare function computeExternalStateEpoch({ wsRevision, kgSnapshotSeq, taintDigest, scheduleUpdatedAt, ifcEventCount, extraDigest, }?: {
    wsRevision?: string | number;
    kgSnapshotSeq?: number;
    taintDigest?: string;
    scheduleUpdatedAt?: string | number;
    ifcEventCount?: number;
    extraDigest?: string;
}): string;
export declare function verifyApprovalStateFreshness({ pendingEpoch, currentEpoch, isReadOnly, confirmStaleState, }?: {
    pendingEpoch?: string;
    currentEpoch?: string;
    isReadOnly?: boolean;
    confirmStaleState?: boolean;
}): {
    fresh: boolean;
    stale: boolean;
    status: number;
    code: string;
    reason: string;
    pendingEpoch: string;
    currentEpoch: string;
};
export interface PreferenceChoiceOption {
    id: string;
    label: string;
    description: string;
    argsPatch: UnknownRecord;
    isDefault?: boolean;
}
export declare function detectPreferenceAmbiguityFork({ toolName, args, meta, }?: {
    toolName?: string;
    args?: unknown;
    meta?: unknown;
}): {
    ambiguous: boolean;
    kind: string;
    question: string;
    detail: string;
    options: PreferenceChoiceOption[];
};
export declare function resolvePreferenceChoiceSelection({ body, pendingAction, pendingArgs, }?: {
    body?: UnknownRecord;
    pendingAction?: PendingActionLike;
    pendingArgs?: UnknownRecord;
}): {
    choiceApplied: boolean;
    invalidChoice: boolean;
    invalidChoiceId?: string | undefined;
    selectedOption: null;
    resolvedArgs: {};
} | {
    choiceApplied: boolean;
    selectedOption: PreferenceChoiceOption;
    resolvedArgs: UnknownRecord;
};
/**
 * Shared verification gate for POST /jobs/:jobId/resolve-tool across Express & Worker.
 */
export declare function validateAndAuthorizeToolApprovalCore({ jobId, runId, expectedApprovalId, body, pendingAction, pendingArgs, pendingToolName, pendingArgDigestSha256, pendingPreviewReceipt, pendingExternalStateEpoch, currentExternalStateEpoch, isReadOnlyAction, requiresPasskey, requiresEndorsement, requiresDeclassification, passkeyCount, verifyPasskey, pushToken, pushAuthMode, verifyAndConsumePushActionToken, verifySameOrigin, hasOriginOrReferer, reevaluatePolicy, requirePolicyReevaluation, }?: {
    jobId?: string;
    runId?: string;
    expectedApprovalId?: string;
    body?: UnknownRecord;
    pendingAction?: PendingActionLike | null;
    pendingArgs?: UnknownRecord;
    pendingToolName?: string;
    pendingArgDigestSha256?: string;
    pendingPreviewReceipt?: PendingActionLike['previewReceipt'];
    pendingExternalStateEpoch?: string;
    currentExternalStateEpoch?: string;
    isReadOnlyAction?: boolean;
    requiresPasskey?: boolean;
    requiresEndorsement?: boolean;
    requiresDeclassification?: boolean;
    passkeyCount?: number;
    verifyPasskey?: ((assertion: unknown, ctx: UnknownRecord) => Promise<{
        ok?: boolean;
        status?: number;
        error?: string;
        code?: string;
    } | null>) | null;
    pushToken?: string;
    pushAuthMode?: string;
    verifyAndConsumePushActionToken?: ((token: string, ctx: UnknownRecord) => Promise<{
        ok?: boolean;
        reason?: string;
    } | null>) | null;
    verifySameOrigin?: (() => {
        ok?: boolean;
    } | null) | null;
    hasOriginOrReferer?: boolean;
    reevaluatePolicy?: ((ctx: {
        toolName: string;
        args: unknown;
        originalArgs: unknown;
        choiceApplied: boolean;
        confirmEditedArgs: boolean;
    }) => Promise<{
        hardBlocked?: boolean;
        blocked?: boolean;
        denied?: boolean;
        reason?: string;
        requiresPasskey?: boolean;
        requiresEndorsement?: boolean;
        requiresDeclassification?: boolean;
        policy?: UnknownRecord;
        capabilityFlow?: UnknownRecord | null;
        dlp?: UnknownRecord | null;
        finGuard?: UnknownRecord | null;
        libosAdmission?: UnknownRecord | null;
        standingEligible?: boolean;
    } | null> | {
        hardBlocked?: boolean;
        blocked?: boolean;
        denied?: boolean;
        reason?: string;
        requiresPasskey?: boolean;
        requiresEndorsement?: boolean;
        requiresDeclassification?: boolean;
        policy?: UnknownRecord;
        capabilityFlow?: UnknownRecord | null;
        dlp?: UnknownRecord | null;
        finGuard?: UnknownRecord | null;
        libosAdmission?: UnknownRecord | null;
        standingEligible?: boolean;
    } | null) | null;
    requirePolicyReevaluation?: boolean;
}): Promise<{
    ok: false;
    status: number;
    body: UnknownRecord;
} | {
    ok: true;
    approvalId: string;
    approved: boolean;
    verifiedByPushToken: boolean;
    submittedArgDigestSha256: string;
    resolvedArgs: unknown;
    selectedChoice: PreferenceChoiceOption | null;
    choiceApplied: boolean;
    isReverseCheckpoint: boolean;
    formAction: string;
    formContent: UnknownRecord | null;
    committedPreviewReceipt: unknown;
    committedDigestSha256: string;
    requiresEndorsement: boolean;
    requiresDeclassification: boolean;
    policyReevaluated?: boolean;
}>;
export declare function buildApprovalResolvedEvent({ jobId, approvalId, threadId, approved, status, }?: {
    jobId?: string;
    approvalId?: string;
    threadId?: string;
    approved?: boolean;
    status?: string;
}): {
    type: string;
    jobId: string;
    approvalId: string;
    threadId: string;
    approved: boolean;
    status: string;
};
export declare function buildWorkerWaitClarification({ pendingAction, targetNodeId }?: {
    pendingAction?: PendingActionLike;
    targetNodeId?: string;
}): {
    kind: string;
    checkpointKind?: string | undefined;
    requestedSchema?: {} | undefined;
    question: string;
    detail: string;
    options: string[];
    choiceOptions?: PreferenceChoiceOption[] | undefined;
    modelNodeId: string;
    resolvedAnswer: string;
    pendingToolAction: PendingActionLike;
};
export declare function buildApprovalNotificationPayload({ threadId, jobId, runId, pendingAction, approval, resolveUrl, }?: {
    threadId?: string;
    jobId?: string;
    runId?: string;
    pendingAction?: PendingActionLike;
    approval?: {
        question?: string;
        [key: string]: unknown;
    } | null;
    resolveUrl?: string;
}): {
    kind: string;
    threadId: string;
    title: string;
    body: string;
    extraPush: {
        jobId: string;
        approvalId: string;
        runId: string;
        toolName: string;
        summary: string;
        choiceOptions?: PreferenceChoiceOption[] | undefined;
        pendingToolAction: PendingActionLike;
        approval: {
            [key: string]: unknown;
            question?: string;
        } | null;
        resolveUrl: string;
    };
};
//# sourceMappingURL=agent-runtime.d.ts.map