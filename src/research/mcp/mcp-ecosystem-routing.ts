// Ecosystem topology, ScaleMCP sync ledger, and adaptive RAG-MCP intent routing.
import { buildMcpToolQualifiedName, classifyMcpToolAccess } from "./mcp-connector-core.js";
import {
  tokenizeSemanticTerms,
  computeCosineSimilarity,
  scoreBm25Documents,
  scoreMcpCandidatesHybrid,
  buildMcpGeminiToolDeclarations,
} from "./mcp-discovery.js";
export const MCP_ROUTING_MODES = [
  {
    id: "static_all",
    label: "Static All Tools",
    description: "Expose all active connector tools up to the per-turn tool ceiling.",
  },
  {
    id: "rag_mcp_adaptive",
    label: "RAG-MCP Adaptive Top-K",
    description: "Retrieve only the highest-relevance tools and resources using hybrid semantic + BM25 + graph scoring.",
  },
  {
    id: "delegate_specialized",
    label: "Role-Specialized Delegation",
    description: "Prioritize planning/read tools for Coordinator and execution/drill tools for Workers.",
  },
];

const VALID_MODES = new Set(MCP_ROUTING_MODES.map(m => m.id));
const VALID_SEMANTIC_MODES = new Set(["hybrid", "bm25_only", "embeddings_only"]);

