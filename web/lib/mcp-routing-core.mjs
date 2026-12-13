// Pure zero-dependency Division 4 MCP Multi-Server Discovery, Dynamic RAG-MCP Routing
// & Ecosystem Coordination Core.
// Implements:
// - RAG-MCP Dynamic Tool & Resource Retrieval: field-weighted BM25/lexical scoring over
//   tool names, descriptions, parameter schemas, and resource URIs across all active servers
// - Federated Coordinator <-> Worker Delegation Routing: role-aware prioritization and
//   strict /btw side-thread isolation
// - Cross-Server Ecosystem Graph & Overlap Governance: detects semantic/name collisions
//   across servers and quantifies per-turn declaration token savings

import {
  auditMcpConnectorSecurity,
  classifyMcpToolAccess,
  convertJsonSchemaToGeminiParameters,
  MCP_MAX_TOOLS_PER_TURN,
  sanitizeMcpServerId,
} from "./mcp-core.mjs";

export const MCP_ROUTING_MODES = [
  {
    id: "static_all",
    label: "Static All (Configured Surface)",
    description: "Expose all eligible connector tools up to the 16-tool per-turn cap.",
  },
  {
    id: "rag_mcp_adaptive",
    label: "RAG-MCP Intent Top-K",
    description: "Retrieve top-K tools & resources across all servers matched to turn intent.",
  },
  {
    id: "delegate_specialized",
    label: "Federated Coordinator / Worker",
    description: "Route read/orchestration tools to Coordinator and execution tools to Workers.",
  },
];

const ROUTING_MODE_SET = new Set(MCP_ROUTING_MODES.map(m => m.id));

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "into", "your", "our",
  "mcp", "tool", "call", "run", "use", "can", "will", "should", "about", "all",
]);

export function normalizeEcosystemRoutingConfig(raw = {}) {
  const obj = raw && typeof raw === "object" ? raw : {};
  const rawMode = String(obj.mode || "static_all").trim().toLowerCase();
  const mode = ROUTING_MODE_SET.has(rawMode) ? rawMode : "static_all";
  const parsedK = Number.parseInt(String(obj.topK ?? 6), 10);
  const topK = Number.isFinite(parsedK) ? Math.max(2, Math.min(MCP_MAX_TOOLS_PER_TURN, parsedK)) : 6;
  const includeResources = obj.includeResources !== false;
  const crossServerDedupe = Boolean(obj.crossServerDedupe);
  return {
    mode,
    topK,
    includeResources,
    crossServerDedupe,
  };
}

function tokenizeText(input = "") {
  return String(input || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/g)
    .filter(tok => tok.length >= 2 && !STOP_WORDS.has(tok));
}

function estimateDeclarationTokens(tool = {}) {
  try {
    const params = convertJsonSchemaToGeminiParameters(tool.inputSchema || { type: "object", properties: {} });
    const json = JSON.stringify({
      name: String(tool.name || ""),
      description: String(tool.description || ""),
      parameters: params,
    });
    return Math.max(12, Math.ceil(json.length / 4));
  } catch {
    return 40;
  }
}

