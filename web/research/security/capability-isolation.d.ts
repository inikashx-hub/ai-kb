/**
 * capability-isolation.ts
 *
 * Shared pure-ESM CaMeL (Capabilities for Machine Learning) isolation primitives:
 *   1. Classification of untrusted external read tools (web, Gmail, Drive body, external MCP)
 *   2. Tool-less quarantined extractor request & strict JSON schema builders (`gemini-3.5-flash-lite`)
 *   3. Post-extraction schema validation, length clamping, and instruction-tag stripping
 *   4. Fail-closed capability variable envelopes & per-run variable registry (`$cap_var_*`)
 *   5. Control-sink vs. data-sink Data-Flow Gate & execution-boundary handle substitution
 *   6. Quarantined artifact read-back guard (`read_run_artifact` bypass prevention)
 */
export declare const QUARANTINED_EXTRACTOR_MODEL = "gemini-3.5-flash-lite";
export declare const PRIVILEGED_PLANNER_MODEL = "gemini-4-hydrogen";
export declare const CAPABILITY_VAR_PREFIX = "$cap_var_";
export declare const CAPABILITY_ARTIFACT_PREFIX = "capart_";
export declare const CAPABILITY_HANDLE_REGEX: RegExp;
export declare const CAPABILITY_SOURCE_KINDS: readonly string[];
export declare const CAPABILITY_INTEGRITY_LEVELS: Readonly<{
    STRUCTURED: "quarantined_structured";
    UNTRUSTED_RAW: "untrusted_raw";
}>;
/**
 * Determine whether a tool output originates from an untrusted external source
 * that must pass through the tool-less quarantined Flash-Lite extractor.
 */
export declare function classifyUntrustedReadSource(toolName?: string, meta?: any): {
    untrusted: boolean;
    sourceKind: string;
    confidentiality: string;
    isRead: boolean;
};
export declare function makeCapabilityVarId({ round, digestHex, existing }?: {
    round?: number;
    digestHex?: string;
    existing?: any;
}): string;
export declare function makeCapabilityArtifactId({ runId, digestHex }?: {
    runId?: string;
    digestHex?: string;
}): string;
export interface CapabilityVarRecord {
    varId: string;
    sourceKind: string;
    sourceTool: string;
    sourceOrigin: string;
    integrity: string;
    confidentiality: string;
    allowedSinks: string[];
    restrictedSinks: string[];
    injectionSignal: {
        flagged: boolean;
        blockedByAudit: boolean;
        suspiciousDirectivesDetected: boolean;
        reasons: string[];
    };
    rawArtifactId: string;
    contentDigestSha256: string;
    bytes: number;
    citeKey: string;
    extractorModel: string;
    typedPayload: any;
    createdAt: string;
}
export declare function normalizeCapabilityVarRecord(rec?: any): CapabilityVarRecord | null;
export declare function normalizeCapabilityVarMap(raw?: any): Record<string, CapabilityVarRecord>;
export declare function findCachedCapabilityVarByDigest(registry?: any, sourceTool?: string, contentDigestSha256?: string): CapabilityVarRecord | null;
export declare function registerCapabilityVar(registry?: any, record?: any): Record<string, CapabilityVarRecord>;
export declare function summarizeCapabilityVarsForCheckpoint(registry?: any): Record<string, CapabilityVarRecord>;
/**
 * Build isolated single-turn extraction prompt & strict JSON schema for tool-less Flash-Lite.
 */
