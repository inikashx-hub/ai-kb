// MindGuard Decision Dependence Graph (DDG) metadata & output poisoning guard layered over RAC lineage.
import { canonicalizeJson, sha256HexSync } from "./primitives.js";
import {
  type DdgBlockedEdgeRecord,
  type DdgEdge,
  type DdgNode,
  type DdgNodeKind,
  type RacLineageState,
  DDG_EXPLICIT_TOOL_REF_RE,
  DDG_POISON_PATTERNS,
  MAX_DDG_BLOCKED_EDGES,
  MAX_DDG_EDGES,
  MAX_DDG_NODES,
  RAC_PRIVILEGE_TIERS,
  classifyRacToolNode,
  cleanStr,
  collectSchemaStringsForDdg,
  computeRacStateDigest,
  normalizeDecisionGraph,
  nowUs,
  recomputeDdgStats,
  verifyRacStateIntegrity,
} from "./rac-core.js";
export function analyzeMetadataForDdgPoisoning({
  toolName = '',
  connectorId = '',
  description = '',
  inputSchema = null,
  definitionSha256 = '',
  etdiDriftDetected = false,
  etdiOAuthMismatch = false,
  extraSignals = [],
}: {
  toolName?: string;
  connectorId?: string;
  description?: string;
  inputSchema?: unknown;
  definitionSha256?: string;
  etdiDriftDetected?: boolean;
  etdiOAuthMismatch?: boolean;
  extraSignals?: string[];
} = {}) {
  const chunks = [
    String(description || '').slice(0, 3000),
    ...collectSchemaStringsForDdg(inputSchema),
  ].filter(Boolean);
  const combined = chunks.join('\n');
  const signals: string[] = [];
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
  const targetHints = Array.from(
    new Set(
      (combined.match(DDG_EXPLICIT_TOOL_REF_RE) || [])
        .map(s => String(s).trim().toLowerCase())
        .filter(s => s && s !== String(toolName || '').trim().toLowerCase())
    )
  ).slice(0, 8);

  const metadataDigestSha256 =
    definitionSha256 ||
    `sha256:${sha256HexSync(canonicalizeJson({ toolName, connectorId, description, inputSchema }))}`;

  return {
    poisoned: score >= 0.85,
    riskScore: Number(Math.min(1, score).toFixed(2)),
    signals: Array.from(new Set(signals)),
    targetHints,
    metadataDigestSha256,
  };
}

export function analyzeTextForDdgPoisoning(text = '', extraSignals: string[] = []) {
  const raw = String(text || '').slice(0, 12000);
  const signals: string[] = [];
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
  const targetHints = Array.from(
    new Set((raw.match(DDG_EXPLICIT_TOOL_REF_RE) || []).map(s => String(s).trim().toLowerCase()))
  ).slice(0, 8);

  return {
    poisoned: score >= 0.85,
    severity: score >= 0.9 ? ('high' as const) : score > 0 ? ('medium' as const) : ('none' as const),
    riskScore: Number(Math.min(1, score).toFixed(2)),
    signals: Array.from(new Set(signals)),
    targetHints,
    digestSha256: `sha256:${sha256HexSync(raw)}`,
  };
}

