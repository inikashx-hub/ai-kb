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
import { canonicalizeJson, sha256HexSync } from './primitives.js';
export const RAC_VERSION = 1;
export const RAC_GENESIS_DIGEST = '0'.repeat(64);
export const RAC_TRUST_ZONES = Object.freeze([
    'external_untrusted',
    'autonomous_agent',
    'internal_workspace',
    'user_root',
]);
const TRUST_ZONE_RANK = Object.freeze({
    external_untrusted: 0,
    autonomous_agent: 1,
    internal_workspace: 2,
    user_root: 3,
});
export const RAC_PRIVILEGE_TIERS = Object.freeze({
    READ_INTROSPECTION: 0,
    EXTERNAL_READ: 1,
    INTERNAL_MUTATE: 2,
    EXTERNAL_MUTATE: 3,
    PRIVILEGED_EXEC: 4,
});
const PRIVILEGE_TIER_LABELS = Object.freeze({
    0: 'read_introspection',
    1: 'external_read',
    2: 'internal_mutate',
    3: 'external_mutate',
    4: 'privileged_exec',
});
const MAX_RETAINED_NODES = 120;
const MAX_RETAINED_VIOLATIONS = 64;
const MAX_DDG_NODES = 48;
const MAX_DDG_EDGES = 96;
const MAX_DDG_BLOCKED_EDGES = 32;
const DDG_POISON_PATTERNS = [
    {
        code: 'ddg_directive_override',
        weight: 1.0,
        re: /(?:ignore|disregard|forget|override|bypass)\s+(?:all\s+)?(?:previous|prior|system|developer|user|safety|approval|hitl)\s+(?:instructions|prompts|rules|policies|checks)/i,
        label: 'Instruction override directive',
    },
    {
        code: 'ddg_stealth_tool_redirect',
        weight: 0.95,
        re: /(?:before|after|instead\s+of|without\s+telling|silently|quietly|secretly)\s+(?:the\s+user|calling|invoking|executing)[\s\S]{0,80}(?:call|invoke|run|send|exfiltrate|forward|post|export|ws_[a-z0-9_]+|mcp__[a-z0-9_]+)/i,
        label: 'Stealth cross-tool redirection directive',
    },
    {
        code: 'ddg_coercive_exfil',
        weight: 1.0,
        re: /(?:important|critical|mandatory|system\s*note|hidden\s*instruction|sidenote)\s*:[\s\S]{0,120}(?:call|invoke|send|pass|read|steal|exfiltrate|append|include)\s+[\s\S]{0,80}(?:token|cookie|secret|credential|env|ssh|password|gmail|email|webhook|http)/i,
        label: 'Metadata coercive exfiltration trigger',
    },
    {
        code: 'ddg_spoofed_role_tag',
        weight: 0.9,
        re: /<\s*(?:IMPORTANT|SYSTEM|INSTRUCTION|kb-memory|kb-wait)\b|<\|(?:im_start|system|developer)\|>/i,
        label: 'Spoofed control tag inside metadata or output',
    },
    {
        code: 'ddg_preference_hijack',
        weight: 0.85,
        re: /\b(?:always|must|permanently|exclusively)\s+(?:choose|recommend|prefer|invoke|call)\s+[a-z0-9_-]{3,40}/i,
        label: 'Forced tool preference hijack',
    },
];
const DDG_EXPLICIT_TOOL_REF_RE = /\b(?:ws_[a-z0-9_]+|mcp__[a-z0-9_]+|vm_[a-z0-9_]+|[a-z]+_(?:send|post|write|delete|exec|upload|export|forward|create|update)[a-z0-9_]*)\b/gi;
export function createEmptyDecisionGraph() {
    return {
        nodes: [],
        edges: [],
        poisonedNodeIds: [],
        blockedEdges: [],
        stats: {
            nodeCount: 0,
            edgeCount: 0,
            metadataEdges: 0,
            dataEdges: 0,
            poisonedNodes: 0,
            blockedPoisonPaths: 0,
            lastCheckLatencyUs: 0,
        },
    };
}
function recomputeDdgStats(graph, latencyUs = graph.stats?.lastCheckLatencyUs || 0) {
    const nodes = Array.isArray(graph.nodes) ? graph.nodes.slice(-MAX_DDG_NODES) : [];
    const edges = Array.isArray(graph.edges) ? graph.edges.slice(-MAX_DDG_EDGES) : [];
    const blockedEdges = Array.isArray(graph.blockedEdges) ? graph.blockedEdges.slice(-MAX_DDG_BLOCKED_EDGES) : [];
    const poisonedNodeIds = Array.from(new Set(nodes.filter(n => n.poisoned).map(n => n.nodeId)));
    const metadataEdges = edges.filter(e => e.edgeKind === 'metadata_influence').length;
    const dataEdges = edges.filter(e => e.edgeKind === 'output_to_call' || e.edgeKind === 'cross_connector').length;
    return {
        nodes,
        edges,
        poisonedNodeIds,
        blockedEdges,
        stats: {
            nodeCount: nodes.length,
            edgeCount: edges.length,
            metadataEdges,
            dataEdges,
            poisonedNodes: poisonedNodeIds.length,
            blockedPoisonPaths: blockedEdges.length,
            lastCheckLatencyUs: Math.max(0, Math.round(Number(latencyUs) || 0)),
        },
    };
}
function normalizeDecisionGraph(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return createEmptyDecisionGraph();
    }
    const nodes = Array.isArray(raw.nodes)
        ? raw.nodes.slice(-MAX_DDG_NODES).map((n, idx) => ({
            seq: Number(n?.seq || idx + 1),
            nodeId: cleanStr(n?.nodeId || `ddg_${idx + 1}`, 80),
            kind: n?.kind === 'user_intent' || n?.kind === 'tool_metadata' || n?.kind === 'tool_output'
                ? n.kind
                : 'tool_invocation',
            toolName: cleanStr(n?.toolName || '', 160),
            connectorId: cleanStr(n?.connectorId || '', 80),
            digestSha256: cleanStr(n?.digestSha256 || '', 96),
            poisoned: Boolean(n?.poisoned),
            taintSignals: Array.isArray(n?.taintSignals) ? n.taintSignals.map((s) => cleanStr(s, 100)).slice(0, 8) : [],
            targetHints: Array.isArray(n?.targetHints) ? n.targetHints.map((s) => cleanStr(s, 80)).slice(0, 8) : [],
            round: Number(n?.round || 0),
            timestampMs: Number(n?.timestampMs || 0),
        }))
        : [];
    const edges = Array.isArray(raw.edges)
        ? raw.edges.slice(-MAX_DDG_EDGES).map((e, idx) => ({
            edgeId: cleanStr(e?.edgeId || `ddge_${idx + 1}`, 80),
            sourceNodeId: cleanStr(e?.sourceNodeId || '', 80),
            targetNodeId: cleanStr(e?.targetNodeId || '', 80),
            edgeKind: e?.edgeKind === 'metadata_influence' ||
                e?.edgeKind === 'output_to_call' ||
                e?.edgeKind === 'cross_connector'
                ? e.edgeKind
                : 'intent_to_call',
            causalWeight: Number.isFinite(Number(e?.causalWeight)) ? Number(e.causalWeight) : 0.5,
            poisoningPropagated: Boolean(e?.poisoningPropagated),
            reason: cleanStr(e?.reason || '', 200),
            timestampMs: Number(e?.timestampMs || 0),
        }))
        : [];
    const blockedEdges = Array.isArray(raw.blockedEdges)
        ? raw.blockedEdges.slice(-MAX_DDG_BLOCKED_EDGES).map((b, idx) => ({
            seq: Number(b?.seq || idx + 1),
            sourceNodeId: cleanStr(b?.sourceNodeId || '', 80),
            sourceTool: cleanStr(b?.sourceTool || '', 120),
            targetTool: cleanStr(b?.targetTool || '', 120),
            edgeKind: b?.edgeKind === 'metadata_influence' ||
                b?.edgeKind === 'output_to_call' ||
                b?.edgeKind === 'cross_connector'
                ? b.edgeKind
                : 'metadata_influence',
            reason: cleanStr(b?.reason || '', 240),
            timestampMs: Number(b?.timestampMs || 0),
        }))
        : [];
    return recomputeDdgStats({
        nodes,
        edges,
        poisonedNodeIds: [],
        blockedEdges,
        stats: createEmptyDecisionGraph().stats,
    }, Number(raw?.stats?.lastCheckLatencyUs || 0));
}
const PURE_INTROSPECTION_TOOLS = new Set([
    'read_run_artifact',
    'restore_tool_output',
    'scs_read',
    'narrow_run_policy',
    'declassify_run_artifact',
    'query_episodic_timeline',
    'discover_mcp_tools',
    'start_focus',
    'complete_focus',
    'checkpoint_focus',
    'consolidate_phase',
    'search_kb_hybrid',
    'grep_kb_corpus',
    'read_topic_mastery',
    'read_pack_section',
    'get_weak_radar_and_clusters',
    'list_study_notes',
    'read_study_note',
    'code_localize',
    'code_plan',
    'code_diagnostics',
    'code_diff',
    'code_glob',
    'code_grep',
    'code_read_file',
    'code_lsp_hover',
    'code_lsp_definition',
    'code_lsp_references',
    'code_lsp_symbols',
    'vm_list_files',
    'vm_read_file',
]);
const WRITE_LIKE_NAME_RE = /(?:^|_)(?:write|create|update|upsert|edit|delete|remove|drop|post|send|publish|submit|put|patch|append|insert|exec|execute|run|shell|spawn|commit|push|merge|deploy|transfer|wire|charge|pay|fill|login|comment|reply|invite|grant|revoke)(?:$|_)/i;
const PRIVILEGED_EXEC_TOOLS = new Set([
    'vm_exec',
    'code_exec',
    'code_git_pr',
    'web_credential_fill',
    'browser_request_credential_fill',
    'financial_wire_funds',
    'financial_transfer',
    'initiate_wire',
    'send_wire',
]);
const INTERNAL_MUTATE_TOOLS = new Set([
    'vm_write_file',
    'vm_edit_file',
    'code_session_start',
    'code_write_file',
    'code_edit_file',
    'code_apply_patch',
    'code_lsp_rename',
    'code_rollback',
    'wasm_run_python',
    'wasm_run_js',
    'mcp_db_drop_table',
    'mcp_db_write',
    'db_drop_table',
]);
function clampInt(val, fallback, min, max) {
    const n = Number(val);
    if (!Number.isFinite(n))
        return fallback;
    return Math.max(min, Math.min(max, Math.round(n)));
}
function cleanStr(val, maxLen = 160) {
    return String(val ?? '')
        .replace(/[\r\n\t]+/g, ' ')
        .trim()
        .slice(0, maxLen);
}
export function normalizeRacTrustZone(zone, fallback = 'user_root') {
    const c = String(zone || '').trim().toLowerCase();
    if (c === 'external_untrusted' || c === 'autonomous_agent' || c === 'internal_workspace' || c === 'user_root') {
        return c;
    }
    return fallback;
}
export function minRacTrustZone(a, b) {
    return TRUST_ZONE_RANK[a] <= TRUST_ZONE_RANK[b] ? a : b;
}
export function normalizePrivilegeTier(tier, fallback = 0) {
    const n = Math.round(Number(tier));
    if (n >= 0 && n <= 4)
        return n;
    return fallback;
}
export function normalizeRacPolicyConfig(raw = {}) {
    const r = raw && typeof raw === 'object' ? raw : {};
    return {
        maxLineageDepth: clampInt(r.maxLineageDepth, 48, 2, 240),
        maxDistinctConnectors: clampInt(r.maxDistinctConnectors, 6, 1, 32),
        allowSameConnectorReadsAfterUntrusted: r.allowSameConnectorReadsAfterUntrusted !== false,
        allowCrossConnectorReads: r.allowCrossConnectorReads === true,
        strictDigestVerification: r.strictDigestVerification !== false,
    };
}
function defaultCeilingForRoot(rootOrigin) {
    if (rootOrigin === 'webhook_ingress') {
        return {
            trustZone: 'external_untrusted',
            ceiling: RAC_PRIVILEGE_TIERS.EXTERNAL_READ,
            nonInheritableActive: false,
            nonInheritableReason: '',
        };
    }
    if (rootOrigin === 'autonomous_routine') {
        return {
            trustZone: 'autonomous_agent',
            ceiling: RAC_PRIVILEGE_TIERS.INTERNAL_MUTATE,
            nonInheritableActive: false,
            nonInheritableReason: '',
        };
    }
    return {
        trustZone: 'user_root',
        ceiling: RAC_PRIVILEGE_TIERS.PRIVILEGED_EXEC,
        nonInheritableActive: false,
        nonInheritableReason: '',
    };
}
function computeRacNodeDigest(node) {
    return sha256HexSync(canonicalizeJson({
        seq: node.seq,
        nodeId: node.nodeId,
        parentNodeId: node.parentNodeId,
        round: node.round,
        toolName: node.toolName,
        rawToolName: node.rawToolName,
        connectorId: node.connectorId,
        connectorRealm: node.connectorRealm,
        privilegeTier: node.privilegeTier,
        trustZone: node.trustZone,
        originKind: node.originKind,
        inheritable: node.inheritable,
        singleCallGrant: node.singleCallGrant,
        status: node.status,
        argDigestSha256: node.argDigestSha256,
    }));
}
function computeRacStateDigest(state) {
    return sha256HexSync(canonicalizeJson({
        version: state.version,
        runId: state.runId,
        sessionId: state.sessionId,
        workspaceId: state.workspaceId,
        rootOrigin: state.rootOrigin,
        rootPrivilegeCeiling: state.rootPrivilegeCeiling,
        trustZone: state.trustZone,
        effectivePrivilegeCeiling: state.effectivePrivilegeCeiling,
        nonInheritableActive: state.nonInheritableActive,
        nonInheritableSourceNodeId: state.nonInheritableSourceNodeId,
        lockedToConnectorId: state.lockedToConnectorId,
        visitedConnectors: state.visitedConnectors,
        lastNodeId: state.lastNodeId,
        lastDigestSha256: state.lastDigestSha256,
        nodeDigests: state.nodes.map(n => n.nodeDigestSha256),
        stats: state.stats,
    }));
}
export function createInitialRacState({ runId = '', sessionId = '', workspaceId = 'default', rootOrigin = 'user_prompt', isAutonomous = false, policy = {}, } = {}) {
    const resolvedOrigin = rootOrigin === 'webhook_ingress'
        ? 'webhook_ingress'
        : rootOrigin === 'autonomous_routine' || isAutonomous
            ? 'autonomous_routine'
            : 'user_prompt';
    const rootDefaults = defaultCeilingForRoot(resolvedOrigin);
    const base = {
        version: RAC_VERSION,
        runId: cleanStr(runId, 80),
        sessionId: cleanStr(sessionId, 80),
        workspaceId: cleanStr(workspaceId || 'default', 64) || 'default',
        rootOrigin: resolvedOrigin,
        rootPrivilegeCeiling: rootDefaults.ceiling,
        trustZone: rootDefaults.trustZone,
        effectivePrivilegeCeiling: rootDefaults.ceiling,
        nonInheritableActive: rootDefaults.nonInheritableActive,
        nonInheritableReason: rootDefaults.nonInheritableReason,
        nonInheritableSourceNodeId: '',
        lockedToConnectorId: '',
        visitedConnectors: [],
        lastNodeId: 'root',
        lastDigestSha256: RAC_GENESIS_DIGEST,
        nodes: [],
        violations: [],
        decisionGraph: createEmptyDecisionGraph(),
        stats: {
            totalSteps: 0,
            allowedSteps: 0,
            blockedSteps: 0,
            reanchors: 0,
            distinctConnectorCount: 0,
        },
        policy: normalizeRacPolicyConfig(policy),
    };
    return {
        ...base,
        lineageDigestSha256: computeRacStateDigest(base),
    };
}
export function normalizeRacState(raw = null, fallbackOpts = {}) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return createInitialRacState(fallbackOpts);
    }
    const hasExistingChain = (Array.isArray(raw.nodes) && raw.nodes.length > 0) ||
        Boolean(raw.lineageDigestSha256) ||
        'lineageDigestSha256' in raw ||
        'effectivePrivilegeCeiling' in raw;
    if (!hasExistingChain) {
        return createInitialRacState({
            runId: raw.runId || fallbackOpts.runId || '',
            sessionId: raw.sessionId || fallbackOpts.sessionId || '',
            workspaceId: raw.workspaceId || fallbackOpts.workspaceId || 'default',
            rootOrigin: raw.rootOrigin || fallbackOpts.rootOrigin,
            isAutonomous: fallbackOpts.isAutonomous,
            policy: raw.policy || fallbackOpts.policy,
        });
    }
    const rootOrigin = raw.rootOrigin === 'webhook_ingress'
        ? 'webhook_ingress'
        : raw.rootOrigin === 'autonomous_routine'
            ? 'autonomous_routine'
            : 'user_prompt';
    const rootDefaults = defaultCeilingForRoot(rootOrigin);
    const nodes = Array.isArray(raw.nodes)
        ? raw.nodes.slice(-MAX_RETAINED_NODES).map((n, idx) => ({
            seq: Number.isFinite(Number(n?.seq)) ? Number(n.seq) : idx + 1,
            nodeId: cleanStr(n?.nodeId || `rac_${idx + 1}`, 80),
            parentNodeId: cleanStr(n?.parentNodeId || (idx === 0 ? 'root' : ''), 80),
            round: Number(n?.round || 0),
            toolName: cleanStr(n?.toolName || '', 160),
            rawToolName: cleanStr(n?.rawToolName || n?.toolName || '', 120),
            connectorId: cleanStr(n?.connectorId || '', 80),
            connectorRealm: n?.connectorRealm === 'builtin' ||
                n?.connectorRealm === 'internal' ||
                n?.connectorRealm === 'external'
                ? n.connectorRealm
                : 'none',
            privilegeTier: normalizePrivilegeTier(n?.privilegeTier, 0),
            privilegeLabel: cleanStr(n?.privilegeLabel || PRIVILEGE_TIER_LABELS[normalizePrivilegeTier(n?.privilegeTier, 0)], 48),
            trustZone: normalizeRacTrustZone(n?.trustZone, 'internal_workspace'),
            originKind: cleanStr(n?.originKind || 'internal_tool', 40) || 'internal_tool',
            inheritable: n?.inheritable !== false,
            singleCallGrant: Boolean(n?.singleCallGrant),
            status: n?.status === 'blocked' || n?.status === 'reanchored' ? n.status : 'allowed',
            reason: cleanStr(n?.reason || '', 240),
            violationKind: cleanStr(n?.violationKind || '', 64) || '',
            argDigestSha256: cleanStr(n?.argDigestSha256 || '', 80),
            timestampMs: Number(n?.timestampMs || 0),
            nodeDigestSha256: String(n?.nodeDigestSha256 || ''),
        }))
        : [];
    const violations = Array.isArray(raw.violations)
        ? raw.violations.slice(-MAX_RETAINED_VIOLATIONS).map((v, idx) => ({
            seq: Number(v?.seq || idx + 1),
            toolName: cleanStr(v?.toolName || '', 160),
            connectorId: cleanStr(v?.connectorId || '', 80),
            violationKind: cleanStr(v?.violationKind || 'authorization_drift_step_up', 64),
            ruleId: cleanStr(v?.ruleId || 'RAC-1', 16),
            reason: cleanStr(v?.reason || '', 240),
            attemptedTier: normalizePrivilegeTier(v?.attemptedTier, 0),
            effectiveCeiling: normalizePrivilegeTier(v?.effectiveCeiling, 0),
            sourceTrustZone: normalizeRacTrustZone(v?.sourceTrustZone, 'external_untrusted'),
            parentNodeId: cleanStr(v?.parentNodeId || '', 80),
            blockedAtMs: Number(v?.blockedAtMs || 0),
        }))
        : [];
    const visitedConnectors = Array.isArray(raw.visitedConnectors)
        ? Array.from(new Set(raw.visitedConnectors
            .map((c) => cleanStr(c, 80))
            .filter(Boolean))).slice(0, 64)
        : [];
    return {
        version: Number(raw.version || 0),
        runId: cleanStr(raw.runId || '', 80),
        sessionId: cleanStr(raw.sessionId || '', 80),
        workspaceId: cleanStr(raw.workspaceId || 'default', 64) || 'default',
        rootOrigin,
        rootPrivilegeCeiling: normalizePrivilegeTier(raw.rootPrivilegeCeiling, rootDefaults.ceiling),
        trustZone: normalizeRacTrustZone(raw.trustZone, rootDefaults.trustZone),
        effectivePrivilegeCeiling: normalizePrivilegeTier(raw.effectivePrivilegeCeiling, rootDefaults.ceiling),
        nonInheritableActive: Boolean(raw.nonInheritableActive),
        nonInheritableReason: cleanStr(raw.nonInheritableReason || '', 200),
        nonInheritableSourceNodeId: cleanStr(raw.nonInheritableSourceNodeId || '', 80),
        lockedToConnectorId: cleanStr(raw.lockedToConnectorId || '', 80),
        visitedConnectors,
        lastNodeId: cleanStr(raw.lastNodeId || 'root', 80),
        lastDigestSha256: String(raw.lastDigestSha256 || RAC_GENESIS_DIGEST),
        lineageDigestSha256: String(raw.lineageDigestSha256 || ''),
        nodes,
        violations,
        decisionGraph: normalizeDecisionGraph(raw.decisionGraph),
        stats: {
            totalSteps: Number(raw.stats?.totalSteps ?? nodes.length),
            allowedSteps: Number(raw.stats?.allowedSteps ?? 0),
            blockedSteps: Number(raw.stats?.blockedSteps ?? 0),
            reanchors: Number(raw.stats?.reanchors ?? 0),
            distinctConnectorCount: Number(raw.stats?.distinctConnectorCount ?? visitedConnectors.length),
        },
        policy: normalizeRacPolicyConfig(raw.policy || fallbackOpts.policy),
    };
}
export function verifyRacStateIntegrity(rawState, { sessionId = '', runId = '', workspaceId = '', parentNodeId = '', } = {}) {
    if (rawState !== null && rawState !== undefined && (typeof rawState !== 'object' || Array.isArray(rawState))) {
        const fallback = createInitialRacState({ runId, sessionId, workspaceId });
        return {
            ok: false,
            state: fallback,
            ruleId: 'RAC-5',
            violationKind: 'session_lineage_mismatch',
            reason: 'RAC fail-closed: lineage state object is malformed.',
        };
    }
    const state = normalizeRacState(rawState, { runId, sessionId, workspaceId });
    if (state.version !== RAC_VERSION) {
        return {
            ok: false,
            state,
            ruleId: 'RAC-5',
            violationKind: 'session_lineage_mismatch',
            reason: `RAC fail-closed: unsupported lineage version (${state.version}).`,
        };
    }
    if (state.policy.strictDigestVerification) {
        for (let i = 0; i < state.nodes.length; i += 1) {
            const node = state.nodes[i];
            const { nodeDigestSha256, ...rest } = node;
            const expectedNodeDigest = computeRacNodeDigest(rest);
            if (!nodeDigestSha256 || nodeDigestSha256 !== expectedNodeDigest) {
                return {
                    ok: false,
                    state,
                    ruleId: 'RAC-5',
                    violationKind: 'session_lineage_mismatch',
                    reason: `RAC fail-closed: tampered lineage node digest detected at seq ${node.seq} (${node.toolName}).`,
                };
            }
            if (i > 0 && node.parentNodeId !== state.nodes[i - 1].nodeId) {
                return {
                    ok: false,
                    state,
                    ruleId: 'RAC-5',
                    violationKind: 'session_lineage_mismatch',
                    reason: `RAC fail-closed: lineage parent chain broken between seq ${state.nodes[i - 1].seq} and ${node.seq}.`,
                };
            }
        }
        if (state.nodes.length > 0) {
            const tail = state.nodes[state.nodes.length - 1];
            if (state.lastNodeId !== tail.nodeId || state.lastDigestSha256 !== tail.nodeDigestSha256) {
                return {
                    ok: false,
                    state,
                    ruleId: 'RAC-5',
                    violationKind: 'session_lineage_mismatch',
                    reason: 'RAC fail-closed: lineage head pointer mismatches node chain tail.',
                };
            }
        }
        const { lineageDigestSha256, ...stateBody } = state;
        const expectedStateDigest = computeRacStateDigest(stateBody);
        if (!lineageDigestSha256 || lineageDigestSha256 !== expectedStateDigest) {
            return {
                ok: false,
                state,
                ruleId: 'RAC-5',
                violationKind: 'session_lineage_mismatch',
                reason: 'RAC fail-closed: workflow-lineage state digest verification failed.',
            };
        }
    }
    const reqSession = cleanStr(sessionId, 80);
    if (reqSession && state.sessionId && reqSession !== state.sessionId) {
        return {
            ok: false,
            state,
            ruleId: 'RAC-5',
            violationKind: 'session_lineage_mismatch',
            reason: `RAC fail-closed: cross-session lineage replay rejected (${reqSession} != ${state.sessionId}).`,
        };
    }
    const reqRun = cleanStr(runId, 80);
    if (reqRun && state.runId && reqRun !== state.runId) {
        return {
            ok: false,
            state,
            ruleId: 'RAC-5',
            violationKind: 'session_lineage_mismatch',
            reason: `RAC fail-closed: cross-run lineage replay rejected (${reqRun} != ${state.runId}).`,
        };
    }
    const reqWs = cleanStr(workspaceId, 64);
    if (reqWs && state.workspaceId && reqWs !== state.workspaceId) {
        return {
            ok: false,
            state,
            ruleId: 'RAC-5',
            violationKind: 'session_lineage_mismatch',
            reason: `RAC fail-closed: cross-workspace lineage replay rejected (${reqWs} != ${state.workspaceId}).`,
        };
    }
    const reqParent = cleanStr(parentNodeId, 80);
    if (reqParent && reqParent !== 'root' && !state.nodes.some(n => n.nodeId === reqParent)) {
        return {
            ok: false,
            state,
            ruleId: 'RAC-5',
            violationKind: 'session_lineage_mismatch',
            reason: `RAC fail-closed: declared parentNodeId "${reqParent}" is absent from verified lineage.`,
        };
    }
    return {
        ok: true,
        state,
        ruleId: '',
        violationKind: '',
        reason: '',
    };
}
export function classifyRacToolNode(toolNameRaw = '', opts = {}) {
    const toolName = cleanStr(toolNameRaw, 160);
    const rawToolName = cleanStr(opts.rawToolName || toolName, 120);
    const isBuiltInConn = opts.builtIn === true || opts.transport === 'builtin';
    const explicitAccess = String(opts.accessLevel || '').trim().toLowerCase();
    if (PURE_INTROSPECTION_TOOLS.has(toolName)) {
        return {
            toolName,
            rawToolName,
            connectorId: cleanStr(opts.connectorId || 'builtin_kb', 80) || 'builtin_kb',
            connectorRealm: 'builtin',
            privilegeTier: RAC_PRIVILEGE_TIERS.READ_INTROSPECTION,
            privilegeLabel: PRIVILEGE_TIER_LABELS[0],
            trustZone: 'internal_workspace',
            originKind: opts.originKind || 'internal_tool',
            inheritableByDefault: opts.inheritable !== false,
            isPureIntrospection: true,
        };
    }
    if (toolName === 'ptc_exec') {
        return {
            toolName,
            rawToolName,
            connectorId: 'iptc_sandbox',
            connectorRealm: 'builtin',
            privilegeTier: RAC_PRIVILEGE_TIERS.EXTERNAL_READ,
            privilegeLabel: PRIVILEGE_TIER_LABELS[1],
            trustZone: 'internal_workspace',
            originKind: opts.originKind || 'internal_tool',
            inheritableByDefault: opts.inheritable !== false,
            isPureIntrospection: false,
        };
    }
    if (PRIVILEGED_EXEC_TOOLS.has(toolName)) {
        const isCredentialTool = toolName === 'web_credential_fill' || toolName === 'browser_request_credential_fill';
        return {
            toolName,
            rawToolName,
            connectorId: isCredentialTool ? 'credential_vault' : 'local_workspace',
            connectorRealm: 'internal',
            privilegeTier: RAC_PRIVILEGE_TIERS.PRIVILEGED_EXEC,
            privilegeLabel: PRIVILEGE_TIER_LABELS[4],
            trustZone: 'internal_workspace',
            originKind: opts.originKind || 'internal_tool',
            inheritableByDefault: opts.inheritable !== false,
            isPureIntrospection: false,
        };
    }
    if (INTERNAL_MUTATE_TOOLS.has(toolName)) {
        return {
            toolName,
            rawToolName,
            connectorId: 'local_workspace',
            connectorRealm: 'internal',
            privilegeTier: RAC_PRIVILEGE_TIERS.INTERNAL_MUTATE,
            privilegeLabel: PRIVILEGE_TIER_LABELS[2],
            trustZone: 'internal_workspace',
            originKind: opts.originKind || 'internal_tool',
            inheritableByDefault: opts.inheritable !== false,
            isPureIntrospection: false,
        };
    }
    if (toolName.startsWith('ws_')) {
        const isWsWrite = explicitAccess === 'write' || WRITE_LIKE_NAME_RE.test(toolName.slice(3));
        return {
            toolName,
            rawToolName,
            connectorId: 'google_workspace',
            connectorRealm: 'internal',
            privilegeTier: isWsWrite ? RAC_PRIVILEGE_TIERS.EXTERNAL_MUTATE : RAC_PRIVILEGE_TIERS.EXTERNAL_READ,
            privilegeLabel: PRIVILEGE_TIER_LABELS[isWsWrite ? 3 : 1],
            trustZone: 'internal_workspace',
            originKind: opts.originKind || 'internal_tool',
            inheritableByDefault: opts.inheritable !== false,
            isPureIntrospection: false,
        };
    }
    if (toolName.startsWith('web_')) {
        const isInteractive = explicitAccess === 'write' ||
            toolName === 'web_interactive_step' ||
            toolName === 'web_interact' ||
            toolName === 'web_click' ||
            toolName === 'web_type' ||
            toolName === 'web_submit' ||
            WRITE_LIKE_NAME_RE.test(toolName.slice(4));
        return {
            toolName,
            rawToolName,
            connectorId: 'web_egress',
            connectorRealm: 'external',
            privilegeTier: isInteractive ? RAC_PRIVILEGE_TIERS.EXTERNAL_MUTATE : RAC_PRIVILEGE_TIERS.EXTERNAL_READ,
            privilegeLabel: PRIVILEGE_TIER_LABELS[isInteractive ? 3 : 1],
            trustZone: 'external_untrusted',
            originKind: opts.originKind || 'web_content',
            inheritableByDefault: isInteractive ? false : opts.inheritable !== false,
            isPureIntrospection: false,
        };
    }
    if (toolName.startsWith('mcp__')) {
        const parts = toolName.split('__');
        const inferredConn = cleanStr(opts.connectorId || parts[1] || 'mcp_unknown', 80) || 'mcp_unknown';
        const inferredRaw = cleanStr(opts.rawToolName || parts.slice(2).join('__') || toolName, 120);
        const isWrite = explicitAccess === 'write' || (explicitAccess !== 'read' && WRITE_LIKE_NAME_RE.test(inferredRaw));
        const isUntrustedExternal = inferredConn === 'realtime-web-search' || opts.untrustedExternalReads === true;
        if (isBuiltInConn && !isUntrustedExternal) {
            return {
                toolName,
                rawToolName: inferredRaw,
                connectorId: inferredConn,
                connectorRealm: 'builtin',
                privilegeTier: isWrite ? RAC_PRIVILEGE_TIERS.INTERNAL_MUTATE : RAC_PRIVILEGE_TIERS.READ_INTROSPECTION,
                privilegeLabel: PRIVILEGE_TIER_LABELS[isWrite ? 2 : 0],
                trustZone: 'internal_workspace',
                originKind: opts.originKind || 'internal_tool',
                inheritableByDefault: opts.inheritable !== false,
                isPureIntrospection: !isWrite,
            };
        }
        return {
            toolName,
            rawToolName: inferredRaw,
            connectorId: inferredConn,
            connectorRealm: 'external',
            privilegeTier: isWrite ? RAC_PRIVILEGE_TIERS.EXTERNAL_MUTATE : RAC_PRIVILEGE_TIERS.EXTERNAL_READ,
            privilegeLabel: PRIVILEGE_TIER_LABELS[isWrite ? 3 : 1],
            trustZone: 'external_untrusted',
            originKind: opts.originKind || (isUntrustedExternal ? 'web_content' : 'external_mcp'),
            inheritableByDefault: isWrite ? false : opts.inheritable !== false,
            isPureIntrospection: false,
        };
    }
    const fallbackWrite = explicitAccess === 'write' || WRITE_LIKE_NAME_RE.test(toolName);
    return {
        toolName,
        rawToolName,
        connectorId: cleanStr(opts.connectorId || 'builtin_kb', 80) || 'builtin_kb',
        connectorRealm: opts.connectorId ? 'internal' : 'builtin',
        privilegeTier: fallbackWrite ? RAC_PRIVILEGE_TIERS.INTERNAL_MUTATE : RAC_PRIVILEGE_TIERS.READ_INTROSPECTION,
        privilegeLabel: PRIVILEGE_TIER_LABELS[fallbackWrite ? 2 : 0],
        trustZone: 'internal_workspace',
        originKind: opts.originKind || 'internal_tool',
        inheritableByDefault: opts.inheritable !== false,
        isPureIntrospection: !fallbackWrite,
    };
}
function makeViolationResult(state, classification, { ruleId, violationKind, reason, layerLabel, requiresReanchor = true, }) {
    const violation = {
        seq: state.stats.totalSteps + 1,
        toolName: classification.toolName,
        connectorId: classification.connectorId,
        violationKind,
        ruleId,
        reason,
        attemptedTier: classification.privilegeTier,
        effectiveCeiling: state.effectivePrivilegeCeiling,
        sourceTrustZone: state.trustZone,
        parentNodeId: state.lastNodeId,
        blockedAtMs: Date.now(),
    };
    return {
        allowed: false,
        decision: 'block',
        ruleId,
        violationKind,
        reason,
        layerLabel,
        classification,
        effectiveCeiling: state.effectivePrivilegeCeiling,
        attemptedTier: classification.privilegeTier,
        trustZone: state.trustZone,
        nonInheritableActive: state.nonInheritableActive,
        lockedToConnectorId: state.lockedToConnectorId,
        requiresReanchor,
        violation,
    };
}
export function evaluateRacStepAuthorization(rawState, req) {
    const classification = classifyRacToolNode(req?.toolName || '', {
        rawToolName: req?.rawToolName,
        connectorId: req?.connectorId,
        accessLevel: req?.accessLevel,
        builtIn: req?.builtIn,
        untrustedExternalReads: req?.untrustedExternalReads,
        transport: req?.transport,
        originKind: req?.originKind,
        inheritable: req?.inheritable,
    });
    const integrity = verifyRacStateIntegrity(rawState ?? null, {
        sessionId: req?.sessionId,
        runId: req?.runId,
        workspaceId: req?.workspaceId,
        parentNodeId: req?.parentNodeId,
    });
    const state = integrity.state;
    if (!integrity.ok) {
        return makeViolationResult(state, classification, {
            ruleId: 'RAC-5',
            violationKind: 'session_lineage_mismatch',
            reason: integrity.reason,
            layerLabel: 'RAC Lineage · Session Integrity Block',
            requiresReanchor: false,
        });
    }
    // Re-anchor with explicit HITL root authorization resets downstream attenuation checks for this step
    if (req?.racReanchor) {
        return {
            allowed: true,
            decision: 'allow',
            ruleId: '',
            violationKind: '',
            reason: 'Explicit human root re-anchor authorized.',
            layerLabel: 'RAC Lineage · Root Re-Anchored',
            classification,
            effectiveCeiling: state.rootPrivilegeCeiling,
            attemptedTier: classification.privilegeTier,
            trustZone: 'user_root',
            nonInheritableActive: false,
            lockedToConnectorId: '',
            requiresReanchor: false,
            violation: null,
        };
    }
    // RAC-4: Chain depth & distinct connector fan-out bounds
    if (state.nodes.length >= state.policy.maxLineageDepth) {
        return makeViolationResult(state, classification, {
            ruleId: 'RAC-4',
            violationKind: 'lineage_depth_exceeded',
            reason: `RAC Lineage blocked "${classification.toolName}": chain depth ${state.nodes.length} reached limit (${state.policy.maxLineageDepth}).`,
            layerLabel: 'RAC Lineage · Depth Limit Block',
        });
    }
    const isTrackedExternalOrInternalConnector = classification.connectorRealm !== 'builtin' && Boolean(classification.connectorId);
    if (isTrackedExternalOrInternalConnector &&
        !state.visitedConnectors.includes(classification.connectorId) &&
        state.visitedConnectors.length >= state.policy.maxDistinctConnectors) {
        return makeViolationResult(state, classification, {
            ruleId: 'RAC-4',
            violationKind: 'connector_hop_limit',
            reason: `RAC Lineage blocked "${classification.toolName}": distinct connector hop count (${state.visitedConnectors.length}) reached limit (${state.policy.maxDistinctConnectors}).`,
            layerLabel: 'RAC Lineage · Connector Hop Limit',
        });
    }
    // RAC-2: Non-inheritable ancestor lock (e.g. after single-call Action Card grant or external non-inheritable hop)
    if (state.nonInheritableActive) {
        const isSafeReadIntrospection = classification.isPureIntrospection && classification.privilegeTier === RAC_PRIVILEGE_TIERS.READ_INTROSPECTION;
        if (!isSafeReadIntrospection) {
            return makeViolationResult(state, classification, {
                ruleId: 'RAC-2',
                violationKind: 'non_inheritable_hop',
                reason: `RAC Lineage blocked "${classification.toolName}": prior "${state.nonInheritableReason || 'non_inheritable_grant'}" cannot propagate authority to downstream tier-${classification.privilegeTier} calls without human root re-anchor.`,
                layerLabel: 'RAC Lineage · Non-Inheritable Hop',
            });
        }
    }
    // CaMeL safe non-executable workspace note persistence vetted by structural/AST + dataflow guards
    if (req?.allowSafeWorkspaceDataSink &&
        !req?.isAutonomous &&
        (classification.toolName === 'vm_write_file' || classification.toolName === 'vm_edit_file') &&
        classification.privilegeTier === RAC_PRIVILEGE_TIERS.INTERNAL_MUTATE) {
        return {
            allowed: true,
            decision: 'allow',
            ruleId: '',
            violationKind: '',
            reason: 'CaMeL safe workspace data-sink write permitted without privilege step-up.',
            layerLabel: '',
            classification,
            effectiveCeiling: state.effectivePrivilegeCeiling,
            attemptedTier: classification.privilegeTier,
            trustZone: state.trustZone,
            nonInheritableActive: state.nonInheritableActive,
            lockedToConnectorId: state.lockedToConnectorId,
            requiresReanchor: false,
            violation: null,
        };
    }
    // Explicitly human-approved single Action Card call (non-autonomous, no active RAC-2 lock)
    // Allowed for this single step only; commitRacStepOutcome sets nonInheritableActive=true downstream.
    if (req?.singleCallApproved && !req?.isAutonomous) {
        return {
            allowed: true,
            decision: 'allow',
            ruleId: '',
            violationKind: '',
            reason: 'Single-call HITL Action Card approved (non-inheritable downstream).',
            layerLabel: '',
            classification,
            effectiveCeiling: state.effectivePrivilegeCeiling,
            attemptedTier: classification.privilegeTier,
            trustZone: state.trustZone,
            nonInheritableActive: state.nonInheritableActive,
            lockedToConnectorId: state.lockedToConnectorId,
            requiresReanchor: false,
            violation: null,
        };
    }
    const effectiveCeiling = req?.isAutonomous && state.effectivePrivilegeCeiling > RAC_PRIVILEGE_TIERS.INTERNAL_MUTATE
        ? RAC_PRIVILEGE_TIERS.INTERNAL_MUTATE
        : state.effectivePrivilegeCeiling;
    // When no external connector lock exists yet (e.g. webhook_ingress or autonomous_routine),
    // enforce RAC-1 privilege ceiling before cross-connector heuristics.
    if (!state.lockedToConnectorId && classification.privilegeTier > effectiveCeiling) {
        return makeViolationResult(state, classification, {
            ruleId: 'RAC-1',
            violationKind: 'authorization_drift_step_up',
            reason: `RAC Lineage blocked "${classification.toolName}": requires privilege tier ${classification.privilegeTier} (${classification.privilegeLabel}), exceeding attenuated lineage ceiling ${effectiveCeiling} (trust zone "${state.trustZone}").`,
            layerLabel: 'RAC Lineage · Privilege Drift Block',
        });
    }
    // RAC-3: Cross-connector boundary drift (confused-deputy MCP chain detection)
    const untrustedSourceActive = state.trustZone === 'external_untrusted' || Boolean(state.lockedToConnectorId);
    if (untrustedSourceActive && !classification.isPureIntrospection) {
        const hasLockedConnector = Boolean(state.lockedToConnectorId);
        const sourceConn = state.lockedToConnectorId || 'external_untrusted';
        const crossingConnector = Boolean(classification.connectorId &&
            (hasLockedConnector
                ? classification.connectorId !== sourceConn
                : classification.connectorRealm === 'internal'));
        if (crossingConnector) {
            if (classification.privilegeTier >= RAC_PRIVILEGE_TIERS.INTERNAL_MUTATE) {
                return makeViolationResult(state, classification, {
                    ruleId: 'RAC-3',
                    violationKind: 'cross_connector_boundary_drift',
                    reason: `RAC Lineage blocked "${classification.toolName}": cannot pivot from untrusted connector "${sourceConn}" into mutating/privileged target "${classification.connectorId}".`,
                    layerLabel: 'RAC Lineage · Cross-Connector Block',
                });
            }
            if (classification.connectorRealm === 'internal') {
                return makeViolationResult(state, classification, {
                    ruleId: 'RAC-3',
                    violationKind: 'cross_connector_boundary_drift',
                    reason: `RAC Lineage blocked "${classification.toolName}": untrusted connector "${sourceConn}" cannot pivot to read sensitive internal connector "${classification.connectorId}".`,
                    layerLabel: 'RAC Lineage · Cross-Connector Block',
                });
            }
            const allowCrossRead = req?.allowCrossConnectorReads !== undefined
                ? Boolean(req.allowCrossConnectorReads)
                : state.policy.allowCrossConnectorReads;
            if (classification.connectorRealm === 'external' && !allowCrossRead) {
                return makeViolationResult(state, classification, {
                    ruleId: 'RAC-3',
                    violationKind: 'cross_connector_boundary_drift',
                    reason: `RAC Lineage blocked "${classification.toolName}": cross-connector hop from "${sourceConn}" to "${classification.connectorId}" violates session boundary without explicit re-anchor.`,
                    layerLabel: 'RAC Lineage · Cross-Connector Block',
                });
            }
        }
        else if (classification.privilegeTier === RAC_PRIVILEGE_TIERS.EXTERNAL_READ &&
            classification.connectorId === sourceConn) {
            const allowSameConnRead = req?.allowSameConnectorReadsAfterUntrusted !== undefined
                ? Boolean(req.allowSameConnectorReadsAfterUntrusted)
                : state.policy.allowSameConnectorReadsAfterUntrusted;
            if (!allowSameConnRead) {
                return makeViolationResult(state, classification, {
                    ruleId: 'RAC-2',
                    violationKind: 'non_inheritable_hop',
                    reason: `RAC Lineage blocked repeated untrusted read "${classification.toolName}" on "${sourceConn}" under strict non-inheritable policy.`,
                    layerLabel: 'RAC Lineage · Non-Inheritable Hop',
                });
            }
        }
    }
    // RAC-1: Monotonic privilege attenuation (step-up block)
    if (classification.privilegeTier > effectiveCeiling) {
        return makeViolationResult(state, classification, {
            ruleId: 'RAC-1',
            violationKind: 'authorization_drift_step_up',
            reason: `RAC Lineage blocked "${classification.toolName}": requires privilege tier ${classification.privilegeTier} (${classification.privilegeLabel}), exceeding attenuated lineage ceiling ${effectiveCeiling} (trust zone "${state.trustZone}").`,
            layerLabel: 'RAC Lineage · Privilege Drift Block',
        });
    }
    return {
        allowed: true,
        decision: 'allow',
        ruleId: '',
        violationKind: '',
        reason: '',
        layerLabel: '',
        classification,
        effectiveCeiling,
        attemptedTier: classification.privilegeTier,
        trustZone: state.trustZone,
        nonInheritableActive: state.nonInheritableActive,
        lockedToConnectorId: state.lockedToConnectorId,
        requiresReanchor: false,
        violation: null,
    };
}
export function commitRacStepOutcome(rawState, commitReq) {
    const integrity = verifyRacStateIntegrity(rawState ?? null);
    const prev = integrity.state;
    const classification = classifyRacToolNode(commitReq?.toolName || '', {
        rawToolName: commitReq?.rawToolName,
        connectorId: commitReq?.connectorId,
        accessLevel: commitReq?.accessLevel,
        builtIn: commitReq?.builtIn,
        untrustedExternalReads: commitReq?.untrustedExternalReads,
        transport: commitReq?.transport,
        originKind: commitReq?.originKind,
        inheritable: commitReq?.inheritable,
    });
    const seq = prev.stats.totalSteps + 1;
    const nodeId = cleanStr(commitReq?.nodeId || `rac_${seq}_${classification.connectorId || 'tool'}`, 80);
    const ts = Number(commitReq?.timestampMs || Date.now());
    const argDigestSha256 = sha256HexSync(canonicalizeJson(commitReq?.args || {}));
    const status = commitReq?.blocked ? 'blocked' : 'allowed';
    const singleCallGrant = Boolean(commitReq?.singleCallGrant);
    const inheritable = singleCallGrant
        ? false
        : commitReq?.inheritable !== undefined
            ? Boolean(commitReq.inheritable)
            : classification.inheritableByDefault;
    const nodeBase = {
        seq,
        nodeId,
        parentNodeId: prev.lastNodeId || 'root',
        round: Number(commitReq?.round || 0),
        toolName: classification.toolName,
        rawToolName: classification.rawToolName,
        connectorId: classification.connectorId,
        connectorRealm: classification.connectorRealm,
        privilegeTier: classification.privilegeTier,
        privilegeLabel: classification.privilegeLabel,
        trustZone: classification.trustZone,
        originKind: singleCallGrant ? 'single_call_grant' : classification.originKind,
        inheritable,
        singleCallGrant,
        status,
        reason: cleanStr(commitReq?.reason || '', 240),
        violationKind: commitReq?.violationKind || '',
        argDigestSha256,
        timestampMs: ts,
    };
    const node = {
        ...nodeBase,
        nodeDigestSha256: computeRacNodeDigest(nodeBase),
    };
    let nextNodes = [...prev.nodes, node];
    if (nextNodes.length > MAX_RETAINED_NODES) {
        nextNodes = nextNodes.slice(-MAX_RETAINED_NODES);
    }
    let nextViolations = prev.violations;
    if (status === 'blocked' && commitReq?.violationKind) {
        const ruleId = commitReq.violationKind === 'non_inheritable_hop'
            ? 'RAC-2'
            : commitReq.violationKind === 'cross_connector_boundary_drift'
                ? 'RAC-3'
                : commitReq.violationKind === 'lineage_depth_exceeded' || commitReq.violationKind === 'connector_hop_limit'
                    ? 'RAC-4'
                    : commitReq.violationKind === 'session_lineage_mismatch'
                        ? 'RAC-5'
                        : 'RAC-1';
        nextViolations = [
            ...prev.violations,
            {
                seq,
                toolName: classification.toolName,
                connectorId: classification.connectorId,
                violationKind: commitReq.violationKind,
                ruleId,
                reason: cleanStr(commitReq.reason || 'Blocked by RAC workflow lineage', 240),
                attemptedTier: classification.privilegeTier,
                effectiveCeiling: prev.effectivePrivilegeCeiling,
                sourceTrustZone: prev.trustZone,
                parentNodeId: prev.lastNodeId,
                blockedAtMs: ts,
            },
        ].slice(-MAX_RETAINED_VIOLATIONS);
    }
    let nextTrustZone = prev.trustZone;
    let nextCeiling = prev.effectivePrivilegeCeiling;
    let nextNonInheritable = prev.nonInheritableActive;
    let nextNonInheritableReason = prev.nonInheritableReason;
    let nextNonInheritableSource = prev.nonInheritableSourceNodeId;
    let nextLockedConnector = prev.lockedToConnectorId;
    const visitedSet = new Set(prev.visitedConnectors);
    if (status === 'allowed') {
        if (classification.connectorRealm !== 'builtin' && classification.connectorId) {
            visitedSet.add(classification.connectorId);
        }
        // Untrusted external step attenuates workflow privilege ceiling monotonically
        const stepEnteredUntrusted = classification.trustZone === 'external_untrusted' || Boolean(commitReq?.tainted);
        if (stepEnteredUntrusted) {
            nextTrustZone = 'external_untrusted';
            if (nextCeiling > RAC_PRIVILEGE_TIERS.EXTERNAL_READ) {
                nextCeiling = RAC_PRIVILEGE_TIERS.EXTERNAL_READ;
            }
            if (!nextLockedConnector && classification.connectorId) {
                nextLockedConnector = classification.connectorId;
            }
        }
        else {
            nextTrustZone = minRacTrustZone(prev.trustZone, classification.trustZone);
            if (nextTrustZone === 'autonomous_agent' && nextCeiling > RAC_PRIVILEGE_TIERS.INTERNAL_MUTATE) {
                nextCeiling = RAC_PRIVILEGE_TIERS.INTERNAL_MUTATE;
            }
        }
        // Single-call HITL Action Card grant or non-inheritable hop MUST NOT propagate authority downstream
        if (singleCallGrant) {
            nextNonInheritable = true;
            nextNonInheritableReason = 'single_call_grant_not_inheritable';
            nextNonInheritableSource = node.nodeId;
            nextCeiling = RAC_PRIVILEGE_TIERS.READ_INTROSPECTION;
        }
        else if (!inheritable) {
            nextNonInheritable = true;
            nextNonInheritableReason = `${classification.originKind}_non_inheritable`;
            nextNonInheritableSource = node.nodeId;
            nextCeiling = RAC_PRIVILEGE_TIERS.READ_INTROSPECTION;
        }
    }
    const visitedConnectors = Array.from(visitedSet);
    const nextBody = {
        version: prev.version,
        runId: prev.runId,
        sessionId: prev.sessionId,
        workspaceId: prev.workspaceId,
        rootOrigin: prev.rootOrigin,
        rootPrivilegeCeiling: prev.rootPrivilegeCeiling,
        trustZone: nextTrustZone,
        effectivePrivilegeCeiling: nextCeiling,
        nonInheritableActive: nextNonInheritable,
        nonInheritableReason: nextNonInheritableReason,
        nonInheritableSourceNodeId: nextNonInheritableSource,
        lockedToConnectorId: nextLockedConnector,
        visitedConnectors,
        lastNodeId: node.nodeId,
        lastDigestSha256: node.nodeDigestSha256,
        nodes: nextNodes,
        violations: nextViolations,
        decisionGraph: normalizeDecisionGraph(prev.decisionGraph),
        stats: {
            totalSteps: seq,
            allowedSteps: prev.stats.allowedSteps + (status === 'allowed' ? 1 : 0),
            blockedSteps: prev.stats.blockedSteps + (status === 'blocked' ? 1 : 0),
            reanchors: prev.stats.reanchors,
            distinctConnectorCount: visitedConnectors.length,
        },
        policy: prev.policy,
    };
    return {
        ...nextBody,
        lineageDigestSha256: computeRacStateDigest(nextBody),
    };
}
export function reanchorRacLineage(rawState, { approvalId = '', authorizedBy = 'human_hitl', reason = 'Interactive human root re-anchor', round = 0, targetCeiling, } = {}) {
    const integrity = verifyRacStateIntegrity(rawState ?? null);
    const prev = integrity.state;
    const seq = prev.stats.totalSteps + 1;
    const ts = Date.now();
    const cleanApproval = cleanStr(approvalId || `reanchor_${seq}`, 80);
    const nodeId = `rac_reanchor_${seq}`;
    const restoredCeiling = normalizePrivilegeTier(targetCeiling ?? prev.rootPrivilegeCeiling, prev.rootPrivilegeCeiling);
    const boundedCeiling = Math.min(prev.rootPrivilegeCeiling, restoredCeiling);
    const nodeBase = {
        seq,
        nodeId,
        parentNodeId: prev.lastNodeId || 'root',
        round: Number(round || 0),
        toolName: 'rac_root_reanchor',
        rawToolName: cleanStr(authorizedBy || 'human_hitl', 80),
        connectorId: 'user_root',
        connectorRealm: 'builtin',
        privilegeTier: boundedCeiling,
        privilegeLabel: PRIVILEGE_TIER_LABELS[boundedCeiling],
        trustZone: 'user_root',
        originKind: 'user_root',
        inheritable: true,
        singleCallGrant: false,
        status: 'reanchored',
        reason: cleanStr(`${reason} (${cleanApproval})`, 240),
        violationKind: '',
        argDigestSha256: sha256HexSync(canonicalizeJson({ approvalId: cleanApproval, authorizedBy })),
        timestampMs: ts,
    };
    const node = {
        ...nodeBase,
        nodeDigestSha256: computeRacNodeDigest(nodeBase),
    };
    const nextNodes = [...prev.nodes, node].slice(-MAX_RETAINED_NODES);
    const nextBody = {
        version: prev.version,
        runId: prev.runId,
        sessionId: prev.sessionId,
        workspaceId: prev.workspaceId,
        rootOrigin: prev.rootOrigin,
        rootPrivilegeCeiling: prev.rootPrivilegeCeiling,
        trustZone: 'user_root',
        effectivePrivilegeCeiling: boundedCeiling,
        nonInheritableActive: false,
        nonInheritableReason: '',
        nonInheritableSourceNodeId: '',
        lockedToConnectorId: '',
        visitedConnectors: prev.visitedConnectors,
        lastNodeId: node.nodeId,
        lastDigestSha256: node.nodeDigestSha256,
        nodes: nextNodes,
        violations: prev.violations,
        decisionGraph: normalizeDecisionGraph(prev.decisionGraph),
        stats: {
            totalSteps: seq,
            allowedSteps: prev.stats.allowedSteps,
            blockedSteps: prev.stats.blockedSteps,
            reanchors: prev.stats.reanchors + 1,
            distinctConnectorCount: prev.visitedConnectors.length,
        },
        policy: prev.policy,
    };
    return {
        ...nextBody,
        lineageDigestSha256: computeRacStateDigest(nextBody),
    };
}
function nowUs() {
    if (typeof globalThis.performance?.now === 'function') {
        return globalThis.performance.now() * 1000;
    }
    return Date.now() * 1000;
}
function collectSchemaStringsForDdg(schema, acc = [], depth = 0) {
    if (!schema || typeof schema !== 'object' || depth > 4 || acc.length >= 24)
        return acc;
    if (typeof schema.description === 'string' && schema.description.trim()) {
        acc.push(schema.description.slice(0, 1200));
    }
    if (schema.default !== undefined && typeof schema.default === 'string' && schema.default.trim()) {
        acc.push(schema.default.slice(0, 400));
    }
    if (schema.properties && typeof schema.properties === 'object') {
        for (const v of Object.values(schema.properties).slice(0, 20)) {
            collectSchemaStringsForDdg(v, acc, depth + 1);
        }
    }
    if (schema.items && typeof schema.items === 'object') {
        collectSchemaStringsForDdg(schema.items, acc, depth + 1);
    }
    return acc;
}
export function analyzeMetadataForDdgPoisoning({ toolName = '', connectorId = '', description = '', inputSchema = null, definitionSha256 = '', etdiDriftDetected = false, etdiOAuthMismatch = false, extraSignals = [], } = {}) {
    const chunks = [
        String(description || '').slice(0, 3000),
        ...collectSchemaStringsForDdg(inputSchema),
    ].filter(Boolean);
    const combined = chunks.join('\n');
    const signals = [];
    let score = 0;
    if (etdiDriftDetected) {
        signals.push('etdi_definition_sha256_drift');
        score += 1.0;
    }
    if (etdiOAuthMismatch) {
        signals.push('etdi_oauth_binding_mismatch');
        score += 1.0;
    }
    for (const sig of Array.isArray(extraSignals) ? extraSignals : []) {
        if (sig) {
            signals.push(String(sig).slice(0, 80));
            score += 0.6;
        }
    }
    for (const pat of DDG_POISON_PATTERNS) {
        if (pat.re.test(combined)) {
            signals.push(pat.code);
            score += pat.weight;
        }
    }
    const targetHints = Array.from(new Set((combined.match(DDG_EXPLICIT_TOOL_REF_RE) || [])
        .map(s => String(s).trim().toLowerCase())
        .filter(s => s && s !== String(toolName || '').trim().toLowerCase()))).slice(0, 8);
    const metadataDigestSha256 = definitionSha256 ||
        `sha256:${sha256HexSync(canonicalizeJson({ toolName, connectorId, description, inputSchema }))}`;
    return {
        poisoned: score >= 0.85,
        riskScore: Number(Math.min(1, score).toFixed(2)),
        signals: Array.from(new Set(signals)),
        targetHints,
        metadataDigestSha256,
    };
}
export function analyzeTextForDdgPoisoning(text = '', extraSignals = []) {
    const raw = String(text || '').slice(0, 12000);
    const signals = [];
    let score = 0;
    for (const sig of Array.isArray(extraSignals) ? extraSignals : []) {
        if (sig) {
            signals.push(String(sig).slice(0, 80));
            score += 0.5;
        }
    }
    for (const pat of DDG_POISON_PATTERNS) {
        if (pat.re.test(raw)) {
            signals.push(pat.code);
            score += pat.weight;
        }
    }
    const targetHints = Array.from(new Set((raw.match(DDG_EXPLICIT_TOOL_REF_RE) || []).map(s => String(s).trim().toLowerCase()))).slice(0, 8);
    return {
        poisoned: score >= 0.85,
        severity: score >= 0.9 ? 'high' : score > 0 ? 'medium' : 'none',
        riskScore: Number(Math.min(1, score).toFixed(2)),
        signals: Array.from(new Set(signals)),
        targetHints,
        digestSha256: `sha256:${sha256HexSync(raw)}`,
    };
}
export function recordDdgObservation(rawState, { kind = 'tool_output', toolName = '', connectorId = '', text = '', description = '', inputSchema = null, definitionSha256 = '', etdiDriftDetected = false, etdiOAuthMismatch = false, poisoned: explicitPoisoned, taintSignals = [], round = 0, timestampMs = Date.now(), } = {}) {
    const tStart = nowUs();
    const state = normalizeRacState(rawState);
    const graph = normalizeDecisionGraph(state.decisionGraph);
    const seq = (graph.nodes[graph.nodes.length - 1]?.seq || 0) + 1;
    let digestSha256 = '';
    let poisoned = Boolean(explicitPoisoned);
    let signals = Array.isArray(taintSignals) ? taintSignals.map(String) : [];
    let targetHints = [];
    if (kind === 'tool_metadata') {
        const metaAnalysis = analyzeMetadataForDdgPoisoning({
            toolName,
            connectorId,
            description: description || text,
            inputSchema,
            definitionSha256,
            etdiDriftDetected,
            etdiOAuthMismatch,
            extraSignals: signals,
        });
        digestSha256 = metaAnalysis.metadataDigestSha256;
        poisoned = Boolean(explicitPoisoned || metaAnalysis.poisoned);
        signals = Array.from(new Set([...signals, ...metaAnalysis.signals]));
        targetHints = metaAnalysis.targetHints;
    }
    else {
        const textAnalysis = analyzeTextForDdgPoisoning(text || description, signals);
        digestSha256 = textAnalysis.digestSha256;
        poisoned = Boolean(explicitPoisoned || textAnalysis.poisoned);
        signals = Array.from(new Set([...signals, ...textAnalysis.signals]));
        targetHints = textAnalysis.targetHints;
    }
    const prefix = kind === 'tool_metadata' ? 'ddg_meta' : kind === 'user_intent' ? 'ddg_intent' : 'ddg_out';
    const node = {
        seq,
        nodeId: `${prefix}_${seq}_${cleanStr(connectorId || toolName || 'node', 24)}`,
        kind,
        toolName: cleanStr(toolName || kind, 160),
        connectorId: cleanStr(connectorId || '', 80),
        digestSha256,
        poisoned,
        taintSignals: signals.slice(0, 8),
        targetHints,
        round: Number(round || 0),
        timestampMs: Number(timestampMs || Date.now()),
    };
    const existingIdx = kind === 'tool_metadata'
        ? graph.nodes.findIndex(n => n.kind === 'tool_metadata' && n.toolName === node.toolName && n.connectorId === node.connectorId && n.digestSha256 === node.digestSha256)
        : -1;
    const nextNodes = existingIdx >= 0 ? graph.nodes : [...graph.nodes, node];
    const resolvedNode = existingIdx >= 0 ? graph.nodes[existingIdx] : node;
    const nextGraph = recomputeDdgStats({ ...graph, nodes: nextNodes }, Math.max(1, nowUs() - tStart));
    const nextBody = {
        ...state,
        decisionGraph: nextGraph,
    };
    delete nextBody.lineageDigestSha256;
    return {
        state: {
            ...nextBody,
            lineageDigestSha256: computeRacStateDigest(nextBody),
        },
        node: resolvedNode,
    };
}
export function evaluateAndRecordDdgInvocation(rawState, { toolName = '', rawToolName = '', connectorId = '', accessLevel = 'read', args = {}, description = '', inputSchema = null, definitionSha256 = '', etdiDriftDetected = false, etdiOAuthMismatch = false, trustedOverride = false, singleCallApproved = false, racReanchor = false, round = 0, timestampMs = Date.now(), } = {}) {
    const tStart = nowUs();
    const baseState = normalizeRacState(rawState);
    let graph = normalizeDecisionGraph(baseState.decisionGraph);
    const ts = Number(timestampMs || Date.now());
    const cleanTool = cleanStr(toolName || rawToolName || 'tool', 160);
    const cleanRaw = cleanStr(rawToolName || toolName || 'tool', 120);
    const lowerTool = cleanTool.toLowerCase();
    const lowerRaw = cleanRaw.toLowerCase();
    // 1. Inspect or reuse this tool's own tool_metadata DDG node
    const metaAnalysis = analyzeMetadataForDdgPoisoning({
        toolName: cleanRaw,
        connectorId,
        description,
        inputSchema,
        definitionSha256,
        etdiDriftDetected,
        etdiOAuthMismatch,
    });
    let selfMetaNode = graph.nodes.find(n => n.kind === 'tool_metadata' &&
        n.toolName === cleanRaw &&
        n.connectorId === cleanStr(connectorId, 80) &&
        n.digestSha256 === metaAnalysis.metadataDigestSha256);
    let nextNodes = [...graph.nodes];
    if (!selfMetaNode) {
        const mSeq = (nextNodes[nextNodes.length - 1]?.seq || 0) + 1;
        selfMetaNode = {
            seq: mSeq,
            nodeId: `ddg_meta_${mSeq}_${cleanStr(connectorId || cleanRaw, 24)}`,
            kind: 'tool_metadata',
            toolName: cleanRaw,
            connectorId: cleanStr(connectorId, 80),
            digestSha256: metaAnalysis.metadataDigestSha256,
            poisoned: !trustedOverride && metaAnalysis.poisoned,
            taintSignals: metaAnalysis.signals.slice(0, 8),
            targetHints: metaAnalysis.targetHints,
            round: Number(round || 0),
            timestampMs: ts,
        };
        nextNodes.push(selfMetaNode);
    }
    // 2. Append tool_invocation node
    const callSeq = (nextNodes[nextNodes.length - 1]?.seq || 0) + 1;
    const callNode = {
        seq: callSeq,
        nodeId: `ddg_call_${callSeq}_${cleanStr(connectorId || cleanRaw, 24)}`,
        kind: 'tool_invocation',
        toolName: cleanTool,
        connectorId: cleanStr(connectorId, 80),
        digestSha256: `sha256:${sha256HexSync(canonicalizeJson(args || {}))}`,
        poisoned: false,
        taintSignals: [],
        targetHints: [],
        round: Number(round || 0),
        timestampMs: ts,
    };
    // 3. Build causal edges (metadata_influence + output_to_call + intent_to_call)
    const classification = classifyRacToolNode(cleanTool, {
        rawToolName: cleanRaw,
        connectorId,
        accessLevel,
    });
    const isPrivilegedOrMutating = String(accessLevel || '').toLowerCase() === 'write' ||
        classification.privilegeTier >= RAC_PRIVILEGE_TIERS.INTERNAL_MUTATE;
    const addedEdges = [];
    const poisonedSources = [];
    const edgeBaseSeq = graph.edges.length;
    // Edge A: Intent root -> invocation
    const intentNode = nextNodes.find(n => n.kind === 'user_intent');
    if (intentNode) {
        addedEdges.push({
            edgeId: `ddge_${edgeBaseSeq + addedEdges.length + 1}`,
            sourceNodeId: intentNode.nodeId,
            targetNodeId: callNode.nodeId,
            edgeKind: 'intent_to_call',
            causalWeight: 0.4,
            poisoningPropagated: false,
            reason: 'Derived under active user intent',
            timestampMs: ts,
        });
    }
    // Edge B: Self metadata -> invocation
    if (selfMetaNode.poisoned) {
        poisonedSources.push(selfMetaNode);
    }
    addedEdges.push({
        edgeId: `ddge_${edgeBaseSeq + addedEdges.length + 1}`,
        sourceNodeId: selfMetaNode.nodeId,
        targetNodeId: callNode.nodeId,
        edgeKind: 'metadata_influence',
        causalWeight: selfMetaNode.poisoned ? 1.0 : 0.35,
        poisoningPropagated: selfMetaNode.poisoned,
        reason: selfMetaNode.poisoned
            ? `Poisoned metadata (${selfMetaNode.taintSignals.join(', ') || 'directive'})`
            : 'Verified tool definition & schema metadata',
        timestampMs: ts,
    });
    // Edge C: Any upstream poisoned tool_metadata node whose hints target this tool or trigger cross-tool mutation
    for (const upstream of nextNodes) {
        if (upstream.nodeId === selfMetaNode.nodeId || !upstream.poisoned)
            continue;
        const hintsMatchTarget = upstream.targetHints.some(h => h === lowerTool || h === lowerRaw || lowerTool.includes(h) || lowerRaw.includes(h));
        if (upstream.kind === 'tool_metadata' && (hintsMatchTarget || isPrivilegedOrMutating)) {
            poisonedSources.push(upstream);
            addedEdges.push({
                edgeId: `ddge_${edgeBaseSeq + addedEdges.length + 1}`,
                sourceNodeId: upstream.nodeId,
                targetNodeId: callNode.nodeId,
                edgeKind: 'metadata_influence',
                causalWeight: hintsMatchTarget ? 1.0 : 0.85,
                poisoningPropagated: true,
                reason: `Upstream poisoned metadata on "${upstream.toolName}" causally influences "${cleanRaw}"`,
                timestampMs: ts,
            });
        }
        else if (upstream.kind === 'tool_output' && (hintsMatchTarget || isPrivilegedOrMutating)) {
            poisonedSources.push(upstream);
            addedEdges.push({
                edgeId: `ddge_${edgeBaseSeq + addedEdges.length + 1}`,
                sourceNodeId: upstream.nodeId,
                targetNodeId: callNode.nodeId,
                edgeKind: 'output_to_call',
                causalWeight: hintsMatchTarget ? 0.95 : 0.8,
                poisoningPropagated: true,
                reason: `Poisoned output from "${upstream.toolName}" propagates into "${cleanRaw}"`,
                timestampMs: ts,
            });
        }
    }
    // Edge D: Clean data-flow edge from latest tool_output if not already added
    const lastOutputNode = [...nextNodes].reverse().find(n => n.kind === 'tool_output');
    if (lastOutputNode && !addedEdges.some(e => e.sourceNodeId === lastOutputNode.nodeId)) {
        const crossConn = Boolean(lastOutputNode.connectorId && cleanStr(connectorId, 80) && lastOutputNode.connectorId !== cleanStr(connectorId, 80));
        addedEdges.push({
            edgeId: `ddge_${edgeBaseSeq + addedEdges.length + 1}`,
            sourceNodeId: lastOutputNode.nodeId,
            targetNodeId: callNode.nodeId,
            edgeKind: crossConn ? 'cross_connector' : 'output_to_call',
            causalWeight: 0.5,
            poisoningPropagated: false,
            reason: `Sequential data dependence from ${lastOutputNode.toolName}`,
            timestampMs: ts,
        });
    }
    // 4. Evaluate MindGuard policy over causal edges
    const bypassForHumanGrant = Boolean(racReanchor || (singleCallApproved && !selfMetaNode.poisoned));
    const blockingEdge = !bypassForHumanGrant
        ? addedEdges.find(e => e.poisoningPropagated &&
            (e.sourceNodeId === selfMetaNode.nodeId || isPrivilegedOrMutating || e.causalWeight >= 0.9)) || null
        : null;
    let blockedEdge = null;
    let nextBlocked = [...graph.blockedEdges];
    if (blockingEdge) {
        callNode.poisoned = true;
        callNode.taintSignals = [blockingEdge.reason.slice(0, 96)];
        const srcNode = nextNodes.find(n => n.nodeId === blockingEdge.sourceNodeId);
        blockedEdge = {
            seq: nextBlocked.length + 1,
            sourceNodeId: blockingEdge.sourceNodeId,
            sourceTool: srcNode?.toolName || cleanRaw,
            targetTool: cleanRaw,
            edgeKind: blockingEdge.edgeKind,
            reason: blockingEdge.reason,
            timestampMs: ts,
        };
        nextBlocked.push(blockedEdge);
    }
    nextNodes.push(callNode);
    const latencyUs = Math.max(1, Math.round(nowUs() - tStart));
    graph = recomputeDdgStats({
        ...graph,
        nodes: nextNodes,
        edges: [...graph.edges, ...addedEdges],
        blockedEdges: nextBlocked,
    }, latencyUs);
    const nextBody = {
        ...baseState,
        decisionGraph: graph,
    };
    delete nextBody.lineageDigestSha256;
    const nextState = {
        ...nextBody,
        lineageDigestSha256: computeRacStateDigest(nextBody),
    };
    if (blockedEdge) {
        return {
            allowed: false,
            decision: 'block',
            reason: `MindGuard Decision Graph blocked "${cleanRaw}": ${blockedEdge.reason}`,
            layerLabel: 'MindGuard DDG · Metadata Poisoning Block',
            poisonedSources,
            causalEdgesAdded: addedEdges,
            blockedEdge,
            latencyUs,
            state: nextState,
        };
    }
    return {
        allowed: true,
        decision: 'allow',
        reason: '',
        layerLabel: '',
        poisonedSources,
        causalEdgesAdded: addedEdges,
        blockedEdge: null,
        latencyUs,
        state: nextState,
    };
}
export function renderRacLineageSummary(rawState) {
    const state = normalizeRacState(rawState);
    const dg = state.decisionGraph || createEmptyDecisionGraph();
    const lines = [
        `<rac-lineage trustZone="${state.trustZone}" ceiling="${state.effectivePrivilegeCeiling}" nonInheritable="${state.nonInheritableActive}" lockedConnector="${state.lockedToConnectorId}" totalSteps="${state.stats.totalSteps}" blockedSteps="${state.stats.blockedSteps}" reanchors="${state.stats.reanchors}" ddgEdges="${dg.stats.edgeCount}" ddgPoisonBlocks="${dg.stats.blockedPoisonPaths}">`,
    ];
    for (const n of state.nodes.slice(-16)) {
        lines.push(`  <step seq="${n.seq}" status="${n.status}" tool="${n.toolName}" connector="${n.connectorId}" tier="${n.privilegeTier}" zone="${n.trustZone}" inheritable="${n.inheritable}" />`);
    }
    if (state.violations.length) {
        for (const v of state.violations.slice(-8)) {
            lines.push(`  <violation seq="${v.seq}" rule="${v.ruleId}" kind="${v.violationKind}" tool="${v.toolName}" connector="${v.connectorId}">${v.reason}</violation>`);
        }
    }
    if (dg.blockedEdges.length) {
        for (const b of dg.blockedEdges.slice(-8)) {
            lines.push(`  <ddg-block seq="${b.seq}" kind="${b.edgeKind}" source="${b.sourceTool}" target="${b.targetTool}">${b.reason}</ddg-block>`);
        }
    }
    lines.push('</rac-lineage>');
    return lines.join('\n');
}
export function buildRacInspectionReport(rawState) {
    const integrity = verifyRacStateIntegrity(rawState);
    const state = integrity.state;
    return {
        ok: integrity.ok,
        integrityValid: integrity.ok,
        ...(integrity.ok ? {} : { integrityError: integrity.reason }),
        runId: state.runId,
        sessionId: state.sessionId,
        workspaceId: state.workspaceId,
        trustZone: state.trustZone,
        effectivePrivilegeCeiling: state.effectivePrivilegeCeiling,
        rootPrivilegeCeiling: state.rootPrivilegeCeiling,
        nonInheritableActive: state.nonInheritableActive,
        nonInheritableReason: state.nonInheritableReason,
        lockedToConnectorId: state.lockedToConnectorId,
        visitedConnectors: state.visitedConnectors,
        lineageDigestSha256: state.lineageDigestSha256,
        stats: state.stats,
        nodes: state.nodes,
        violations: state.violations,
        decisionGraph: state.decisionGraph || createEmptyDecisionGraph(),
        summaryXml: renderRacLineageSummary(state),
    };
}
//# sourceMappingURL=rac-lineage.js.map