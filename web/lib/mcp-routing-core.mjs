// Pure zero-dependency MCP Ecosystem Topology & RAG-MCP Intent Routing helpers
// shared across Express server, browser UI, and tests.

import { buildMcpGeminiToolDeclarations, classifyMcpToolAccess } from "./mcp-core.mjs";

export const MCP_ROUTING_MODES = [
  {
    id: "static_all",
    label: "Static All Tools",
    description: "Expose all active connector tools up to the per-turn tool ceiling.",
  },
  {
    id: "rag_mcp_adaptive",
    label: "RAG-MCP Adaptive Top-K",
    description: "Retrieve only the highest-relevance tools and resources for the current prompt.",
  },
  {
    id: "delegate_specialized",
    label: "Role-Specialized Delegation",
    description: "Prioritize planning/read tools for Coordinator and execution/drill tools for Workers.",
  },
];

const VALID_MODES = new Set(MCP_ROUTING_MODES.map(m => m.id));

export function normalizeEcosystemRoutingConfig(cfg = {}) {
  const src = cfg && typeof cfg === "object" ? cfg : {};
  const rawMode = String(src.mode || "static_all").trim().toLowerCase();
  const topKNum = Number.parseInt(String(src.topK ?? 6), 10);
  return {
    mode: VALID_MODES.has(rawMode) ? rawMode : "static_all",
    topK: Number.isFinite(topKNum) ? Math.max(1, Math.min(16, topKNum)) : 6,
    crossServerDedupe: Boolean(src.crossServerDedupe),
  };
}

function tokenizeIntent(text = "") {
  return Array.from(
    new Set(
      String(text || "")
        .toLowerCase()
        .split(/[^a-z0-9]+/g)
        .filter(t => t.length >= 2)
    )
  );
}