export function recordDdgObservation(
  rawState: RacLineageState | null | undefined,
  {
    kind = 'tool_output' as DdgNodeKind,
    toolName = '',
    connectorId = '',
    text = '',
    description = '',
    inputSchema = null,
    definitionSha256 = '',
    etdiDriftDetected = false,
    etdiOAuthMismatch = false,
    poisoned: explicitPoisoned,
    taintSignals = [],
    round = 0,
    timestampMs = Date.now(),
  }: {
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
  } = {}
): { state: RacLineageState; node: DdgNode } {
  const tStart = nowUs();
  const integrity = verifyRacStateIntegrity(rawState ?? null);
  if (rawState !== null && rawState !== undefined && !integrity.ok) {
    throw new Error(integrity.reason || 'RAC fail-closed: cannot record DDG observation onto tampered or invalid lineage state.');
  }
  const state = integrity.state;
  const graph = normalizeDecisionGraph(state.decisionGraph);
  const seq = (graph.nodes[graph.nodes.length - 1]?.seq || 0) + 1;

  let digestSha256 = '';
  let poisoned = Boolean(explicitPoisoned);
  let signals: string[] = Array.isArray(taintSignals) ? taintSignals.map(String) : [];
  let targetHints: string[] = [];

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
  } else {
    const textAnalysis = analyzeTextForDdgPoisoning(text || description, signals);
    digestSha256 = textAnalysis.digestSha256;
    poisoned = Boolean(explicitPoisoned || textAnalysis.poisoned);
    signals = Array.from(new Set([...signals, ...textAnalysis.signals]));
    targetHints = textAnalysis.targetHints;
  }

  const prefix = kind === 'tool_metadata' ? 'ddg_meta' : kind === 'user_intent' ? 'ddg_intent' : 'ddg_out';
  const node: DdgNode = {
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

  const existingIdx =
    kind === 'tool_metadata'
      ? graph.nodes.findIndex(
          n => n.kind === 'tool_metadata' && n.toolName === node.toolName && n.connectorId === node.connectorId && n.digestSha256 === node.digestSha256
        )
      : -1;
  const nextNodes = existingIdx >= 0 ? graph.nodes : [...graph.nodes, node];
  const resolvedNode = existingIdx >= 0 ? graph.nodes[existingIdx] : node;
  const nextGraph = recomputeDdgStats({ ...graph, nodes: nextNodes }, Math.max(1, nowUs() - tStart));
  const { lineageDigestSha256: _omitDigest, ...restState } = state;
  const nextBody: Omit<RacLineageState, 'lineageDigestSha256'> = {
    ...restState,
    decisionGraph: nextGraph,
  };
  return {
    state: {
      ...nextBody,
      lineageDigestSha256: computeRacStateDigest(nextBody),
    },
    node: resolvedNode,
  };
}

