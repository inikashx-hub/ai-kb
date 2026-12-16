// Pure zero-dependency MCP Ecosystem Topology & RAG-MCP Intent Routing helpers
// shared across Express server, Cloudflare Worker, browser UI, and tests.
import { buildMcpGeminiToolDeclarations, buildMcpToolQualifiedName, classifyMcpToolAccess, computeCosineSimilarity, scoreBm25Documents, scoreMcpCandidatesHybrid, tokenizeSemanticTerms, } from "./mcp-core.js";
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
export function normalizeEcosystemRoutingConfig(cfg = {}) {
    const src = cfg && typeof cfg === "object" ? cfg : {};
    const rawMode = String(src.mode || "static_all").trim().toLowerCase();
    const rawSemantic = String(src.semanticMode || "hybrid").trim().toLowerCase();
    const topKNum = Number.parseInt(String(src.topK ?? 6), 10);
    return {
        mode: VALID_MODES.has(rawMode) ? rawMode : "static_all",
        topK: Number.isFinite(topKNum) ? Math.max(1, Math.min(16, topKNum)) : 6,
        crossServerDedupe: Boolean(src.crossServerDedupe),
        semanticMode: VALID_SEMANTIC_MODES.has(rawSemantic) ? rawSemantic : "hybrid",
        useTransitionPriors: src.useTransitionPriors !== false,
        discoverMetaTool: src.discoverMetaTool !== false,
    };
}
function estimateDeclarationTokens(decl) {
    try {
        return Math.max(16, Math.ceil(JSON.stringify(decl).length / 4));
    }
    catch {
        return 40;
    }
}
export function retrieveMcpToolsForIntent({ connectors = [], query = "", role = "worker", routingConfig = {}, queryVector = null, toolVectors = null, transitionEdges = [], usedTools = [], excludeTools = [], includeDiscoveryMetaTool = false, } = {}) {
    const normCfg = normalizeEcosystemRoutingConfig(routingConfig);
    const cleanRole = role === "side" ? "side" : role === "coordinator" ? "coordinator" : "worker";
    const list = Array.isArray(connectors) ? connectors : [];
    if (cleanRole === "side") {
        return {
            mode: "isolated_side",
            role: "side",
            scoringBackend: "isolated_side",
            discoveryMetaToolActive: false,
            transitionPriorsApplied: false,
            routingConfig: normCfg,
            selectedTools: [],
            prunedTools: [],
            matchedResources: [],
            tokenBudget: { flatTokens: 0, routedTokens: 0, savedTokens: 0, savedPct: 0 },
        };
    }
    const flatBundle = buildMcpGeminiToolDeclarations(list, cleanRole, 64, {
        routingConfig: { mode: "static_all", topK: 64, crossServerDedupe: false },
        userIntentText: query,
        excludeTools,
    });
    const routedBundle = buildMcpGeminiToolDeclarations(list, cleanRole, 16, {
        routingConfig: normCfg,
        userIntentText: query,
        queryVector,
        toolVectors,
        transitionEdges,
        usedTools,
        excludeTools,
        includeDiscoveryMetaTool: Boolean(includeDiscoveryMetaTool && normCfg.discoverMetaTool),
    });
    const declTokensByName = new Map();
    let flatTokens = 0;
    for (const decl of flatBundle.declarations) {
        const tok = estimateDeclarationTokens(decl);
        declTokensByName.set(decl.name, tok);
        flatTokens += tok;
    }
    const selectedSet = new Set(routedBundle.routingTrace.selectedTools.map((s) => s.qualifiedName));
    const selectedTools = routedBundle.routingTrace.selectedTools.map((st) => {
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
            semanticScore: Number(st.semanticScore || 0),
            bm25Score: Number(st.bm25Score || 0),
            graphScore: Number(st.graphScore || 0),
            scoringBackend: st.scoringBackend || routedBundle.routingTrace.scoringBackend || "bm25_fallback",
            matchedTerms: st.matchedTerms || [],
            tokensEstimate: declTokensByName.get(st.qualifiedName) || 36,
        };
    });
    const prunedRawCandidates = [];
    for (const decl of flatBundle.declarations) {
        if (selectedSet.has(decl.name))
            continue;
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
    const scoredPrunedPack = scoreMcpCandidatesHybrid({
        candidates: prunedRawCandidates,
        query,
        role: cleanRole,
        routingConfig: normCfg,
        queryVector,
        toolVectors,
        transitionEdges,
        usedTools,
    });
    const prunedTools = scoredPrunedPack.items
        .map((p) => ({
        qualifiedName: p.qualifiedName,
        toolName: p.rawName,
        serverId: p.serverId,
        serverName: p.connectorName,
        accessLevel: p.accessLevel,
        score: p.score,
        semanticScore: p.semanticScore,
        bm25Score: p.bm25Score,
        graphScore: p.graphScore,
        matchedTerms: p.matchedTerms,
        tokensEstimate: p.tokensEstimate,
    }))
        .sort((a, b) => b.score - a.score || a.qualifiedName.localeCompare(b.qualifiedName));
    let routedTokens = 0;
    for (const item of selectedTools) {
        routedTokens += item.tokensEstimate;
    }
    const resourceItems = [];
    for (const conn of list) {
        if (!conn || conn.enabled === false)
            continue;
        const roles = Array.isArray(conn.enabledRoles) ? conn.enabledRoles : ["coordinator", "worker"];
        if (!roles.includes(cleanRole))
            continue;
        for (const res of Array.isArray(conn.resources) ? conn.resources : []) {
            if (!res || !res.uri)
                continue;
            resourceItems.push({
                uri: String(res.uri),
                name: String(res.name || res.uri),
                description: String(res.description || ""),
                mimeType: String(res.mimeType || "text/plain"),
                serverId: String(conn.id || ""),
                serverName: String(conn.name || conn.id || ""),
            });
        }
    }
    const resScores = scoreBm25Documents(query, resourceItems.map(r => ({
        title: `${r.name} ${r.uri}`,
        paramsText: r.serverName,
        text: `${r.uri} ${r.name} ${r.description} ${r.serverName}`,
    })));
    const matchedResources = [];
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
    return {
        mode: normCfg.mode,
        role: cleanRole,
        scoringBackend: routedBundle.routingTrace.scoringBackend || "bm25_fallback",
        discoveryMetaToolActive: Boolean(routedBundle.routingTrace.discoveryMetaToolIncluded),
        transitionPriorsApplied: Boolean(normCfg.useTransitionPriors && (transitionEdges?.length > 0 || usedTools?.length > 0)),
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
export function analyzeMcpEcosystem({ connectors = [], routingConfig = {}, query = "", role = "worker", queryVector = null, toolVectors = null, transitionEdges = [], usedTools = [], poolStatus = null, } = {}) {
    const list = Array.isArray(connectors) ? connectors.filter(Boolean) : [];
    const enabledConnectors = list.filter(c => c.enabled !== false).length;
    const totalTools = list.reduce((acc, c) => acc + (Array.isArray(c.tools) ? c.tools.length : 0), 0);
    const totalResources = list.reduce((acc, c) => acc + (Array.isArray(c.resources) ? c.resources.length : 0), 0);
    const getVec = (connId, toolName) => {
        if (!toolVectors)
            return null;
        const qn = buildMcpToolQualifiedName(connId, toolName);
        if (toolVectors instanceof Map) {
            return toolVectors.get(qn) || toolVectors.get(`${connId}:${toolName}`) || null;
        }
        return toolVectors[qn] || toolVectors[`${connId}:${toolName}`] || null;
    };
    const crossServerOverlaps = [];
    for (let i = 0; i < list.length; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) {
            const aTools = Array.isArray(list[i].tools) ? list[i].tools : [];
            const bTools = Array.isArray(list[j].tools) ? list[j].tools : [];
            for (const ta of aTools) {
                const aName = String(ta?.name || "").toLowerCase();
                const aToks = new Set(tokenizeSemanticTerms(`${ta?.name || ""} ${ta?.description || ""}`, { includeNgrams: false }).baseTokens);
                const aVec = getVec(list[i].id, ta?.name);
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
                    const bVec = getVec(list[j].id, tb?.name);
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
                    if (!aToks.size || !bToks.length)
                        continue;
                    const inter = bToks.filter((t) => aToks.has(t)).length;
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
    const crossServerCollisionCount = crossServerOverlaps.filter(o => o.exactCollision).length;
    const normEdges = (Array.isArray(transitionEdges) ? transitionEdges : [])
        .slice(0, 24)
        .map(e => ({
        role: String(e.role || "worker"),
        prevTool: String(e.prevTool || e.prev_tool || ""),
        nextTool: String(e.nextTool || e.next_tool || ""),
        transitionCount: Number(e.transitionCount ?? e.transition_count ?? e.count ?? 0),
        successCount: Number(e.successCount ?? e.success_count ?? 0),
        successRate: Number(e.transitionCount ?? e.transition_count ?? e.count ?? 0) > 0
            ? Number((Number(e.successCount ?? e.success_count ?? 0) /
                Math.max(1, Number(e.transitionCount ?? e.transition_count ?? e.count ?? 1))).toFixed(2))
            : 0,
        lastUsedAtMs: Number(e.lastUsedAtMs ?? e.last_used_at_ms ?? 0),
    }))
        .filter(e => e.prevTool && e.nextTool)
        .sort((a, b) => b.transitionCount - a.transitionCount || b.successRate - a.successRate);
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
    return {
        topology: {
            totalConnectors: list.length,
            enabledConnectors,
            totalTools,
            totalResources,
            overlapPairsCount: crossServerOverlaps.length,
            crossServerCollisionCount,
            indexedVectorCount: toolVectors instanceof Map ? toolVectors.size : Object.keys(toolVectors || {}).length,
            transitionEdgeCount: normEdges.length,
        },
        delegation: {
            sideThreadExternalTools: 0,
            coordinatorTools: list.reduce((acc, c) => acc + ((c.enabledRoles || ["coordinator"]).includes("coordinator") ? (c.tools || []).length : 0), 0),
            workerTools: list.reduce((acc, c) => acc + ((c.enabledRoles || ["worker"]).includes("worker") ? (c.tools || []).length : 0), 0),
        },
        crossServerOverlaps,
        transitionGraph: normEdges.slice(0, 12),
        ...(poolStatus ? { poolStatus } : {}),
        routingPreview,
    };
}
//# sourceMappingURL=mcp-routing.js.map