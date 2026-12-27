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
export declare function resolveMergedWorkspaceTokensCore({ request, activePack, seedTokens, resolveVaultedTokensAsync, allowVault, preferTransient, }?: any): Promise<Record<string, string>>;
/**
 * Shared system prompt builder across Express and Cloudflare Worker tutors.
 */
export declare function buildTutorSystemPromptLayoutCore({ instructions, sources, conflicts, preferArtifact, visualArtifacts, projectMemory, knowledgeGraphContext, threadRole, toolsEnabled, mcpConnectors, activePack, maxSources, maxSourceChars, readDiskSource, priorSourceOrder, standingRulesPrompt, securityPolicyParts, trustedPolicyParts, untrustedDynamicSections, codingSessionContext, repoRulesContext, planMode, socraticFrictionContext, maxTotalChars, untrustedDynamicMaxChars, }?: any): {
    systemInstruction: string;
    prefixText: string;
    deltaText: string;
    staticPrefixHash: string;
    fullSystemHash: string;
    sourceOrder: any[];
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
};
export declare function buildTutorSystemPromptCore(opts?: any): string;
/**
 * Strip raw tokens, API keys, and headers from checkpoint / serialized toolCtx objects,
 * replacing them with opaque enclave handle markers when present.
 */
export declare function sanitizeCheckpointTokens(value: any, depth?: number): any;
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
    argsPatch: Record<string, any>;
    isDefault?: boolean;
}
export declare function detectPreferenceAmbiguityFork({ toolName, args, meta, }?: {
    toolName?: string;
    args?: any;
    meta?: any;
}): {
    ambiguous: boolean;
    kind: string;
    question: string;
    detail: string;
    options: PreferenceChoiceOption[];
};
export declare function resolvePreferenceChoiceSelection({ body, pendingAction, pendingArgs, }?: {
    body?: any;
    pendingAction?: any;
    pendingArgs?: any;
}): {
    choiceApplied: boolean;
    invalidChoice: boolean;
    invalidChoiceId?: string | undefined;
    selectedOption: null;
    resolvedArgs: any;
} | {
    choiceApplied: boolean;
    selectedOption: PreferenceChoiceOption;
    resolvedArgs: Record<string, any>;
};
/**
 * Shared verification gate for POST /jobs/:jobId/resolve-tool across Express & Worker.
 */