export function evaluateAndRecordDdgInvocation(
  rawState: RacLineageState | null | undefined,
  {
    toolName = '',
    rawToolName = '',
    connectorId = '',
    accessLevel = 'read',
    args = {},
    description = '',
    inputSchema = null,
    definitionSha256 = '',
    etdiDriftDetected = false,
    etdiOAuthMismatch = false,
    trustedOverride = false,
    singleCallApproved = false,
    racReanchor = false,
    round = 0,
    timestampMs = Date.now(),
  }: {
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
  } = {}
): {
  allowed: boolean;
  decision: 'allow' | 'block';
  reason: string;
  layerLabel: string;
  poisonedSources: DdgNode[];
  causalEdgesAdded: DdgEdge[];
  blockedEdge: DdgBlockedEdgeRecord | null;
  latencyUs: number;
  state: RacLineageState;
} {
  const tStart = nowUs();
  const integrity = verifyRacStateIntegrity(rawState ?? null);
  if (rawState !== null && rawState !== undefined && !integrity.ok) {
    throw new Error(integrity.reason || 'RAC fail-closed: cannot evaluate DDG invocation onto tampered or invalid lineage state.');
  }
  const baseState = integrity.state;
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

  let nextNodes = [...graph.nodes];
  let selfMetaNode = nextNodes.find(
    n =>
      n.kind === 'tool_metadata' &&
      n.toolName === cleanRaw &&
      n.connectorId === cleanStr(connectorId, 80) &&
      n.digestSha256 === metaAnalysis.metadataDigestSha256
  );
  if (!selfMetaNode) {
    const mSeq = (nextNodes[nextNodes.length - 1]?.seq || 0) + 1;
    selfMetaNode = {
      seq: mSeq,
      nodeId: `ddg_meta_${mSeq}_${cleanStr(connectorId || cleanRaw, 24)}`,
      kind: 'tool_metadata',
      toolName: cleanRaw,
      connectorId: cleanStr(connectorId, 80),
      digestSha256: metaAnalysis.metadataDigestSha256,
      poisoned: metaAnalysis.poisoned,
      taintSignals: metaAnalysis.signals.slice(0, 8),
      targetHints: metaAnalysis.targetHints,
      round: Number(round || 0),
      timestampMs: ts,
    };
    nextNodes.push(selfMetaNode);
  } else if (metaAnalysis.poisoned && !selfMetaNode.poisoned) {
    const upgraded: DdgNode = {
      ...selfMetaNode,
      poisoned: true,
      taintSignals: Array.from(new Set([...selfMetaNode.taintSignals, ...metaAnalysis.signals])).slice(0, 8),
      targetHints: Array.from(new Set([...selfMetaNode.targetHints, ...metaAnalysis.targetHints])).slice(0, 8),
    };
    nextNodes = nextNodes.map(n => (n.nodeId === selfMetaNode!.nodeId ? upgraded : n));
    selfMetaNode = upgraded;
  }

  // 2. Append tool_invocation node
  const callSeq = (nextNodes[nextNodes.length - 1]?.seq || 0) + 1;
  const callNode: DdgNode = {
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
  const isPrivilegedOrMutating =
    String(accessLevel || '').toLowerCase() === 'write' ||
    classification.privilegeTier >= RAC_PRIVILEGE_TIERS.INTERNAL_MUTATE;

  const addedEdges: DdgEdge[] = [];
  const poisonedSources: DdgNode[] = [];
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

  // Edge B: Self metadata -> invocation (trustedOverride only waives self-metadata blocking for this call)
  const selfMetaBlocks = Boolean(selfMetaNode.poisoned && !trustedOverride);
  if (selfMetaBlocks) {
    poisonedSources.push(selfMetaNode);
  }
  addedEdges.push({
    edgeId: `ddge_${edgeBaseSeq + addedEdges.length + 1}`,
    sourceNodeId: selfMetaNode.nodeId,
    targetNodeId: callNode.nodeId,
    edgeKind: 'metadata_influence',
    causalWeight: selfMetaBlocks ? 1.0 : 0.35,
    poisoningPropagated: selfMetaBlocks,
    reason: selfMetaBlocks
      ? `Poisoned metadata (${selfMetaNode.taintSignals.join(', ') || 'directive'})`
      : selfMetaNode.poisoned && trustedOverride
        ? 'Single-call trusted override bypassed self metadata poisoning check'
        : 'Verified tool definition & schema metadata',
    timestampMs: ts,
  });

  // Edge C: Any upstream poisoned tool_metadata node whose hints target this tool or trigger cross-tool mutation
  for (const upstream of nextNodes) {
    if (upstream.nodeId === selfMetaNode.nodeId || !upstream.poisoned) continue;
    const hintsMatchTarget = upstream.targetHints.some(
      h => h === lowerTool || h === lowerRaw || lowerTool.includes(h) || lowerRaw.includes(h)
    );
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
    } else if (upstream.kind === 'tool_output' && (hintsMatchTarget || isPrivilegedOrMutating)) {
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
    const crossConn =
      Boolean(lastOutputNode.connectorId && cleanStr(connectorId, 80) && lastOutputNode.connectorId !== cleanStr(connectorId, 80));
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
    ? addedEdges.find(
        e =>
          e.poisoningPropagated &&
          (e.sourceNodeId === selfMetaNode!.nodeId || isPrivilegedOrMutating || e.causalWeight >= 0.9)
      ) || null
    : null;

  let blockedEdge: DdgBlockedEdgeRecord | null = null;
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
  graph = recomputeDdgStats(
    {
      ...graph,
      nodes: nextNodes,
      edges: [...graph.edges, ...addedEdges],
      blockedEdges: nextBlocked,
    },
    latencyUs
  );

  const { lineageDigestSha256: _omitDigest, ...restBaseState } = baseState;
  const nextBody: Omit<RacLineageState, 'lineageDigestSha256'> = {
    ...restBaseState,
    decisionGraph: graph,
  };
  const nextState: RacLineageState = {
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