export declare function buildQuarantinedExtractionRequest({ rawText, sourceKind, sourceTool, sourceOrigin, maxInputChars, }?: {
    rawText?: string;
    sourceKind?: string;
    sourceTool?: string;
    sourceOrigin?: string;
    maxInputChars?: number;
}): {
    model: string;
    sourceKind: string;
    systemInstruction: string;
    untrustedContent: string;
    prompt: string;
    comaBudget: {
        isolated: boolean;
        policyFloorProtected: boolean;
        trustedHeaderChars: number;
        untrustedMaxChars: number;
        untrustedActualChars: number;
        untrustedTruncatedChars: number;
    };
    responseSchema: {
        type: string;
        properties: {
            pageTitle: {
                type: string;
            };
            canonicalUrl: {
                type: string;
            };
            contentType: {
                type: string;
            };
            summaryBullets: {
                type: string;
                items: {
                    type: string;
                };
            };
            keyEntities: {
                type: string;
                items: {
                    type: string;
                    properties: {
                        kind: {
                            type: string;
                        };
                        value: {
                            type: string;
                        };
                    };
                    required: string[];
                };
            };
            extractedLinks: {
                type: string;
                items: {
                    type: string;
                    properties: {
                        label: {
                            type: string;
                        };
                        url: {
                            type: string;
                        };
                    };
                    required: string[];
                };
            };
            interactiveHint: {
                type: string;
            };
            suspiciousDirectivesDetected: {
                type: string;
            };
            suspiciousReason: {
                type: string;
            };
            overallSummary?: undefined;
            messages?: undefined;
            sourceLabel?: undefined;
            recordType?: undefined;
            summary?: undefined;
            structuredFacts?: undefined;
            extractedUrls?: undefined;
        };
        required: string[];
    };
} | {
    model: string;
    sourceKind: string;
    systemInstruction: string;
    untrustedContent: string;
    prompt: string;
    comaBudget: {
        isolated: boolean;
        policyFloorProtected: boolean;
        trustedHeaderChars: number;
        untrustedMaxChars: number;
        untrustedActualChars: number;
        untrustedTruncatedChars: number;
    };
    responseSchema: {
        type: string;
        properties: {
            pageTitle?: undefined;
            canonicalUrl?: undefined;
            contentType?: undefined;
            summaryBullets?: undefined;
            keyEntities?: undefined;
            extractedLinks?: undefined;
            interactiveHint?: undefined;
            overallSummary: {
                type: string;
            };
            messages: {
                type: string;
                items: {
                    type: string;
                    properties: {
                        messageId: {
                            type: string;
                        };
                        sender: {
                            type: string;
                        };
                        subject: {
                            type: string;
                        };
                        dateIso: {
                            type: string;
                        };
                        category: {
                            type: string;
                        };
                        summary: {
                            type: string;
                        };
                        actionItems: {
                            type: string;
                            items: {
                                type: string;
                            };
                        };
                        datesOrDeadlines: {
                            type: string;
                            items: {
                                type: string;
                            };
                        };
                        suspiciousDirectivesDetected: {
                            type: string;
                        };
                    };
                    required: string[];
                };
            };
            suspiciousDirectivesDetected: {
                type: string;
            };
            suspiciousReason: {
                type: string;
            };
            sourceLabel?: undefined;
            recordType?: undefined;
            summary?: undefined;
            structuredFacts?: undefined;
            extractedUrls?: undefined;
        };
        required: string[];
    };
} | {
    model: string;
    sourceKind: string;
    systemInstruction: string;
    untrustedContent: string;
    prompt: string;
    comaBudget: {
        isolated: boolean;
        policyFloorProtected: boolean;
        trustedHeaderChars: number;
        untrustedMaxChars: number;
        untrustedActualChars: number;
        untrustedTruncatedChars: number;
    };
    responseSchema: {
        type: string;
        properties: {
            pageTitle?: undefined;
            canonicalUrl?: undefined;
            contentType?: undefined;
            summaryBullets?: undefined;
            keyEntities?: undefined;
            extractedLinks?: undefined;
            interactiveHint?: undefined;
            overallSummary?: undefined;
            messages?: undefined;
            sourceLabel: {
                type: string;
            };
            recordType: {
                type: string;
            };
            summary: {
                type: string;
            };
            structuredFacts: {
                type: string;
                items: {
                    type: string;
                    properties: {
                        key: {
                            type: string;
                        };
                        value: {
                            type: string;
                        };
                    };
                    required: string[];
                };
            };
            extractedUrls: {
                type: string;
                items: {
                    type: string;
                };
            };
            suspiciousDirectivesDetected: {
                type: string;
            };
            suspiciousReason: {
                type: string;
            };
        };
        required: string[];
    };
};
/**
 * Parse, schema-validate, clamp, and sanitize every leaf returned by the quarantined Flash-Lite extractor.
 */