export interface EcosystemToolLike {
  name?: string;
  description?: string;
  access?: string;
  readOnlyHint?: boolean;
  annotations?: Record<string, unknown>;
  inputSchema?: {
    properties?: Record<string, unknown>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface EcosystemResourceLike {
  uri?: string;
  name?: string;
  description?: string;
  mimeType?: string;
}

export interface EcosystemConnectorLike {
  id?: string;
  name?: string;
  enabled?: boolean;
  enabledRoles?: string[];
  builtIn?: boolean;
  transport?: string;
  endpoint?: string;
  status?: string;
  driftDetected?: boolean;
  attestedDigest?: string;
  lastSyncedAt?: string;
  scaleMcpAutoSynced?: boolean;
  twoWayChannel?: { manifestSource?: string; origin?: string; [key: string]: unknown };
  tools?: EcosystemToolLike[];
  resources?: EcosystemResourceLike[];
  [key: string]: unknown;
}

export interface EcosystemRoutingConfigInput {
  mode?: string;
  semanticMode?: string;
  topK?: number | string;
  coarseSiteLimit?: number | string;
  crossServerDedupe?: boolean;
  useTransitionPriors?: boolean;
  discoverMetaTool?: boolean;
  coarseToFineSites?: boolean;
  autoSyncOnConnect?: boolean;
  lazySchemas?: boolean;
}

export interface EcosystemTransitionEdgeLike {
  role?: string;
  prevTool?: string;
  prev_tool?: string;
  nextTool?: string;
  next_tool?: string;
  transitionCount?: number;
  transition_count?: number;
  count?: number;
  successCount?: number;
  success_count?: number;
  lastUsedAtMs?: number;
  last_used_at_ms?: number;
}

export interface EcosystemSyncMetaLike {
  lastFullSyncAt?: string;
  syncRunCount?: number;
  indexVersion?: number;
  lastSyncSummary?: string;
}

type ToolVectorStore = Map<string, number[]> | Record<string, number[]> | null;

interface RoutedToolCandidate {
  qualifiedName: string;
  rawName: string;
  serverId: string;
  connectorName: string;
  accessLevel: string;
  descriptionText: string;
  paramsText: string;
  canonicalText: string;
  tokensEstimate: number;
}

interface RoutedSelectedToolTrace {
  qualifiedName: string;
  rawName: string;
  serverId: string;
  score: number;
  semanticScore?: number;
  bm25Score?: number;
  graphScore?: number;
  prereqScore?: number;
  exactMatch?: boolean;
  exactMatchTier?: string;
  lexicalFloorApplied?: boolean;
  lexicalFloorScore?: number;
  lazySchemaStub?: boolean;
  scoringBackend?: string;
  matchedTerms?: string[];
}

interface ScoredPrunedCandidate {
  qualifiedName: string;
  rawName: string;
  serverId: string;
  connectorName: string;
  accessLevel: string;
  score: number;
  semanticScore: number;
  bm25Score: number;
  graphScore: number;
  exactMatch?: boolean;
  exactMatchTier?: string;
  lexicalFloorApplied?: boolean;
  lexicalFloorScore?: number;
  matchedTerms: string[];
  tokensEstimate: number;
}

interface EcosystemResourceItem {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
  serverId: string;
  serverName: string;
}

interface MatchedEcosystemResource extends EcosystemResourceItem {
  score: number;
  matchedTerms: string[];
}

interface CrossServerOverlapItem {
  left: string;
  right: string;
  exactCollision: boolean;
  similarityPct: number;
  crossServer: boolean;
  basis: string;
}

export function normalizeEcosystemRoutingConfig(cfg: EcosystemRoutingConfigInput = {}) {
  const src = cfg && typeof cfg === "object" ? cfg : {};
  const rawMode = String(src.mode || "static_all").trim().toLowerCase();
  const rawSemantic = String(src.semanticMode || "hybrid").trim().toLowerCase();
  const parseStrictInt = (val: unknown, fallback: number): number => {
    if (typeof val === "number") {
      return Number.isFinite(val) && Number.isInteger(val) ? val : fallback;
    }
    const s = String(val ?? "").trim();
    if (!/^-?\d+$/.test(s)) return fallback;
    const n = Number(s);
    return Number.isSafeInteger(n) ? n : fallback;
  };
  const topKNum = parseStrictInt(src.topK ?? 6, 6);
  const coarseLimitRaw = parseStrictInt(src.coarseSiteLimit ?? 2, 2);
  const configWarnings: string[] = [];
  if (src.mode !== undefined && !VALID_MODES.has(rawMode)) {
    configWarnings.push(`Unknown routing mode "${rawMode}"; defaulted to "static_all".`);
  }
  if (src.semanticMode !== undefined && !VALID_SEMANTIC_MODES.has(rawSemantic)) {
    configWarnings.push(`Unknown semanticMode "${rawSemantic}"; defaulted to "hybrid".`);
  }
  if (typeof src.topK === "number" && !Number.isInteger(src.topK)) {
    configWarnings.push(`Non-integer topK "${src.topK}"; defaulted to 6.`);
  }
  return {
    mode: VALID_MODES.has(rawMode) ? rawMode : "static_all",
    topK: Math.max(1, Math.min(16, topKNum)),
    crossServerDedupe: Boolean(src.crossServerDedupe),
    semanticMode: VALID_SEMANTIC_MODES.has(rawSemantic) ? rawSemantic : "hybrid",
    useTransitionPriors: src.useTransitionPriors !== false,
    discoverMetaTool: src.discoverMetaTool !== false,
    coarseToFineSites: Boolean(src.coarseToFineSites),
    coarseSiteLimit: Math.max(1, Math.min(24, coarseLimitRaw)),
    autoSyncOnConnect: src.autoSyncOnConnect !== false,
    lazySchemas: Boolean(src.lazySchemas),
    ...(configWarnings.length ? { configWarnings } : {}),
  };
}

function estimateDeclarationTokens(decl: unknown): number {
  try {
    return Math.max(16, Math.ceil(JSON.stringify(decl).length / 4));
  } catch {
    return 40;
  }
}

export function retrieveMcpToolsForIntent({
  connectors = [],
  query = "",
  role = "worker",
  routingConfig = {},
  queryVector = null,
  toolVectors = null,
  transitionEdges = [],
  usedTools = [],
  excludeTools = [],
  missingParams = [],
  includeDiscoveryMetaTool = false,
  lazySchemas = false,
}: {
  connectors?: EcosystemConnectorLike[];
  query?: string;
  role?: string;
  routingConfig?: EcosystemRoutingConfigInput;
  queryVector?: number[] | null;
  toolVectors?: ToolVectorStore;
  transitionEdges?: EcosystemTransitionEdgeLike[];
  usedTools?: unknown[];
  excludeTools?: string[];
  missingParams?: string[];
  includeDiscoveryMetaTool?: boolean;
  lazySchemas?: boolean;
} = {}) {
  const normCfg = normalizeEcosystemRoutingConfig(routingConfig);
  const isKnownRole = role === "side" || role === "coordinator" || role === "worker";
  const list = Array.isArray(connectors) ? connectors : [];

  if (!isKnownRole) {
    return {
      mode: "isolated_unknown_role",
      role: String(role || ""),
      scoringBackend: "isolated_unknown_role",
      discoveryMetaToolActive: false,
      transitionPriorsApplied: false,
      hierarchicalStage1Used: false,
      eligibleConnectorCount: 0,
      scannedConnectorCount: 0,
      stage1MatchedSites: [],
      stage1SkippedSites: [],
      stage1SavingsPct: 0,
      routingConfig: normCfg,
      selectedTools: [],
      prunedTools: [],
      matchedResources: [],
      tokenBudget: { flatTokens: 0, routedTokens: 0, savedTokens: 0, savedPct: 0 },
    };
  }

  const cleanRole = role;

  if (cleanRole === "side") {
    return {
      mode: "isolated_side",
      role: "side",
      scoringBackend: "isolated_side",
      discoveryMetaToolActive: false,
      transitionPriorsApplied: false,
      hierarchicalStage1Used: false,
      eligibleConnectorCount: 0,
      scannedConnectorCount: 0,
      stage1MatchedSites: [],
      stage1SkippedSites: [],
      stage1SavingsPct: 0,
      routingConfig: normCfg,
      selectedTools: [],
      prunedTools: [],
      matchedResources: [],
      tokenBudget: { flatTokens: 0, routedTokens: 0, savedTokens: 0, savedPct: 0 },
    };
  }

  let totalRoleTools = 0;
  for (const conn of list) {
    if (!conn || conn.enabled === false) continue;
    const roles = Array.isArray(conn.enabledRoles) ? conn.enabledRoles : ["coordinator", "worker"];
    if (!roles.includes(cleanRole)) continue;
    totalRoleTools += Array.isArray(conn.tools) ? conn.tools.length : 0;
  }

  const routedBundle = buildMcpGeminiToolDeclarations(list, cleanRole, 16, {
    routingConfig: normCfg,
    userIntentText: query,
    queryVector,
    toolVectors,
    transitionEdges,
    usedTools,
    excludeTools,
    missingParams,
    coarseConnectorLimit: normCfg.coarseToFineSites ? normCfg.coarseSiteLimit : undefined,
    lazySchemas: Boolean(lazySchemas || normCfg.lazySchemas),
    includeDiscoveryMetaTool: Boolean(includeDiscoveryMetaTool && normCfg.discoverMetaTool),
  });

  const declTokensByName = new Map<string, number>();
  for (const decl of routedBundle.declarations) {
    declTokensByName.set(decl.name, estimateDeclarationTokens(decl));
  }

  let flatTokens = 0;
  const prunedRawCandidates: RoutedToolCandidate[] = [];
  if (totalRoleTools <= 64) {
    const flatBundle = buildMcpGeminiToolDeclarations(list, cleanRole, 64, {
      routingConfig: { mode: "static_all", topK: 64, crossServerDedupe: false },
      userIntentText: query,
      excludeTools,
    });
    for (const decl of flatBundle.declarations) {
      const tok = estimateDeclarationTokens(decl);
      declTokensByName.set(decl.name, tok);
      flatTokens += tok;
    }
    const selectedSet = new Set(routedBundle.routingTrace.selectedTools.map((s: RoutedSelectedToolTrace) => s.qualifiedName));
    for (const decl of flatBundle.declarations) {
      if (selectedSet.has(decl.name)) continue;
      const entry = flatBundle.toolLookup.get(decl.name);
      const conn = entry?.connector || {};
      const tool = entry?.tool || {};
      const accessLevel = entry?.accessLevel || classifyMcpToolAccess(tool);
      prunedRawCandidates.push({
        qualifiedName: decl.name,
        rawName: String(tool.name || decl.name),
        serverId: String(conn.id || ""),
        connectorName: String(conn.name || conn.id || ""),
        accessLevel,
        descriptionText: String(tool.description || ""),
        paramsText: Object.keys(tool?.inputSchema?.properties || {}).join(" "),
        canonicalText: `${conn.name || conn.id || ""} ${tool.name || ""} ${tool.description || ""}`,
        tokensEstimate: declTokensByName.get(decl.name) || 36,
      });
    }
  } else {
    // Large-fleet fast path: avoid converting 1,000+ connector schemas just to estimate flat baseline.
    // Always sample directly from full un-lazy connector tool definitions so flatTokens is invariant to lazySchemas.
    let avgTok = 0;
    let avgCount = 0;
    for (const conn of list) {
      if (!conn || conn.enabled === false) continue;
      const roles = Array.isArray(conn.enabledRoles) ? conn.enabledRoles : ["coordinator", "worker"];
      if (!roles.includes(cleanRole)) continue;
      for (const tool of Array.isArray(conn.tools) ? conn.tools : []) {
        if (!tool?.name) continue;
        avgTok += estimateDeclarationTokens({
          name: buildMcpToolQualifiedName(String(conn.id || ""), String(tool.name)),
          description: String(tool.description || ""),
          parameters: tool.inputSchema || {},
        });
        avgCount += 1;
        if (avgCount >= 16) break;
      }
      if (avgCount >= 16) break;
    }
    const perToolEst = avgCount > 0 ? Math.max(36, Math.round(avgTok / avgCount)) : 44;
    flatTokens = totalRoleTools * perToolEst;

    const selectedSet = new Set(routedBundle.routingTrace.selectedTools.map((s: RoutedSelectedToolTrace) => s.qualifiedName));
    for (const conn of list) {
      if (!conn || conn.enabled === false) continue;
      const roles = Array.isArray(conn.enabledRoles) ? conn.enabledRoles : ["coordinator", "worker"];
      if (!roles.includes(cleanRole)) continue;
      for (const tool of Array.isArray(conn.tools) ? conn.tools : []) {
        if (!tool?.name) continue;
        const qn = buildMcpToolQualifiedName(String(conn.id || ""), String(tool.name));
        if (selectedSet.has(qn)) continue;
        prunedRawCandidates.push({
          qualifiedName: qn,
          rawName: String(tool.name),
          serverId: String(conn.id || ""),
          connectorName: String(conn.name || conn.id || ""),
          accessLevel: classifyMcpToolAccess(tool),
          descriptionText: String(tool.description || ""),
          paramsText: Object.keys(tool?.inputSchema?.properties || {}).join(" "),
          canonicalText: `${conn.name || conn.id || ""} ${tool.name || ""} ${tool.description || ""}`,
          tokensEstimate: perToolEst,
        });
        if (prunedRawCandidates.length >= 48) break;
      }
      if (prunedRawCandidates.length >= 48) break;
    }
  }

  const connById = new Map<string, EcosystemConnectorLike>();
  for (const c of list) {
    if (c?.id) connById.set(c.id, c);
  }

  const selectedTools = routedBundle.routingTrace.selectedTools.map((st: RoutedSelectedToolTrace) => {
    const entry = routedBundle.toolLookup.get(st.qualifiedName);
    const conn = entry?.connector || connById.get(st.serverId) || {};
    const tool = entry?.tool || {};
    return {
      qualifiedName: st.qualifiedName,
      rawName: st.rawName,
      toolName: st.rawName,
      serverId: st.serverId,
      serverName: String(conn.name || st.serverId),
      accessLevel: entry?.accessLevel || classifyMcpToolAccess(tool),
      score: st.score,
      semanticScore: Number(st.semanticScore || 0),
      bm25Score: Number(st.bm25Score || 0),
      graphScore: Number(st.graphScore || 0),
      prereqScore: Number(st.prereqScore || 0),
      exactMatch: Boolean(st.exactMatch),
      exactMatchTier: st.exactMatchTier || "none",
      lexicalFloorApplied: Boolean(st.lexicalFloorApplied),
      lexicalFloorScore: Number(st.lexicalFloorScore || 0),
      lazySchemaStub: Boolean(st.lazySchemaStub),
      scoringBackend: st.scoringBackend || routedBundle.routingTrace.scoringBackend || "bm25_fallback",
      matchedTerms: st.matchedTerms || [],
      tokensEstimate: declTokensByName.get(st.qualifiedName) || 36,
    };
  });

  const scoredPrunedPack = scoreMcpCandidatesHybrid({
    candidates: prunedRawCandidates,
    query,
    role: cleanRole,
    routingConfig: normCfg,
    queryVector,
    toolVectors,
    transitionEdges,
    usedTools,
    missingParams,
  });

  const prunedTools = scoredPrunedPack.items
    .map((p: ScoredPrunedCandidate) => ({
      qualifiedName: p.qualifiedName,
      rawName: p.rawName,
      toolName: p.rawName,
      serverId: p.serverId,
      serverName: p.connectorName,
      accessLevel: p.accessLevel,
      score: p.score,
      semanticScore: p.semanticScore,
      bm25Score: p.bm25Score,
      graphScore: p.graphScore,
      exactMatch: Boolean(p.exactMatch),
      exactMatchTier: p.exactMatchTier || "none",
      lexicalFloorApplied: Boolean(p.lexicalFloorApplied),
      lexicalFloorScore: Number(p.lexicalFloorScore || 0),
      matchedTerms: p.matchedTerms,
      tokensEstimate: p.tokensEstimate,
    }))
    .sort((a, b) => b.score - a.score || a.qualifiedName.localeCompare(b.qualifiedName))
    .slice(0, 32);

  let routedTokens = 0;
  for (const item of selectedTools) {
    routedTokens += item.tokensEstimate;
  }

  const resourceItems: EcosystemResourceItem[] = [];
  for (const conn of list) {
    if (!conn || conn.enabled === false || conn.driftDetected === true) continue;
    const roles = Array.isArray(conn.enabledRoles) ? conn.enabledRoles : ["coordinator", "worker"];
    if (!roles.includes(cleanRole)) continue;
    for (const res of Array.isArray(conn.resources) ? conn.resources : []) {
      if (!res || !res.uri) continue;
      resourceItems.push({
        uri: String(res.uri),
        name: String(res.name || res.uri),
        description: String(res.description || ""),
        mimeType: String(res.mimeType || "text/plain"),
        serverId: String(conn.id || ""),
        serverName: String(conn.name || conn.id || ""),
      });
      if (resourceItems.length >= 256) break;
    }
    if (resourceItems.length >= 256) break;
  }

  const resScores = scoreBm25Documents(
    query,
    resourceItems.map(r => ({
      title: `${r.name} ${r.uri}`,
      paramsText: r.serverName,
      text: `${r.uri} ${r.name} ${r.description} ${r.serverName}`,
    }))
  );

  const matchedResources: MatchedEcosystemResource[] = [];
  const hasQuery = String(query || "").trim().length > 0;
  for (let idx = 0; idx < resourceItems.length; idx += 1) {
    const res = resourceItems[idx];
    const bm = resScores[idx] || { rawScore: 0, normScore: 0, matchedTerms: [] };
    if (bm.rawScore > 0 || (!hasQuery && matchedResources.length < 3)) {
      matchedResources.push({
        ...res,
        score: Number(bm.normScore.toFixed(2)),
        matchedTerms: bm.matchedTerms,
      });
    }
  }
  matchedResources.sort((a, b) => b.score - a.score || a.uri.localeCompare(b.uri));

  const savedTokens = Math.max(0, flatTokens - routedTokens);
  const savedPct = flatTokens > 0 ? Math.round((savedTokens / flatTokens) * 100) : 0;

  const eligibleConnCount = Number(routedBundle.routingTrace.eligibleConnectorCount || 0);
  const scannedConnCount = Number(routedBundle.routingTrace.scannedConnectorCount || 0);
  const stage1MatchedSites = Array.isArray(routedBundle.routingTrace.stage1MatchedSites)
    ? routedBundle.routingTrace.stage1MatchedSites
    : [];
  const stage1SkippedSites = Array.isArray(routedBundle.routingTrace.stage1SkippedSites)
    ? routedBundle.routingTrace.stage1SkippedSites
    : [];
  const stage1SavingsPct =
    eligibleConnCount > 0 && scannedConnCount < eligibleConnCount
      ? Math.round(((eligibleConnCount - scannedConnCount) / eligibleConnCount) * 100)
      : 0;

  return {
    mode: normCfg.mode,
    role: cleanRole,
    scoringBackend: routedBundle.routingTrace.scoringBackend || "bm25_fallback",
    discoveryMetaToolActive: Boolean(routedBundle.routingTrace.discoveryMetaToolIncluded),
    transitionPriorsApplied: Boolean(normCfg.useTransitionPriors && (transitionEdges?.length > 0 || usedTools?.length > 0)),
    hierarchicalStage1Used: Boolean(routedBundle.routingTrace.hierarchicalStage1Used),
    eligibleConnectorCount: eligibleConnCount,
    scannedConnectorCount: scannedConnCount,
    stage1MatchedSites,
    stage1SkippedSites,
    stage1SavingsPct,
    routingConfig: normCfg,
    selectedTools,
    prunedTools,
    matchedResources: matchedResources.slice(0, 8),
    tokenBudget: {
      flatTokens,
      routedTokens,
      savedTokens,
      savedPct,
    },
  };
}

function stableSerializeForDiff(value: unknown, ancestors = new WeakSet<object>()): string {
  if (value === null || value === undefined) return "null";
  const t = typeof value;
  if (t === "number") return Number.isFinite(value as number) ? JSON.stringify(value) : JSON.stringify(String(value));
  if (t === "string" || t === "boolean") return JSON.stringify(value);
  if (t !== "object") return JSON.stringify(String(value));
  const obj = value as Record<string, unknown>;
  if (ancestors.has(obj)) return '"[Circular]"';
  ancestors.add(obj);
  try {
    if (Array.isArray(obj)) {
      return `[${obj.map(item => stableSerializeForDiff(item, ancestors)).join(",")}]`;
    }
    const keys = Object.keys(obj).sort();
    const parts = keys.map(k => `${JSON.stringify(k)}:${stableSerializeForDiff(obj[k], ancestors)}`);
    return `{${parts.join(",")}}`;
  } finally {
    ancestors.delete(obj);
  }
}

export function diffScaleMcpConnectorManifest(previousTools: EcosystemToolLike[] = [], nextTools: EcosystemToolLike[] = []) {
  const prevMap = new Map<string, string>();
  for (const t of Array.isArray(previousTools) ? previousTools : []) {
    if (!t?.name) continue;
    prevMap.set(
      String(t.name),
      stableSerializeForDiff({ desc: String(t.description || ""), schema: t.inputSchema || {} })
    );
  }
  const nextMap = new Map<string, string>();
  for (const t of Array.isArray(nextTools) ? nextTools : []) {
    if (!t?.name) continue;
    nextMap.set(
      String(t.name),
      stableSerializeForDiff({ desc: String(t.description || ""), schema: t.inputSchema || {} })
    );
  }
  const addedTools: string[] = [];
  const removedTools: string[] = [];
  const changedTools: string[] = [];
  for (const [name, sig] of nextMap.entries()) {
    if (!prevMap.has(name)) addedTools.push(name);
    else if (prevMap.get(name) !== sig) changedTools.push(name);
  }
  for (const name of prevMap.keys()) {
    if (!nextMap.has(name)) removedTools.push(name);
  }
  return {
    addedTools,
    removedTools,
    changedTools,
    hasChanges: addedTools.length > 0 || removedTools.length > 0 || changedTools.length > 0,
  };
}

export function buildScaleMcpSyncLedger({
  connectors = [],
  syncMeta = {},
}: {
  connectors?: EcosystemConnectorLike[];
  syncMeta?: EcosystemSyncMetaLike;
} = {}) {
  const list = Array.isArray(connectors) ? connectors.filter(Boolean) : [];
  const rawEntries = list.map(conn => {
    const manifestSource = String(conn.twoWayChannel?.manifestSource || "");
    const syncSource = conn.builtIn
      ? "builtin"
      : manifestSource === "webmcp_well_known"
        ? "well_known_webmcp"
        : conn.transport === "webmcp_bridge"
          ? "synthesized"
          : "mcp_tools_list";
    const syncStatus = conn.driftDetected
      ? "drift_flagged"
      : conn.status === "error"
        ? "error"
        : conn.lastSyncedAt || conn.builtIn
          ? "synced"
          : "stale";
    const fullDigest = String(conn.attestedDigest || "");
    return {
      serverId: String(conn.id || ""),
      serverName: String(conn.name || conn.id || ""),
      transport: String(conn.transport || ""),
      origin: String(conn.twoWayChannel?.origin || conn.endpoint || ""),
      syncSource,
      syncStatus,
      toolCount: Array.isArray(conn.tools) ? conn.tools.length : 0,
      resourceCount: Array.isArray(conn.resources) ? conn.resources.length : 0,
      manifestDigest: fullDigest,
      manifestDigestFull: fullDigest,
      lastSyncedAt: String(conn.lastSyncedAt || ""),
      autoSynced:
        conn.scaleMcpAutoSynced !== undefined
          ? Boolean(conn.scaleMcpAutoSynced)
          : Boolean(conn.builtIn || conn.lastSyncedAt),
    };
  });

  // Deduplicate repeated serverId rows, keeping the latest/most recently synced entry.
  const entries: typeof rawEntries = [];
  const byServerId = new Map<string, number>();
  for (const entry of rawEntries) {
    if (!entry.serverId) {
      entries.push(entry);
      continue;
    }
    const existingIdx = byServerId.get(entry.serverId);
    if (existingIdx === undefined) {
      byServerId.set(entry.serverId, entries.length);
      entries.push(entry);
      continue;
    }
    const prev = entries[existingIdx];
    const shouldReplace =
      (entry.lastSyncedAt && (!prev.lastSyncedAt || entry.lastSyncedAt >= prev.lastSyncedAt)) ||
      (!prev.lastSyncedAt && !entry.lastSyncedAt);
    if (shouldReplace) {
      entries[existingIdx] = entry;
    }
  }

  const syncedCount = entries.filter(e => e.syncStatus === "synced").length;
  const driftCount = entries.filter(e => e.syncStatus === "drift_flagged").length;
  const staleCount = entries.filter(e => e.syncStatus === "stale").length;
  const errorCount = entries.filter(e => e.syncStatus === "error").length;

  return {
    totalCount: entries.length,
    syncedCount,
    driftCount,
    staleCount,
    errorCount,
    lastFullSyncAt: String(syncMeta?.lastFullSyncAt || ""),
    syncRunCount: Number(syncMeta?.syncRunCount || 0),
    indexVersion: Number(syncMeta?.indexVersion || 1),
    lastSyncSummary: String(syncMeta?.lastSyncSummary || ""),
    entries,
  };
}

export function analyzeMcpEcosystem({
  connectors = [],
  routingConfig = {},
  query = "",
  role = "worker",
  queryVector = null,
  toolVectors = null,
  transitionEdges = [],
  usedTools = [],
  poolStatus = null,
  scaleMcpSync = null,
}: {
  connectors?: EcosystemConnectorLike[];
  routingConfig?: EcosystemRoutingConfigInput;
  query?: string;
  role?: string;
  queryVector?: number[] | null;
  toolVectors?: ToolVectorStore;
  transitionEdges?: EcosystemTransitionEdgeLike[];
  usedTools?: unknown[];
  poolStatus?: unknown;
  scaleMcpSync?: unknown;
} = {}) {
  const list = Array.isArray(connectors) ? connectors.filter(Boolean) : [];
  const enabledConnectors = list.filter(c => c.enabled !== false).length;
  const totalTools = list.reduce((acc, c) => acc + (Array.isArray(c.tools) ? c.tools.length : 0), 0);
  const totalResources = list.reduce((acc, c) => acc + (Array.isArray(c.resources) ? c.resources.length : 0), 0);

  const getVec = (connId: string, toolName: string) => {
    if (!toolVectors) return null;
    const qn = buildMcpToolQualifiedName(connId, toolName);
    if (toolVectors instanceof Map) {
      return toolVectors.get(qn) || toolVectors.get(`${connId}:${toolName}`) || null;
    }
    return toolVectors[qn] || toolVectors[`${connId}:${toolName}`] || null;
  };

  const crossServerOverlaps: CrossServerOverlapItem[] = [];
  if (totalTools <= 80) {
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const aTools = Array.isArray(list[i].tools) ? list[i].tools! : [];
        const bTools = Array.isArray(list[j].tools) ? list[j].tools! : [];
        const connAId = String(list[i].id || "");
        const connBId = String(list[j].id || "");
        for (const ta of aTools) {
          const aName = String(ta?.name || "").toLowerCase();
          const aToks = new Set(tokenizeSemanticTerms(`${ta?.name || ""} ${ta?.description || ""}`, { includeNgrams: false }).baseTokens);
          const aVec = getVec(connAId, String(ta?.name || ""));
          for (const tb of bTools) {
            const bName = String(tb?.name || "").toLowerCase();
            if (aName && aName === bName) {
              crossServerOverlaps.push({
                left: `${list[i].name || list[i].id}:${ta.name}`,
                right: `${list[j].name || list[j].id}:${tb.name}`,
                exactCollision: true,
                similarityPct: 100,
                crossServer: true,
                basis: "exact_name",
              });
              continue;
            }
            const bVec = getVec(connBId, String(tb?.name || ""));
            if (Array.isArray(aVec) && Array.isArray(bVec) && aVec.length === bVec.length && aVec.length > 0) {
              const vecPct = Math.round(computeCosineSimilarity(aVec, bVec) * 100);
              if (vecPct >= 78) {
                crossServerOverlaps.push({
                  left: `${list[i].name || list[i].id}:${ta.name}`,
                  right: `${list[j].name || list[j].id}:${tb.name}`,
                  exactCollision: false,
                  similarityPct: vecPct,
                  crossServer: true,
                  basis: "semantic_vector",
                });
                continue;
              }
            }
            const bToks = tokenizeSemanticTerms(`${tb?.name || ""} ${tb?.description || ""}`, { includeNgrams: false }).baseTokens;
            if (!aToks.size || !bToks.length) continue;
            const inter = bToks.filter((t: string) => aToks.has(t)).length;
            const union = new Set([...aToks, ...bToks]).size;
            const simPct = union > 0 ? Math.round((inter / union) * 100) : 0;
            if (simPct >= 55) {
              crossServerOverlaps.push({
                left: `${list[i].name || list[i].id}:${ta.name}`,
                right: `${list[j].name || list[j].id}:${tb.name}`,
                exactCollision: false,
                similarityPct: simPct,
                crossServer: true,
                basis: "lexical_synonym",
              });
            }
          }
        }
      }
    }
  } else {
    // O(T) bucketed overlap detection for large 1,000+ connector fleets (exact-name + bounded lexical token buckets)
    const byExactName = new Map<string, Array<{ serverId: string; serverLabel: string; toolName: string }>>();
    const byToken = new Map<string, number[]>();
    const toolEntries: Array<{ serverId: string; serverLabel: string; toolName: string; nameKey: string; tokens: Set<string> }> = [];
    for (let cIdx = 0; cIdx < list.length; cIdx += 1) {
      const conn = list[cIdx];
      const serverId = String(conn.id || `idx_${cIdx}`);
      const serverLabel = String(conn.name || conn.id || "");
      for (const t of Array.isArray(conn.tools) ? conn.tools : []) {
        const key = String(t?.name || "").trim().toLowerCase();
        if (!key) continue;
        const arr = byExactName.get(key) || [];
        if (arr.length < 6) {
          arr.push({ serverId, serverLabel, toolName: String(t.name) });
          byExactName.set(key, arr);
        }
        if (toolEntries.length < 1500) {
          const toks = new Set(
            tokenizeSemanticTerms(`${t?.name || ""} ${t?.description || ""}`, { includeNgrams: false }).baseTokens
          );
          if (toks.size > 0) {
            const idx = toolEntries.length;
            toolEntries.push({ serverId, serverLabel, toolName: String(t.name), nameKey: key, tokens: toks });
            for (const tok of toks) {
              if (tok.length < 3) continue;
              const bucket = byToken.get(tok) || [];
              if (bucket.length < 12) {
                bucket.push(idx);
                byToken.set(tok, bucket);
              }
            }
          }
        }
      }
    }
    const seenPairs = new Set<string>();
    for (const entries of byExactName.values()) {
      if (entries.length < 2) continue;
      for (let i = 0; i < entries.length && crossServerOverlaps.length < 40; i += 1) {
        for (let j = i + 1; j < entries.length && crossServerOverlaps.length < 40; j += 1) {
          if (entries[i].serverId === entries[j].serverId) continue;
          const pairKey = [
            `${entries[i].serverId}:${entries[i].toolName.toLowerCase()}`,
            `${entries[j].serverId}:${entries[j].toolName.toLowerCase()}`,
          ].sort().join("||");
          seenPairs.add(pairKey);
          crossServerOverlaps.push({
            left: `${entries[i].serverLabel}:${entries[i].toolName}`,
            right: `${entries[j].serverLabel}:${entries[j].toolName}`,
            exactCollision: true,
            similarityPct: 100,
            crossServer: true,
            basis: "exact_name",
          });
        }
      }
      if (crossServerOverlaps.length >= 40) break;
    }
    if (crossServerOverlaps.length < 40) {
      for (const bucket of byToken.values()) {
        if (bucket.length < 2 || crossServerOverlaps.length >= 40) continue;
        for (let bi = 0; bi < bucket.length && crossServerOverlaps.length < 40; bi += 1) {
          const a = toolEntries[bucket[bi]];
          for (let bj = bi + 1; bj < bucket.length && crossServerOverlaps.length < 40; bj += 1) {
            const b = toolEntries[bucket[bj]];
            if (a.serverId === b.serverId || a.nameKey === b.nameKey) continue;
            const pairKey = [`${a.serverId}:${a.nameKey}`, `${b.serverId}:${b.nameKey}`].sort().join("||");
            if (seenPairs.has(pairKey)) continue;
            seenPairs.add(pairKey);
            let inter = 0;
            for (const tok of b.tokens) {
              if (a.tokens.has(tok)) inter += 1;
            }
            const union = a.tokens.size + b.tokens.size - inter;
            const simPct = union > 0 ? Math.round((inter / union) * 100) : 0;
            if (simPct >= 55) {
              crossServerOverlaps.push({
                left: `${a.serverLabel}:${a.toolName}`,
                right: `${b.serverLabel}:${b.toolName}`,
                exactCollision: false,
                similarityPct: simPct,
                crossServer: true,
                basis: "lexical_synonym",
              });
            }
          }
        }
      }
    }
  }