function computeJaccard(setA, setB) {
  if (!setA.size || !setB.size) return 0;
  let inter = 0;
  for (const item of setA) {
    if (setB.has(item)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union ? inter / union : 0;
}

function isToolActiveInConnectorProfile(conn = {}, tool = {}) {
  const design = conn?.interfaceDesign && typeof conn.interfaceDesign === "object" ? conn.interfaceDesign : {};
  const profile = String(design.interfaceProfile || "full").toLowerCase();
  const accessLevel = classifyMcpToolAccess(tool);
  if (conn.writePolicy === "deny" && accessLevel === "write") return false;
  if (profile === "read_only" && accessLevel === "write") return false;
  if (profile === "compact_4tool") {
    const tools = Array.isArray(conn.tools) ? conn.tools : [];
    if (tools.length <= 4) return true;
    const pinnedSet = new Set(Array.isArray(design.pinnedTools) ? design.pinnedTools.map(String) : []);
    const picked = tools.filter(t => pinnedSet.has(t.name));
    if (picked.length >= 4) return picked.slice(0, 4).some(t => t.name === tool.name);
    const remaining = tools.filter(t => !picked.some(p => p.name === t.name));
    const reads = remaining.filter(t => classifyMcpToolAccess(t) === "read");
    const writes = remaining.filter(t => classifyMcpToolAccess(t) === "write");
    const out = [...picked];
    for (const r of reads) {
      if (out.length >= (writes.length ? 3 : 4)) break;
      out.push(r);
    }
    for (const w of writes) {
      if (out.length >= 4) break;
      out.push(w);
    }
    for (const rem of remaining) {
      if (out.length >= 4) break;
      if (!out.some(p => p.name === rem.name)) out.push(rem);
    }
    return out.some(t => t.name === tool.name);
  }
  return true;
}

function scoreToolCandidate({ connector, tool, queryTokens, role, routingConfig }) {
  const nameTokens = tokenizeText(tool.name || "");
  const descTokens = tokenizeText(tool.description || "");
  const props = tool?.inputSchema?.properties && typeof tool.inputSchema.properties === "object"
    ? tool.inputSchema.properties
    : {};
  const paramTokens = tokenizeText(
    Object.entries(props)
      .map(([k, v]) => `${k} ${v?.description || ""}`)
      .join(" ")
  );
  const serverTokens = tokenizeText(`${connector.name || ""} ${connector.id || ""}`);
  const accessLevel = classifyMcpToolAccess(tool);
  const matchedTerms = [];
  let score = 0;

  if (queryTokens.length > 0) {
    const nameSet = new Set(nameTokens);
    const descSet = new Set(descTokens);
    const paramSet = new Set(paramTokens);
    const serverSet = new Set(serverTokens);

    for (const qt of queryTokens) {
      let termWeight = 0;
      if (nameSet.has(qt)) termWeight += 3.4;
      else if (nameTokens.some(nt => nt.includes(qt) || qt.includes(nt))) termWeight += 2.0;

      if (paramSet.has(qt)) termWeight += 2.1;
      else if (paramTokens.some(pt => pt.includes(qt) || qt.includes(pt))) termWeight += 1.1;

      if (descSet.has(qt)) termWeight += 1.8;
      else if (descTokens.some(dt => dt.includes(qt) || qt.includes(dt))) termWeight += 0.9;

      if (serverSet.has(qt)) termWeight += 1.2;

      if (termWeight > 0) {
        score += termWeight;
        if (!matchedTerms.includes(qt)) matchedTerms.push(qt);
      }
    }
  } else {
    // Baseline prior when no intent query is provided
    score += accessLevel === "read" ? 1.5 : 1.0;
  }

  // Federated delegation specialization
  if (routingConfig.mode === "delegate_specialized") {
    const lowerName = String(tool.name || "").toLowerCase();
    if (role === "coordinator") {
      if (accessLevel === "read") score += 2.5;
      if (/list|read|schedule|upsert|checkin|followup/.test(lowerName)) score += 1.8;
    } else if (role === "worker") {
      if (/log|read|list|search|query|exec|score|action/.test(lowerName)) score += 1.6;
    }
  }

  const pinnedTools = Array.isArray(connector?.interfaceDesign?.pinnedTools)
    ? connector.interfaceDesign.pinnedTools
    : [];
  const isPinned = pinnedTools.includes(tool.name);
  if (isPinned) score += 4.0;

  return {
    score: Number(score.toFixed(2)),
    matchedTerms,
    accessLevel,
    isPinned,
  };
}

/**
 * Retrieve and rank MCP tools and resources across all active connectors for a turn intent.
 */
export function retrieveMcpToolsForIntent({
  connectors = [],
  query = "",
  role = "worker",
  routingConfig = {},
  maxResults = MCP_MAX_TOOLS_PER_TURN,
} = {}) {
  const cfg = normalizeEcosystemRoutingConfig(routingConfig);
  const cleanRole = role === "coordinator" ? "coordinator" : role === "side" ? "side" : "worker";
  const list = Array.isArray(connectors) ? connectors : [];
  const queryTokens = Array.from(new Set(tokenizeText(query)));

  if (cleanRole === "side") {
    return {
      routingConfig: cfg,
      role: cleanRole,
      query: String(query || ""),
      selectedTools: [],
      prunedTools: [],
      matchedResources: [],
      tokenBudget: { flatTokens: 0, routedTokens: 0, savedTokens: 0, savedPct: 0 },
    };
  }

  const candidates = [];
  const resourceCandidates = [];

  for (const conn of list) {
    if (!conn || conn.enabled === false) continue;
    const roles = Array.isArray(conn.enabledRoles) ? conn.enabledRoles : ["coordinator", "worker"];
    if (!roles.includes(cleanRole)) continue;

    const audit = auditMcpConnectorSecurity(conn, list);
    if (audit.driftDetected) continue;
    const quarantined = new Set(audit.quarantinedTools || []);

    for (const tool of Array.isArray(conn.tools) ? conn.tools : []) {
      if (!tool || !tool.name) continue;
      if (quarantined.has(tool.name)) continue;
      if (!isToolActiveInConnectorProfile(conn, tool)) continue;

      const scoring = scoreToolCandidate({
        connector: conn,
        tool,
        queryTokens,
        role: cleanRole,
        routingConfig: cfg,
      });
      candidates.push({
        serverId: sanitizeMcpServerId(conn.id, conn.name),
        serverName: String(conn.name || conn.id),
        toolName: String(tool.name),
        description: String(tool.description || ""),
        accessLevel: scoring.accessLevel,
        score: scoring.score,
        matchedTerms: scoring.matchedTerms,
        isPinned: scoring.isPinned,
        tokensEstimate: estimateDeclarationTokens(tool),
      });
    }

    if (cfg.includeResources) {
      for (const res of Array.isArray(conn.resources) ? conn.resources : []) {
        if (!res || !res.uri) continue;
        const rTokens = tokenizeText(`${res.uri} ${res.name || ""} ${res.description || ""}`);
        const rSet = new Set(rTokens);
        const matched = [];
        let rScore = 0;
        for (const qt of queryTokens) {
          if (rSet.has(qt) || rTokens.some(rt => rt.includes(qt))) {
            rScore += rSet.has(qt) ? 2.5 : 1.2;
            matched.push(qt);
          }
        }
        if (queryTokens.length === 0) rScore = 1.0;
        resourceCandidates.push({
          serverId: sanitizeMcpServerId(conn.id, conn.name),
          serverName: String(conn.name || conn.id),
          uri: String(res.uri),
          name: String(res.name || res.uri),
          mimeType: String(res.mimeType || "text/plain"),
          score: Number(rScore.toFixed(2)),
          matchedTerms: matched,
        });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score || a.toolName.localeCompare(b.toolName));
  resourceCandidates.sort((a, b) => b.score - a.score || a.uri.localeCompare(b.uri));

  const deduped = [];
  const seenToolNames = new Set();
  for (const cand of candidates) {
    if (cfg.crossServerDedupe) {
      const key = cand.toolName.toLowerCase();
      if (seenToolNames.has(key)) continue;
      seenToolNames.add(key);
    }
    deduped.push(cand);
  }

  const limit =
    cfg.mode === "static_all"
      ? Math.min(maxResults, MCP_MAX_TOOLS_PER_TURN)
      : Math.min(maxResults, cfg.topK, MCP_MAX_TOOLS_PER_TURN);

  const selectedTools = deduped.slice(0, limit).map(t => ({ ...t, selected: true }));
  const selectedKeys = new Set(selectedTools.map(t => `${t.serverId}:${t.toolName}`));
  const prunedTools = candidates
    .filter(c => !selectedKeys.has(`${c.serverId}:${c.toolName}`))
    .map(t => ({ ...t, selected: false }));

  const flatTokens = candidates.reduce((acc, c) => acc + c.tokensEstimate, 0);
  const routedTokens = selectedTools.reduce((acc, c) => acc + c.tokensEstimate, 0);
  const savedTokens = Math.max(0, flatTokens - routedTokens);
  const savedPct = flatTokens > 0 ? Math.round((savedTokens / flatTokens) * 100) : 0;

  return {
    routingConfig: cfg,
    role: cleanRole,
    query: String(query || ""),
    selectedTools,
    prunedTools,
    matchedResources: resourceCandidates.filter(r => r.score > 0).slice(0, 4),
    tokenBudget: {
      flatTokens,
      routedTokens,
      savedTokens,
      savedPct,
    },
  };
}

/**
 * Compute full Division 4 ecosystem topology, cross-server overlap diagnostics,
 * coordinator/worker delegation coverage, and live RAG-MCP routing preview.
 */
export function analyzeMcpEcosystem({
  connectors = [],
  routingConfig = {},
  query = "",
  role = "worker",
} = {}) {
  const cfg = normalizeEcosystemRoutingConfig(routingConfig);
  const list = Array.isArray(connectors) ? connectors : [];
  const sampleQuery = String(query || "").trim() || "Review Quant mock score and study log";

  let enabledConnectors = 0;
  let healthyConnectors = 0;
  let attestedConnectors = 0;
  let totalTools = 0;
  let totalResources = 0;
  let coordinatorCapableTools = 0;
  let workerCapableTools = 0;

  const toolNodes = [];
  const serverSummaries = list.map(conn => {
    const id = sanitizeMcpServerId(conn?.id, conn?.name);
    const enabled = conn?.enabled !== false;
    const tools = Array.isArray(conn?.tools) ? conn.tools.filter(t => t && t.name) : [];
    const resources = Array.isArray(conn?.resources) ? conn.resources.filter(r => r && r.uri) : [];
    const roles = Array.isArray(conn?.enabledRoles) ? conn.enabledRoles : ["coordinator", "worker"];
    const audit = conn?.securityAudit || auditMcpConnectorSecurity(conn, list);

    if (enabled) enabledConnectors += 1;
    if (enabled && conn?.status !== "error" && !audit.driftDetected) healthyConnectors += 1;
    if (audit.attested) attestedConnectors += 1;
    totalTools += tools.length;
    totalResources += resources.length;
    if (enabled && roles.includes("coordinator")) coordinatorCapableTools += tools.length;
    if (enabled && roles.includes("worker")) workerCapableTools += tools.length;

    for (const tool of tools) {
      const sigTokens = new Set([
        ...tokenizeText(tool.name),
        ...Object.keys(tool?.inputSchema?.properties || {}).map(k => k.toLowerCase()),
      ]);
      toolNodes.push({
        serverId: id,
        serverName: String(conn?.name || id),
        toolName: String(tool.name),
        accessLevel: classifyMcpToolAccess(tool),
        sigTokens,
      });
    }

    return {
      id,
      name: String(conn?.name || id),
      transport: String(conn?.transport || "streamable_http"),
      enabled,
      status: String(conn?.status || "configured"),
      roles,
      toolCount: tools.length,
      resourceCount: resources.length,
      attested: Boolean(audit.attested),
      interfaceProfile: String(conn?.interfaceDesign?.interfaceProfile || "full"),
    };
  });

  // Cross-server & intra-ecosystem overlap detection
  const crossServerOverlaps = [];
  for (let i = 0; i < toolNodes.length; i += 1) {
    for (let j = i + 1; j < toolNodes.length; j += 1) {
      const a = toolNodes[i];
      const b = toolNodes[j];
      const exactCollision = a.toolName.toLowerCase() === b.toolName.toLowerCase() && a.serverId !== b.serverId;
      const similarity = exactCollision ? 1 : computeJaccard(a.sigTokens, b.sigTokens);
      if (exactCollision || similarity >= 0.5) {
        crossServerOverlaps.push({
          crossServer: a.serverId !== b.serverId,
          exactCollision,
          similarityPct: Math.round(similarity * 100),
          left: `${a.serverName} · ${a.toolName}`,
          right: `${b.serverName} · ${b.toolName}`,
        });
      }
    }
  }
  crossServerOverlaps.sort((a, b) => Number(b.exactCollision) - Number(a.exactCollision) || b.similarityPct - a.similarityPct);

  const routingPreview = retrieveMcpToolsForIntent({
    connectors: list,
    query: sampleQuery,
    role,
    routingConfig: cfg,
  });

  return {
    routingConfig: cfg,
    topology: {
      totalConnectors: list.length,
      enabledConnectors,
      healthyConnectors,
      attestedConnectors,
      totalTools,
      totalResources,
      overlapPairsCount: crossServerOverlaps.length,
      crossServerCollisionCount: crossServerOverlaps.filter(o => o.crossServer).length,
    },
    delegation: {
      coordinatorCapableTools,
      workerCapableTools,
      sideThreadExternalTools: 0,
    },
    servers: serverSummaries,
    crossServerOverlaps: crossServerOverlaps.slice(0, 12),
    routingPreview,
  };
}