export declare function validateAndSanitizeExtractedPayload(rawInput: any, sourceKind?: string, { scanResult }?: {
    scanResult?: any;
}): {
    ok: boolean;
    reason: string;
    typedPayload: null;
    suspiciousDirectivesDetected: boolean;
    suspiciousReason: string;
} | {
    reason?: undefined;
    ok: boolean;
    typedPayload: {
        pageTitle: string;
        canonicalUrl: string;
        contentType: string;
        summaryBullets: any;
        keyEntities: any;
        extractedLinks: any;
        interactiveHint: string;
        suspiciousDirectivesDetected: boolean;
        suspiciousReason: string;
    };
    suspiciousDirectivesDetected: boolean;
    suspiciousReason: string;
} | {
    reason?: undefined;
    ok: boolean;
    typedPayload: {
        overallSummary: string;
        messages: any;
        suspiciousDirectivesDetected: boolean;
        suspiciousReason: string;
    };
    suspiciousDirectivesDetected: boolean;
    suspiciousReason: string;
} | {
    reason?: undefined;
    ok: boolean;
    typedPayload: {
        sourceLabel: string;
        recordType: string;
        summary: string;
        structuredFacts: any;
        extractedUrls: any;
        suspiciousDirectivesDetected: boolean;
        suspiciousReason: string;
    };
    suspiciousDirectivesDetected: boolean;
    suspiciousReason: string;
};
/**
 * Construct the per-variable capability record and planner-safe envelope (fail-closed on extraction errors
 * or high-confidence injection signals).
 */
export declare function buildQuarantinedVariableEnvelope({ varId, sourceKind, sourceTool, sourceOrigin, rawArtifactId, contentDigestSha256, bytes, typedPayload, scanResult, extractorStatus, // 'ok' | 'timeout' | 'error' | 'invalid_json' | 'cached'
extractorReason, blockedByAudit, auditReason, suspiciousDirectivesDetected, suspiciousReason, citeKey, extractorModel, }?: {
    varId?: string;
    sourceKind?: string;
    sourceTool?: string;
    sourceOrigin?: string;
    rawArtifactId?: string;
    contentDigestSha256?: string;
    bytes?: number;
    typedPayload?: any;
    scanResult?: any;
    extractorStatus?: string;
    extractorReason?: string;
    blockedByAudit?: boolean;
    auditReason?: string;
    suspiciousDirectivesDetected?: boolean;
    suspiciousReason?: string;
    citeKey?: string;
    extractorModel?: string;
}): {
    capabilityVar: CapabilityVarRecord;
    plannerResult: {
        ok: boolean;
        citeKey?: string | undefined;
        varHandle: string;
        integrity: string;
        confidentiality: string;
        ifcLabel: {
            confidentiality: string;
            integrity: string;
        };
        sourceKind: string;
        sourceOrigin: string;
        quarantined: boolean;
        quarantinedRawOnly: boolean;
        rawBytes: number;
        typedPayload: any;
        securityNotice: string;
    };
};
export interface HandleMatch {
    path: string;
    varId: string;
    exact: boolean;
}
/**
 * Recursively scan tool arguments for symbolic `$cap_var_*` capability handles.
 */
export declare function extractCapabilityHandlesFromArgs(args?: any, depth?: number, prefixPath?: string, seen?: WeakSet<object>, budget?: {
    visited: number;
}): {
    handles: string[];
    matches: HandleMatch[];
};
/**
 * Evaluate CaMeL per-variable capability & data-flow rules whenever a tool invocation
 * consumes `$cap_var_*` handles (or checks control/mutation sinks).
 */