  const crossServerCollisionCount = crossServerOverlaps.filter(o => o.exactCollision).length;
  const normEdges = (Array.isArray(transitionEdges) ? transitionEdges : [])
    .map(e => {
      const count = Number(e.transitionCount ?? e.transition_count ?? e.count ?? 0);
      const safeCount = Number.isFinite(count) ? Math.max(0, count) : 0;
      const succRaw = Number(e.successCount ?? e.success_count ?? 0);
      const safeSucc = Number.isFinite(succRaw) ? Math.max(0, Math.min(safeCount, succRaw)) : 0;
      return {
        role: String(e.role || "worker"),
        prevTool: String(e.prevTool || e.prev_tool || ""),
        nextTool: String(e.nextTool || e.next_tool || ""),
        transitionCount: safeCount,
        successCount: safeSucc,
        successRate: safeCount > 0 ? Number(Math.min(1, safeSucc / safeCount).toFixed(2)) : 0,
        lastUsedAtMs: Number(e.lastUsedAtMs ?? e.last_used_at_ms ?? 0),
      };
    })
    .filter(e => e.prevTool && e.nextTool)
    .sort((a, b) => b.transitionCount - a.transitionCount || b.successRate - a.successRate)
    .slice(0, 24);

  const routingPreview = retrieveMcpToolsForIntent({
    connectors: list,
    query,
    role,
    routingConfig,
    queryVector,
    toolVectors,
    transitionEdges: normEdges,
    usedTools,
    includeDiscoveryMetaTool: routingConfig?.discoverMetaTool !== false,
  });