export declare function validateAndAuthorizeToolApprovalCore({ jobId, runId, expectedApprovalId, body, pendingAction, pendingArgs, pendingToolName, pendingArgDigestSha256, pendingPreviewReceipt, pendingExternalStateEpoch, currentExternalStateEpoch, isReadOnlyAction, requiresPasskey, requiresEndorsement, requiresDeclassification, passkeyCount, verifyPasskey, pushToken, pushAuthMode, verifyAndConsumePushActionToken, verifySameOrigin, hasOriginOrReferer, }?: any): Promise<{
    ok: boolean;
    status: number;
    body: {
        error: string;
        reason?: undefined;
        errors?: undefined;
        blockedByDlp?: undefined;
        dlpTier?: undefined;
        expectedArgDigestSha256?: undefined;
        lockedArgDigestSha256?: undefined;
        submittedArgDigestSha256?: undefined;
        enrollmentRequired?: undefined;
        requiresPasskey?: undefined;
        passkeyRequired?: undefined;
        requiresEndorsement?: undefined;
        requiresDeclassification?: undefined;
        argDigestSha256?: undefined;
        pendingExternalStateEpoch?: undefined;
        currentExternalStateEpoch?: undefined;
        code?: undefined;
        receiptId?: undefined;
    };
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
    submittedArgDigestSha256?: undefined;
    resolvedArgs?: undefined;
    selectedChoice?: undefined;
    choiceApplied?: undefined;
    isReverseCheckpoint?: undefined;
    formAction?: undefined;
    formContent?: undefined;
    committedPreviewReceipt?: undefined;
    committedDigestSha256?: undefined;
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
} | {
    ok: boolean;
    status: number;
    body: {
        error: string;
        reason: any;
        errors?: undefined;
        blockedByDlp?: undefined;
        dlpTier?: undefined;
        expectedArgDigestSha256?: undefined;
        lockedArgDigestSha256?: undefined;
        submittedArgDigestSha256?: undefined;
        enrollmentRequired?: undefined;
        requiresPasskey?: undefined;
        passkeyRequired?: undefined;
        requiresEndorsement?: undefined;
        requiresDeclassification?: undefined;
        argDigestSha256?: undefined;
        pendingExternalStateEpoch?: undefined;
        currentExternalStateEpoch?: undefined;
        code?: undefined;
        receiptId?: undefined;
    };
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
    submittedArgDigestSha256?: undefined;
    resolvedArgs?: undefined;
    selectedChoice?: undefined;
    choiceApplied?: undefined;
    isReverseCheckpoint?: undefined;
    formAction?: undefined;
    formContent?: undefined;
    committedPreviewReceipt?: undefined;
    committedDigestSha256?: undefined;
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
} | {
    ok: boolean;
    status: number;
    body: {
        reason?: undefined;
        error: string;
        errors: string[];
        code: string;
        blockedByDlp?: undefined;
        dlpTier?: undefined;
        expectedArgDigestSha256?: undefined;
        lockedArgDigestSha256?: undefined;
        submittedArgDigestSha256?: undefined;
        enrollmentRequired?: undefined;
        requiresPasskey?: undefined;
        passkeyRequired?: undefined;
        requiresEndorsement?: undefined;
        requiresDeclassification?: undefined;
        argDigestSha256?: undefined;
        pendingExternalStateEpoch?: undefined;
        currentExternalStateEpoch?: undefined;
        receiptId?: undefined;
    };
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
    submittedArgDigestSha256?: undefined;
    resolvedArgs?: undefined;
    selectedChoice?: undefined;
    choiceApplied?: undefined;
    isReverseCheckpoint?: undefined;
    formAction?: undefined;
    formContent?: undefined;
    committedPreviewReceipt?: undefined;
    committedDigestSha256?: undefined;
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
} | {
    ok: boolean;
    status: number;
    body: {
        reason?: undefined;
        errors?: undefined;
        error: string;
        blockedByDlp: boolean;
        dlpTier: "clean" | "tier1_block" | "tier2_consent";
        expectedArgDigestSha256?: undefined;
        lockedArgDigestSha256?: undefined;
        submittedArgDigestSha256?: undefined;
        enrollmentRequired?: undefined;
        requiresPasskey?: undefined;
        passkeyRequired?: undefined;
        requiresEndorsement?: undefined;
        requiresDeclassification?: undefined;
        argDigestSha256?: undefined;
        pendingExternalStateEpoch?: undefined;
        currentExternalStateEpoch?: undefined;
        code?: undefined;
        receiptId?: undefined;
    };
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
    submittedArgDigestSha256?: undefined;
    resolvedArgs?: undefined;
    selectedChoice?: undefined;
    choiceApplied?: undefined;
    isReverseCheckpoint?: undefined;
    formAction?: undefined;
    formContent?: undefined;
    committedPreviewReceipt?: undefined;
    committedDigestSha256?: undefined;
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
} | {
    ok: boolean;
    status: number;
    body: {
        reason?: undefined;
        errors?: undefined;
        blockedByDlp?: undefined;
        dlpTier?: undefined;
        error: string;
        code: string;
        expectedArgDigestSha256?: undefined;
        lockedArgDigestSha256?: undefined;
        submittedArgDigestSha256?: undefined;
        enrollmentRequired?: undefined;
        requiresPasskey?: undefined;
        passkeyRequired?: undefined;
        requiresEndorsement?: undefined;
        requiresDeclassification?: undefined;
        argDigestSha256?: undefined;
        pendingExternalStateEpoch?: undefined;
        currentExternalStateEpoch?: undefined;
        receiptId?: undefined;
    };
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
    submittedArgDigestSha256?: undefined;
    resolvedArgs?: undefined;
    selectedChoice?: undefined;
    choiceApplied?: undefined;
    isReverseCheckpoint?: undefined;
    formAction?: undefined;
    formContent?: undefined;
    committedPreviewReceipt?: undefined;
    committedDigestSha256?: undefined;
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
} | {
    ok: boolean;
    status: number;
    body: {
        reason?: undefined;
        errors?: undefined;
        blockedByDlp?: undefined;
        dlpTier?: undefined;
        error: string;
        code: string;
        expectedArgDigestSha256: string;
        lockedArgDigestSha256?: undefined;
        submittedArgDigestSha256?: undefined;
        enrollmentRequired?: undefined;
        requiresPasskey?: undefined;
        passkeyRequired?: undefined;
        requiresEndorsement?: undefined;
        requiresDeclassification?: undefined;
        argDigestSha256?: undefined;
        pendingExternalStateEpoch?: undefined;
        currentExternalStateEpoch?: undefined;
        receiptId?: undefined;
    };
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
    submittedArgDigestSha256?: undefined;
    resolvedArgs?: undefined;
    selectedChoice?: undefined;
    choiceApplied?: undefined;
    isReverseCheckpoint?: undefined;
    formAction?: undefined;
    formContent?: undefined;
    committedPreviewReceipt?: undefined;
    committedDigestSha256?: undefined;
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
} | {
    ok: boolean;
    status: number;
    body: {
        reason?: undefined;
        errors?: undefined;
        blockedByDlp?: undefined;
        dlpTier?: undefined;
        expectedArgDigestSha256?: undefined;
        error: string;
        code: string;
        lockedArgDigestSha256: string;
        submittedArgDigestSha256: string;
        enrollmentRequired?: undefined;
        requiresPasskey?: undefined;
        passkeyRequired?: undefined;
        requiresEndorsement?: undefined;
        requiresDeclassification?: undefined;
        argDigestSha256?: undefined;
        pendingExternalStateEpoch?: undefined;
        currentExternalStateEpoch?: undefined;
        receiptId?: undefined;
    };
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
    submittedArgDigestSha256?: undefined;
    resolvedArgs?: undefined;
    selectedChoice?: undefined;
    choiceApplied?: undefined;
    isReverseCheckpoint?: undefined;
    formAction?: undefined;
    formContent?: undefined;
    committedPreviewReceipt?: undefined;
    committedDigestSha256?: undefined;
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
} | {
    ok: boolean;
    status: number;
    body: {
        reason?: undefined;
        errors?: undefined;
        blockedByDlp?: undefined;
        dlpTier?: undefined;
        expectedArgDigestSha256?: undefined;
        lockedArgDigestSha256?: undefined;
        submittedArgDigestSha256?: undefined;
        error: string;
        requiresPasskey: boolean;
        passkeyRequired: boolean;
        requiresEndorsement: boolean;
        requiresDeclassification: boolean;
        enrollmentRequired: boolean;
        code: string;
        argDigestSha256: string;
        pendingExternalStateEpoch?: undefined;
        currentExternalStateEpoch?: undefined;
        receiptId?: undefined;
    };
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
    submittedArgDigestSha256?: undefined;
    resolvedArgs?: undefined;
    selectedChoice?: undefined;
    choiceApplied?: undefined;
    isReverseCheckpoint?: undefined;
    formAction?: undefined;
    formContent?: undefined;
    committedPreviewReceipt?: undefined;
    committedDigestSha256?: undefined;
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
} | {
    ok: boolean;
    status: number;
    body: {
        reason?: undefined;
        errors?: undefined;
        blockedByDlp?: undefined;
        dlpTier?: undefined;
        expectedArgDigestSha256?: undefined;
        lockedArgDigestSha256?: undefined;
        submittedArgDigestSha256?: undefined;
        enrollmentRequired?: undefined;
        error: string;
        requiresPasskey: boolean;
        passkeyRequired: boolean;
        requiresEndorsement: boolean;
        requiresDeclassification: boolean;
        argDigestSha256?: undefined;
        pendingExternalStateEpoch?: undefined;
        currentExternalStateEpoch?: undefined;
        code?: undefined;
        receiptId?: undefined;
    };
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
    submittedArgDigestSha256?: undefined;
    resolvedArgs?: undefined;
    selectedChoice?: undefined;
    choiceApplied?: undefined;
    isReverseCheckpoint?: undefined;
    formAction?: undefined;
    formContent?: undefined;
    committedPreviewReceipt?: undefined;
    committedDigestSha256?: undefined;
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
} | {
    ok: boolean;
    status: any;
    body: {
        reason?: undefined;
        errors?: undefined;
        blockedByDlp?: undefined;
        dlpTier?: undefined;
        expectedArgDigestSha256?: undefined;
        lockedArgDigestSha256?: undefined;
        submittedArgDigestSha256?: undefined;
        enrollmentRequired?: undefined;
        error: any;
        requiresPasskey: boolean;
        passkeyRequired: boolean;
        requiresEndorsement: boolean;
        requiresDeclassification: boolean;
        code: any;
        argDigestSha256: string;
        pendingExternalStateEpoch?: undefined;
        currentExternalStateEpoch?: undefined;
        receiptId?: undefined;
    };
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
    submittedArgDigestSha256?: undefined;
    resolvedArgs?: undefined;
    selectedChoice?: undefined;
    choiceApplied?: undefined;
    isReverseCheckpoint?: undefined;
    formAction?: undefined;
    formContent?: undefined;
    committedPreviewReceipt?: undefined;
    committedDigestSha256?: undefined;
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
} | {
    ok: boolean;
    status: number;
    body: {
        reason?: undefined;
        errors?: undefined;
        blockedByDlp?: undefined;
        dlpTier?: undefined;
        expectedArgDigestSha256?: undefined;
        lockedArgDigestSha256?: undefined;
        submittedArgDigestSha256?: undefined;
        enrollmentRequired?: undefined;
        requiresPasskey?: undefined;
        passkeyRequired?: undefined;
        requiresEndorsement?: undefined;
        requiresDeclassification?: undefined;
        argDigestSha256?: undefined;
        error: string;
        code: string;
        pendingExternalStateEpoch: string;
        currentExternalStateEpoch: string;
        receiptId?: undefined;
    };
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
    submittedArgDigestSha256?: undefined;
    resolvedArgs?: undefined;
    selectedChoice?: undefined;
    choiceApplied?: undefined;
    isReverseCheckpoint?: undefined;
    formAction?: undefined;
    formContent?: undefined;
    committedPreviewReceipt?: undefined;
    committedDigestSha256?: undefined;
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
} | {
    ok: boolean;
    status: number;
    body: {
        reason?: undefined;
        errors?: undefined;
        blockedByDlp?: undefined;
        dlpTier?: undefined;
        expectedArgDigestSha256?: undefined;
        lockedArgDigestSha256?: undefined;
        submittedArgDigestSha256?: undefined;
        enrollmentRequired?: undefined;
        requiresPasskey?: undefined;
        passkeyRequired?: undefined;
        requiresEndorsement?: undefined;
        requiresDeclassification?: undefined;
        argDigestSha256?: undefined;
        pendingExternalStateEpoch?: undefined;
        currentExternalStateEpoch?: undefined;
        error: string;
        code: string;
        receiptId: any;
    };
    approvalId?: undefined;
    approved?: undefined;
    verifiedByPushToken?: undefined;
    submittedArgDigestSha256?: undefined;
    resolvedArgs?: undefined;
    selectedChoice?: undefined;
    choiceApplied?: undefined;
    isReverseCheckpoint?: undefined;
    formAction?: undefined;
    formContent?: undefined;
    committedPreviewReceipt?: undefined;
    committedDigestSha256?: undefined;
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
} | {
    status?: undefined;
    body?: undefined;
    ok: boolean;
    approvalId: string;
    approved: boolean;
    verifiedByPushToken: boolean;
    submittedArgDigestSha256: string;
    resolvedArgs: any;
    selectedChoice: PreferenceChoiceOption | null;
    choiceApplied: boolean;
    isReverseCheckpoint: boolean;
    formAction: "accept" | "cancel" | "decline";
    formContent: Record<string, any> | null;
    committedPreviewReceipt: any;
    committedDigestSha256: string;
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
    checkpointKind?: any;
    requestedSchema?: any;
    question: string;
    detail: any;
    options: string[];
    choiceOptions?: PreferenceChoiceOption[] | undefined;
    modelNodeId: any;
    resolvedAnswer: string;
    pendingToolAction: any;
};
export declare function buildApprovalNotificationPayload({ threadId, jobId, runId, pendingAction, approval, resolveUrl, }?: any): {
    kind: string;
    threadId: any;
    title: any;
    body: any;
    extraPush: {
        jobId: any;
        approvalId: any;
        runId: any;
        toolName: any;
        summary: any;
        choiceOptions?: any;
        pendingToolAction: any;
        approval: any;
        resolveUrl: any;
    };
};
//# sourceMappingURL=agent-runtime.d.ts.map