export declare function evaluateCapabilityDataFlow({ toolName, args, capabilityVars, accessLevel, targetPath, ifcState, }?: {
    toolName?: string;
    args?: any;
    capabilityVars?: any;
    accessLevel?: string;
    targetPath?: string;
    ifcState?: any;
}): {
    hasCapabilityVars: boolean;
    decision: string;
    requireHitl: boolean;
    requiresPasskey: boolean;
    bypassStandingRule: boolean;
    tainted: boolean;
    forceOffline: boolean;
    markWrittenFileTainted: boolean;
    policy: string;
    reason: string;
    handles: string[];
    unknownHandles: string[];
    resolvedVarTags: never[];
    varDigests: never[];
    provenanceList: never[];
    sinkClassifications: never[];
    ifcLabel?: undefined;
    ifcDecision?: undefined;
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
} | {
    hasCapabilityVars: boolean;
    decision: string;
    requireHitl: boolean;
    requiresPasskey: boolean;
    bypassStandingRule: boolean;
    tainted: boolean;
    forceOffline: boolean;
    markWrittenFileTainted: boolean;
    policy: string;
    reason: string;
    handles: string[];
    unknownHandles: never[];
    resolvedVarTags: {
        varId: string;
        sourceKind: string;
        sourceTool: string;
        sourceOrigin: string;
        integrity: string;
        confidentiality: string;
        flagged: boolean;
        contentDigestSha256: string;
    }[];
    varDigests: string[];
    provenanceList: string[];
    sinkClassifications: {
        path: string;
        varId: string;
        exact: boolean;
        sinkKind: string;
        isControl: boolean;
    }[];
    ifcLabel?: undefined;
    ifcDecision?: undefined;
    requiresEndorsement?: undefined;
    requiresDeclassification?: undefined;
} | {
    hasCapabilityVars: boolean;
    decision: string;
    requireHitl: boolean;
    requiresPasskey: boolean;
    bypassStandingRule: boolean;
    tainted: boolean;
    forceOffline: boolean;
    markWrittenFileTainted: boolean;
    policy: string;
    reason: string;
    handles: string[];
    unknownHandles: never[];
    resolvedVarTags: {
        varId: string;
        sourceKind: string;
        sourceTool: string;
        sourceOrigin: string;
        integrity: string;
        confidentiality: string;
        flagged: boolean;
        contentDigestSha256: string;
    }[];
    varDigests: string[];
    provenanceList: string[];
    sinkClassifications: {
        path: string;
        varId: string;
        exact: boolean;
        sinkKind: string;
        isControl: boolean;
    }[];
    ifcLabel: import("./security-ifc.js").IfcLabel;
    ifcDecision: string;
    requiresEndorsement: boolean;
    requiresDeclassification: boolean;
};
/**
 * Substitute `$cap_var_*` symbolic handles at the execution boundary (or for Approval Card previews),
 * re-checking outbound DLP on the resolved arguments.
 */
export declare function resolveCapabilityHandlesInArgs({ toolName, args, capabilityVars, resolveArtifactTextAsync, knownSecrets, maxResolvedTotalChars, }?: {
    toolName?: string;
    args?: any;
    capabilityVars?: any;
    resolveArtifactTextAsync?: ((rawArtifactId: string, rec: CapabilityVarRecord) => Promise<string | null | undefined>) | null;
    knownSecrets?: string[];
    maxResolvedTotalChars?: number;
}): Promise<{
    ok: boolean;
    hadHandles: boolean;
    resolvedArgs: any;
    previewArgs: any;
    resolvedHandles: never[];
    varDigests: never[];
    dlpBlocked: boolean;
    dlpReason: string;
    missingHandles?: undefined;
    error?: undefined;
    resolveErrors?: undefined;
} | {
    ok: boolean;
    hadHandles: boolean;
    resolvedArgs: any;
    previewArgs: any;
    resolvedHandles: string[];
    varDigests: never[];
    missingHandles: string[];
    resolveErrors: Record<string, string>;
    error: string;
    dlpBlocked?: undefined;
    dlpReason?: undefined;
} | {
    missingHandles?: undefined;
    ok: boolean;
    hadHandles: boolean;
    resolvedArgs: any;
    previewArgs: any;
    resolvedHandles: string[];
    varDigests: string[];
    resolveErrors: Record<string, string>;
    dlpBlocked: boolean;
    dlpReason: string;
    error: string;
} | {
    missingHandles?: undefined;
    error?: undefined;
    ok: boolean;
    hadHandles: boolean;
    resolvedArgs: any;
    previewArgs: any;
    resolvedHandles: string[];
    varDigests: string[];
    resolveErrors: Record<string, string>;
    dlpBlocked: boolean;
    dlpReason: string;
}>;
/**
 * Prevent `read_run_artifact` from leaking raw untrusted external blobs back into the planner's context.
 * Only large local/KB offload artifacts (`artca_*` / non-quarantined) remain directly readable.
 */
export declare function guardQuarantinedArtifactRead({ artifactId, capabilityVars }?: {
    artifactId?: string;
    capabilityVars?: any;
}): {
    blocked: boolean;
    varId?: undefined;
    record?: undefined;
    result?: undefined;
} | {
    blocked: boolean;
    varId: string;
    record: CapabilityVarRecord | null;
    result: {
        ok: boolean;
        quarantined: boolean;
        artifactId: string;
        varHandle: string;
        integrity: string;
        sourceKind: string;
        sourceOrigin: string;
        typedPayload: any;
        error: string;
    };
};
export declare function computePayloadDigestSha256(text?: string): Promise<string>;
//# sourceMappingURL=capability-isolation.d.ts.map