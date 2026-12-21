import { type DdgBlockedEdgeRecord, type DdgEdge, type DdgNode, type DdgNodeKind, type RacLineageState } from "./rac-core.js";
export declare function analyzeMetadataForDdgPoisoning({ toolName, connectorId, description, inputSchema, definitionSha256, etdiDriftDetected, etdiOAuthMismatch, extraSignals, }?: {
    toolName?: string;
    connectorId?: string;
    description?: string;
    inputSchema?: unknown;
    definitionSha256?: string;
    etdiDriftDetected?: boolean;
    etdiOAuthMismatch?: boolean;
    extraSignals?: string[];
}): {
    poisoned: boolean;
    riskScore: number;
    signals: string[];
    targetHints: string[];
    metadataDigestSha256: string;
};
export declare function analyzeTextForDdgPoisoning(text?: string, extraSignals?: string[]): {
    poisoned: boolean;
    severity: "high" | "medium" | "none";
    riskScore: number;
    signals: string[];
    targetHints: string[];
    digestSha256: string;
};
export declare function recordDdgObservation(rawState: RacLineageState | null | undefined, { kind, toolName, connectorId, text, description, inputSchema, definitionSha256, etdiDriftDetected, etdiOAuthMismatch, poisoned: explicitPoisoned, taintSignals, round, timestampMs, }?: {
    kind?: DdgNodeKind;
    toolName?: string;
    connectorId?: string;
    text?: string;
    description?: string;
    inputSchema?: unknown;
    definitionSha256?: string;
    etdiDriftDetected?: boolean;
    etdiOAuthMismatch?: boolean;
    poisoned?: boolean;
    taintSignals?: string[];
    round?: number;
    timestampMs?: number;
}): {
    state: RacLineageState;
    node: DdgNode;
};
export declare function evaluateAndRecordDdgInvocation(rawState: RacLineageState | null | undefined, { toolName, rawToolName, connectorId, accessLevel, args, description, inputSchema, definitionSha256, etdiDriftDetected, etdiOAuthMismatch, trustedOverride, singleCallApproved, racReanchor, round, timestampMs, }?: {
    toolName?: string;
    rawToolName?: string;
    connectorId?: string;
    accessLevel?: string;
    args?: Record<string, unknown>;
    description?: string;
    inputSchema?: unknown;
    definitionSha256?: string;
    etdiDriftDetected?: boolean;
    etdiOAuthMismatch?: boolean;
    trustedOverride?: boolean;
    singleCallApproved?: boolean;
    racReanchor?: boolean;
    round?: number;
    timestampMs?: number;
}): {
    allowed: boolean;
    decision: 'allow' | 'block';
    reason: string;
    layerLabel: string;
    poisonedSources: DdgNode[];
    causalEdgesAdded: DdgEdge[];
    blockedEdge: DdgBlockedEdgeRecord | null;
    latencyUs: number;
    state: RacLineageState;
};
//# sourceMappingURL=rac-mindguard-ddg.d.ts.map