function estimateDeclarationTokens(decl) {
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
} = {}) {
  const normCfg = normalizeEcosystemRoutingConfig(routingConfig);
  const cleanRole = role === "side" ? "side" : role === "coordinator" ? "coordinator" : "worker";
  const list = Array.isArray(connectors) ? connectors : [];

  if (cleanRole === "side") {
    return {
      mode: "isolated_side",
      role: "side",
      routingConfig: normCfg,
      selectedTools: [],
      prunedTools: [],
      matchedResources: [],
      tokenBudget: { flatTokens: 0, routedTokens: 0, savedTokens: 0, savedPct: 0 },
    };
  }

  // Baseline flat declarations without topK pruning
  const flatBundle = buildMcpGeminiToolDeclarations(list, cleanRole, 64, {
    routingConfig: { mode: "static_all", topK: 64, crossServerDedupe: false },
    userIntentText: query,
  });
  const routedBundle = buildMcpGeminiToolDeclarations(list, cleanRole, 16, {
    routingConfig: normCfg,
    userIntentText: query,
  });

  const declTokensByName = new Map();
  let flatTokens = 0;
  for (const decl of flatBundle.declarations) {
    const tok = estimateDeclarationTokens(decl);
    declTokensByName.set(decl.name, tok);
    flatTokens += tok;
  }

  const intentTokens = tokenizeIntent(query);
  const selectedSet = new Set(routedBundle.routingTrace.selectedTools.map(s => s.qualifiedName));

  const selectedTools = routedBundle.routingTrace.selectedTools.map(st => {
    const entry = routedBundle.toolLookup.get(st.qualifiedName);
    const conn = entry?.connector || list.find(c => c.id === st.serverId) || {};
    const tool = entry?.tool || {};
    return {
      qualifiedName: st.qualifiedName,
      toolName: st.rawName,
      serverId: st.serverId,
      serverName: String(conn.name || st.serverId),
      accessLevel: entry?.accessLevel || classifyMcpToolAccess(tool),
      score: st.score,
      matchedTerms: st.matchedTerms || [],
      tokensEstimate: declTokensByName.get(st.qualifiedName) || 36,
    };
  });

  const prunedTools = [];
  let routedTokens = 0;
  for (const item of selectedTools) {
    routedTokens += item.tokensEstimate;
  }

  for (const decl of flatBundle.declarations) {
    if (selectedSet.has(decl.name)) continue;
    const entry = flatBundle.toolLookup.get(decl.name);
    const conn = entry?.connector || {};
    const tool = entry?.tool || {};
    const hay = `${tool.name || ""} ${tool.description || ""} ${conn.name || ""}`.toLowerCase();
    const matchedTerms = intentTokens.filter(qt => hay.includes(qt));
    prunedTools.push({
      qualifiedName: decl.name,
      toolName: String(tool.name || decl.name),
      serverId: String(conn.id || ""),
      serverName: String(conn.name || conn.id || ""),
      accessLevel: entry?.accessLevel || classifyMcpToolAccess(tool),
      score: Number((matchedTerms.length * 1.2).toFixed(2)),
      matchedTerms,
      tokensEstimate: declTokensByName.get(decl.name) || 36,
    });
  }

  const matchedResources = [];
  for (const conn of list) {
    if (!conn || conn.enabled === false) continue;
    const roles = Array.isArray(conn.enabledRoles) ? conn.enabledRoles : ["coordinator", "worker"];
    if (!roles.includes(cleanRole)) continue;
    for (const res of Array.isArray(conn.resources) ? conn.resources : []) {
      if (!res || !res.uri) continue;
      const hay = `${res.uri} ${res.name || ""} ${res.description || ""}`.toLowerCase();
      let score = 0;
      for (const qt of intentTokens) {
        if (String(res.uri).toLowerCase().includes(qt)) score += 2.5;
        if (String(res.name || "").toLowerCase().includes(qt)) score += 2.0;
        if (hay.includes(qt)) score += 1.0;
      }
      if (score > 0 || (!intentTokens.length && matchedResources.length < 3)) {
        matchedResources.push({
          uri: String(res.uri),
          name: String(res.name || res.uri),
          description: String(res.description || ""),
          mimeType: String(res.mimeType || "text/plain"),
          serverId: String(conn.id || ""),
          serverName: String(conn.name || conn.id || ""),
          score: Number(score.toFixed(2)),
        });
      }
    }
  }
  matchedResources.sort((a, b) => b.score - a.score || a.uri.localeCompare(b.uri));

  const savedTokens = Math.max(0, flatTokens - routedTokens);
  const savedPct = flatTokens > 0 ? Math.round((savedTokens / flatTokens) * 100) : 0;

  return {
    mode: normCfg.mode,
    role: cleanRole,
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

export function analyzeMcpEcosystem({
  connectors = [],
  routingConfig = {},
  query = "",
  role = "worker",
} = {}) {
  const list = Array.isArray(connectors) ? connectors.filter(Boolean) : [];
  const enabledConnectors = list.filter(c => c.enabled !== false).length;
  const totalTools = list.reduce((acc, c) => acc + (Array.isArray(c.tools) ? c.tools.length : 0), 0);
  const totalResources = list.reduce((acc, c) => acc + (Array.isArray(c.resources) ? c.resources.length : 0), 0);

  const crossServerOverlaps = [];
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const aTools = Array.isArray(list[i].tools) ? list[i].tools : [];
      const bTools = Array.isArray(list[j].tools) ? list[j].tools : [];
      for (const ta of aTools) {
        const aName = String(ta?.name || "").toLowerCase();
        const aToks = new Set(tokenizeIntent(`${ta?.name || ""} ${ta?.description || ""}`));
        for (const tb of bTools) {
          const bName = String(tb?.name || "").toLowerCase();
          if (aName && aName === bName) {
            crossServerOverlaps.push({
              left: `${list[i].name || list[i].id}:${ta.name}`,
              right: `${list[j].name || list[j].id}:${tb.name}`,
              exactCollision: true,
              similarityPct: 100,
              crossServer: true,
            });
            continue;
          }
          const bToks = tokenizeIntent(`${tb?.name || ""} ${tb?.description || ""}`);
          if (!aToks.size || !bToks.length) continue;
          const inter = bToks.filter(t => aToks.has(t)).length;
          const union = new Set([...aToks, ...bToks]).size;
          const simPct = union > 0 ? Math.round((inter / union) * 100) : 0;
          if (simPct >= 60) {
            crossServerOverlaps.push({
              left: `${list[i].name || list[i].id}:${ta.name}`,
              right: `${list[j].name || list[j].id}:${tb.name}`,
              exactCollision: false,
              similarityPct: simPct,
              crossServer: true,
            });
          }
        }
      }
    }
  }

  const crossServerCollisionCount = crossServerOverlaps.filter(o => o.exactCollision).length;

  return {
    topology: {
      totalConnectors: list.length,
      enabledConnectors,
      totalTools,
      totalResources,
      overlapPairsCount: crossServerOverlaps.length,
      crossServerCollisionCount,
    },
    delegation: {
      sideThreadExternalTools: 0,
      coordinatorTools: list.reduce(
        (acc, c) => acc + ((c.enabledRoles || ["coordinator"]).includes("coordinator") ? (c.tools || []).length : 0),
        0
      ),
      workerTools: list.reduce(
        (acc, c) => acc + ((c.enabledRoles || ["worker"]).includes("worker") ? (c.tools || []).length : 0),
        0
      ),
    },
    crossServerOverlaps,
    routingPreview: retrieveMcpToolsForIntent({
      connectors: list,
      query,
      role,
      routingConfig,
    }),
  };
}
