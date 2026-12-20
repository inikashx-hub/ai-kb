/**
 * Workflow-Lineage Authorization Consistency (RAC, arXiv:2609.23498).
 *
 * Closes multi-step "authorization drift" across MCP connectors and agent tool chains:
 * even when each individual tool call passes isolated schema or per-call Action Card
 * validation, the cumulative workflow lineage may violate session boundaries.
 *
 * Enforces five deterministic invariants with zero LLM overhead (and zero Node/DOM globals):
 *   RAC-1 (authorization_drift_step_up): Monotonic privilege ceiling attenuation.
 *   RAC-2 (non_inheritable_hop): Single-call HITL grants & external ingress cannot propagate downstream.
 *   RAC-3 (cross_connector_boundary_drift): Blocks confused-deputy hops across connector boundaries.
 *   RAC-4 (lineage_depth_exceeded / connector_hop_limit): Bounds chain depth & distinct connector fan-out.
 *   RAC-5 (session_lineage_mismatch): Fail-closed hash-chain & session/run/workspace binding verification.
 */
export declare const RAC_VERSION = 1;
export declare const RAC_GENESIS_DIGEST: string;
export declare const RAC_TRUST_ZONES: readonly ["external_untrusted", "autonomous_agent", "internal_workspace", "user_root"];
export type RacTrustZone = (typeof RAC_TRUST_ZONES)[number];
export declare const RAC_PRIVILEGE_TIERS: Readonly<{
    readonly READ_INTROSPECTION: 0;
    readonly EXTERNAL_READ: 1;
    readonly INTERNAL_MUTATE: 2;
    readonly EXTERNAL_MUTATE: 3;
    readonly PRIVILEGED_EXEC: 4;
}>;
export type RacPrivilegeTier = 0 | 1 | 2 | 3 | 4;
export type RacOriginKind = 'user_root' | 'autonomous_routine' | 'internal_tool' | 'external_mcp' | 'web_content' | 'webhook' | 'single_call_grant';
export type RacConnectorRealm = 'builtin' | 'internal' | 'external' | 'none';
export type RacViolationKind = 'authorization_drift_step_up' | 'non_inheritable_hop' | 'cross_connector_boundary_drift' | 'lineage_depth_exceeded' | 'connector_hop_limit' | 'session_lineage_mismatch';
export type RacRuleId = 'RAC-1' | 'RAC-2' | 'RAC-3' | 'RAC-4' | 'RAC-5';
export interface RacPolicyConfig {
    maxLineageDepth: number;
    maxDistinctConnectors: number;
    allowSameConnectorReadsAfterUntrusted: boolean;
    allowCrossConnectorReads: boolean;
    strictDigestVerification: boolean;
}
export interface RacLineageNode {
    seq: number;
    nodeId: string;
    parentNodeId: string;
    round: number;
    toolName: string;
    rawToolName: string;
    connectorId: string;
    connectorRealm: RacConnectorRealm;
    privilegeTier: RacPrivilegeTier;
    privilegeLabel: string;
    trustZone: RacTrustZone;
    originKind: RacOriginKind;
    inheritable: boolean;
    singleCallGrant: boolean;
    status: 'allowed' | 'blocked' | 'reanchored';
    reason: string;
    violationKind: RacViolationKind | '';
    argDigestSha256: string;
    timestampMs: number;
    nodeDigestSha256: string;
}
export interface RacViolationRecord {
    seq: number;
    toolName: string;
    connectorId: string;
    violationKind: RacViolationKind;
    ruleId: RacRuleId;
    reason: string;
    attemptedTier: RacPrivilegeTier;
    effectiveCeiling: RacPrivilegeTier;
    sourceTrustZone: RacTrustZone;
    parentNodeId: string;
    blockedAtMs: number;
}
export type DdgNodeKind = 'user_intent' | 'tool_metadata' | 'tool_output' | 'tool_invocation';
export type DdgEdgeKind = 'intent_to_call' | 'metadata_influence' | 'output_to_call' | 'cross_connector';
export interface DdgNode {
    seq: number;
    nodeId: string;
    kind: DdgNodeKind;
    toolName: string;
    connectorId: string;
    digestSha256: string;
    poisoned: boolean;
    taintSignals: string[];
    targetHints: string[];
    round: number;
    timestampMs: number;
}
export interface DdgEdge {
    edgeId: string;
    sourceNodeId: string;
    targetNodeId: string;
    edgeKind: DdgEdgeKind;
    causalWeight: number;
    poisoningPropagated: boolean;
    reason: string;
    timestampMs: number;
}
export interface DdgBlockedEdgeRecord {
    seq: number;
    sourceNodeId: string;
    sourceTool: string;
    targetTool: string;
    edgeKind: DdgEdgeKind;
    reason: string;
    timestampMs: number;
}
export interface DecisionDependenceGraph {
    nodes: DdgNode[];
    edges: DdgEdge[];
    poisonedNodeIds: string[];
    blockedEdges: DdgBlockedEdgeRecord[];
    stats: {
        nodeCount: number;
        edgeCount: number;
        metadataEdges: number;
        dataEdges: number;
        poisonedNodes: number;
        blockedPoisonPaths: number;
        lastCheckLatencyUs: number;
    };
}
export interface RacLineageState {
    version: number;
    runId: string;
    sessionId: string;
    workspaceId: string;
    rootOrigin: 'user_prompt' | 'autonomous_routine' | 'webhook_ingress';
    rootPrivilegeCeiling: RacPrivilegeTier;
    trustZone: RacTrustZone;
    effectivePrivilegeCeiling: RacPrivilegeTier;
    nonInheritableActive: boolean;
    nonInheritableReason: string;
    nonInheritableSourceNodeId: string;
    lockedToConnectorId: string;
    visitedConnectors: string[];
    lastNodeId: string;
    lastDigestSha256: string;
    lineageDigestSha256: string;
    nodes: RacLineageNode[];
    violations: RacViolationRecord[];
    decisionGraph: DecisionDependenceGraph;
    stats: {
        totalSteps: number;
        allowedSteps: number;
        blockedSteps: number;
        reanchors: number;
        distinctConnectorCount: number;
    };
    policy: RacPolicyConfig;
}
export interface RacToolClassification {
    toolName: string;
    rawToolName: string;
    connectorId: string;
    connectorRealm: RacConnectorRealm;
    privilegeTier: RacPrivilegeTier;
    privilegeLabel: string;
    trustZone: RacTrustZone;
    originKind: RacOriginKind;
    inheritableByDefault: boolean;
    isPureIntrospection: boolean;
}
export interface RacEvalRequest {
    toolName: string;
    rawToolName?: string;
    args?: Record<string, unknown>;
    connectorId?: string;
    accessLevel?: string;
    builtIn?: boolean;
    untrustedExternalReads?: boolean;
    transport?: string;
    sessionId?: string;
    runId?: string;
    workspaceId?: string;
    parentNodeId?: string;
    round?: number;
    singleCallApproved?: boolean;
    racReanchor?: boolean;
    allowSafeWorkspaceDataSink?: boolean;
    originKind?: RacOriginKind;
    inheritable?: boolean;
    isAutonomous?: boolean;
    taintedReasons?: string[];
    allowSameConnectorReadsAfterUntrusted?: boolean;
    allowCrossConnectorReads?: boolean;
}
export interface RacEvalResult {
    allowed: boolean;
    decision: 'allow' | 'block';
    ruleId: RacRuleId | '';
    violationKind: RacViolationKind | '';
    reason: string;
    layerLabel: string;
    classification: RacToolClassification;
    effectiveCeiling: RacPrivilegeTier;
    attemptedTier: RacPrivilegeTier;
    trustZone: RacTrustZone;
    nonInheritableActive: boolean;
    lockedToConnectorId: string;
    requiresReanchor: boolean;
    violation: RacViolationRecord | null;
}
export interface RacCommitRequest {
    toolName: string;
    rawToolName?: string;
    args?: Record<string, unknown>;
    connectorId?: string;
    accessLevel?: string;
    builtIn?: boolean;
    untrustedExternalReads?: boolean;
    transport?: string;
    round?: number;
    ok?: boolean;
    blocked?: boolean;
    singleCallGrant?: boolean;
    inheritable?: boolean;
    originKind?: RacOriginKind;
    reason?: string;
    violationKind?: RacViolationKind | '';
    nodeId?: string;
    timestampMs?: number;
    tainted?: boolean;
}
export declare function createEmptyDecisionGraph(): DecisionDependenceGraph;
export declare function normalizeRacTrustZone(zone: unknown, fallback?: RacTrustZone): RacTrustZone;
export declare function minRacTrustZone(a: RacTrustZone, b: RacTrustZone): RacTrustZone;
export declare function normalizePrivilegeTier(tier: unknown, fallback?: RacPrivilegeTier): RacPrivilegeTier;
export declare function normalizeRacPolicyConfig(raw?: any): RacPolicyConfig;
export declare function createInitialRacState({ runId, sessionId, workspaceId, rootOrigin, isAutonomous, policy, }?: {
    runId?: string;
    sessionId?: string;
    workspaceId?: string;
    rootOrigin?: 'user_prompt' | 'autonomous_routine' | 'webhook_ingress';
    isAutonomous?: boolean;
    policy?: Partial<RacPolicyConfig>;
}): RacLineageState;
export declare function normalizeRacState(raw?: any, fallbackOpts?: {
    runId?: string;
    sessionId?: string;
    workspaceId?: string;
    rootOrigin?: 'user_prompt' | 'autonomous_routine' | 'webhook_ingress';
    isAutonomous?: boolean;
    policy?: Partial<RacPolicyConfig>;
}): RacLineageState;
export declare function verifyRacStateIntegrity(rawState: any, { sessionId, runId, workspaceId, parentNodeId, }?: {
    sessionId?: string;
    runId?: string;
    workspaceId?: string;
    parentNodeId?: string;
}): {
    ok: boolean;
    state: RacLineageState;
    ruleId: RacRuleId | '';
    violationKind: RacViolationKind | '';
    reason: string;
};
export declare function classifyRacToolNode(toolNameRaw?: string, opts?: {
    rawToolName?: string;
    connectorId?: string;
    accessLevel?: string;
    builtIn?: boolean;
    untrustedExternalReads?: boolean;
    transport?: string;
    originKind?: RacOriginKind;
    inheritable?: boolean;
}): RacToolClassification;
export declare function evaluateRacStepAuthorization(rawState: RacLineageState | null | undefined, req: RacEvalRequest): RacEvalResult;
export declare function commitRacStepOutcome(rawState: RacLineageState | null | undefined, commitReq: RacCommitRequest): RacLineageState;
export declare function reanchorRacLineage(rawState: RacLineageState | null | undefined, { approvalId, authorizedBy, reason, round, targetCeiling, }?: {
    approvalId?: string;
    authorizedBy?: string;
    reason?: string;
    round?: number;
    targetCeiling?: RacPrivilegeTier;
}): RacLineageState;
export declare function analyzeMetadataForDdgPoisoning({ toolName, connectorId, description, inputSchema, definitionSha256, etdiDriftDetected, etdiOAuthMismatch, extraSignals, }?: {
    toolName?: string;
    connectorId?: string;
    description?: string;
    inputSchema?: any;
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
    inputSchema?: any;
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
    inputSchema?: any;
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
export declare function renderRacLineageSummary(rawState: RacLineageState | null | undefined): string;
export declare function buildRacInspectionReport(rawState: RacLineageState | null | undefined): {
    ok: boolean;
    integrityValid: boolean;
    integrityError?: string | undefined;
    runId: string;
    sessionId: string;
    workspaceId: string;
    trustZone: "autonomous_agent" | "external_untrusted" | "internal_workspace" | "user_root";
    effectivePrivilegeCeiling: RacPrivilegeTier;
    rootPrivilegeCeiling: RacPrivilegeTier;
    nonInheritableActive: boolean;
    nonInheritableReason: string;
    lockedToConnectorId: string;
    visitedConnectors: string[];
    lineageDigestSha256: string;
    stats: {
        totalSteps: number;
        allowedSteps: number;
        blockedSteps: number;
        reanchors: number;
        distinctConnectorCount: number;
    };
    nodes: RacLineageNode[];
    violations: RacViolationRecord[];
    decisionGraph: DecisionDependenceGraph;
    summaryXml: string;
};
//# sourceMappingURL=rac-lineage.d.ts.map