  const transitionGraph = normEdges.slice(0, 12);
  const overlapDetectionMode: "full" | "exact_bucketed" = totalTools <= 80 ? "full" : "exact_bucketed";

  return {
    topology: {
      totalConnectors: list.length,
      enabledConnectors,
      totalTools,
      totalResources,
      overlapPairsCount: crossServerOverlaps.length,
      overlapDetectionMode,
      crossServerCollisionCount,
      indexedVectorCount: toolVectors instanceof Map ? toolVectors.size : Object.keys(toolVectors || {}).length,
      transitionEdgeCount: transitionGraph.length,
      totalTransitionEdgeCount: normEdges.length,
    },
    delegation: {
      sideThreadExternalTools: 0,
      coordinatorTools: list.reduce(
        (acc, c) =>
          acc + (c.enabled !== false && (Array.isArray(c.enabledRoles) ? c.enabledRoles : ["coordinator", "worker"]).includes("coordinator") ? (Array.isArray(c.tools) ? c.tools.length : 0) : 0),
        0
      ),
      workerTools: list.reduce(
        (acc, c) =>
          acc + (c.enabled !== false && (Array.isArray(c.enabledRoles) ? c.enabledRoles : ["coordinator", "worker"]).includes("worker") ? (Array.isArray(c.tools) ? c.tools.length : 0) : 0),
        0
      ),
    },
    crossServerOverlaps,
    transitionGraph,
    scaleMcpSync: scaleMcpSync || buildScaleMcpSyncLedger({ connectors: list }),
    ...(poolStatus ? { poolStatus } : {}),
    routingPreview,
  };
}

