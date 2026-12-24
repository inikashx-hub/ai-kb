import {
  EDGE_BUILTIN_RESOURCES,
  EDGE_BUILTIN_TOOLS,
  classifyWorkerMcpTool,
  parseWorkerMcpBody,
  sanitizeMcpId,
  validateWorkerMcpUrl,
} from "./mcp-helpers.mjs";
import { isVertexExpressKey } from "../../../web/lib/gemini-cascade-core.mjs";
import { isEncryptedSecretEnvelope } from "../../../web/lib/security-core.mjs";
import {
  MCP_DISCOVER_TOOL_NAME,
  buildMcpGeminiToolDeclarations,
  buildMcpToolCanonicalText,
  buildMcpToolQualifiedName,
  computeMcpManifestDigest,
  sanitizeMcpServerId,
} from "../../../web/lib/mcp-core.mjs";
import {
  normalizeEcosystemRoutingConfig,
  retrieveMcpToolsForIntent,
} from "../../../web/lib/mcp-routing-core.mjs";
import {
  MCP_PROTOCOL_LATEST,
  MCP_PROTOCOL_LEGACY,
  buildMcpInitializeParams,
  buildMcpRequestHeaders,
  enforceAttestedExtensionPolicy,
  isProtocolVersionMismatchError,
  normalizeMcpProtocolProfile,
  parseInitializeProtocolProfile,
  shouldSkipInitializePerCall,
} from "../../../web/lib/mcp-protocol-core.mjs";

export function createWorkerMcpPool({
  EDGE_BUILTIN_MCP_ID = "edge-study-vault",
  collectGeminiKeys,
  buildGeminiUrl,
} = {}) {
  function parseWorkerRowProtocolProfile(r) {
    let parsedProfile = {};
    try {
      parsedProfile = JSON.parse(String(r?.protocol_profile_json || "{}"));
    } catch (err) {
      console.warn("[worker-mcp-pool] invalid protocol_profile_json:", String(err?.message || err));
    }
    const attested = Boolean(r?.transport === "builtin" || r?.attested_digest);
    const driftDetected = Boolean(r?.drift_detected);
    return normalizeMcpProtocolProfile(parsedProfile, {
      transport: String(r?.transport || "streamable_http"),
      attested,
      driftDetected,
    });
  }

  function listMcpConnectorsPublic() {
    const rows = this.sql
      .exec(
        "SELECT * FROM mcp_connectors ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END, updated_at DESC",
        EDGE_BUILTIN_MCP_ID
      )
      .toArray();
    return rows.map((r) => {
      let headersMeta = {};
      let enabledRoles = ["coordinator", "worker"];
      let tools = [];
      let resources = [];
      const rawHdr = String(r.headers_json || "");
      if (isEncryptedSecretEnvelope(rawHdr)) {
        headersMeta = { __enc: rawHdr, keys: ["Authorization"] };
      } else {
        try {
          headersMeta = JSON.parse(rawHdr || "{}");
        } catch (err) {
          console.warn(`[worker-mcp-pool] invalid headers_json for ${r.id}:`, String(err?.message || err));
        }
      }
      try {
        enabledRoles = JSON.parse(r.enabled_roles_json || '["coordinator","worker"]');
      } catch (err) {
        console.warn(`[worker-mcp-pool] invalid enabled_roles_json for ${r.id}:`, String(err?.message || err));
      }
      try {
        tools = JSON.parse(r.tools_json || "[]");
      } catch (err) {
        console.warn(`[worker-mcp-pool] invalid tools_json for ${r.id}:`, String(err?.message || err));
      }
      try {
        resources = JSON.parse(r.resources_json || "[]");
      } catch (err) {
        console.warn(`[worker-mcp-pool] invalid resources_json for ${r.id}:`, String(err?.message || err));
      }
      const headerKeys = Array.isArray(headersMeta?.keys)
        ? headersMeta.keys.map((k) => String(k))
        : Object.keys(headersMeta || {}).filter((k) => k !== "__enc");
      const protocolProfile = this.parseWorkerRowProtocolProfile(r);
      const safeTools = Array.isArray(tools) ? tools : [];
      const safeResources = Array.isArray(resources) ? resources : [];
      const manifestDigest = computeMcpManifestDigest(safeTools, safeResources, {
        extensions: protocolProfile.extensions,
      });
      const attestedDigest = String(r.attested_digest || (r.transport === "builtin" ? manifestDigest : ""));
      const driftDetected = Boolean(
        r.drift_detected || (r.transport !== "builtin" && attestedDigest && attestedDigest !== manifestDigest)
      );
      return {
        id: r.id,
        name: r.name,
        transport: r.transport,
        endpoint: r.endpoint,
        builtIn: r.transport === "builtin",
        enabled: Boolean(r.enabled),
        enabledRoles,
        writePolicy: r.write_policy === "deny" ? "deny" : "ask",
        hasAuth: headerKeys.length > 0,
        authHeaderName: headerKeys[0] || "",
        status: r.status,
        lastError: r.last_error,
        lastSyncedAt: r.last_synced_at,
        manifestDigest,
        attestedDigest,
        driftDetected,
        protocolProfile: enforceAttestedExtensionPolicy(protocolProfile, {
          attested: Boolean(r.transport === "builtin" || attestedDigest),
          driftDetected,
        }),
        tools: safeTools.map((t) => ({
          name: String(t?.name || ""),
          description: String(t?.description || ""),
          accessLevel: classifyWorkerMcpTool(t),
          annotations: t?.annotations && typeof t.annotations === "object" ? t.annotations : {},
          inputSchema: t?.inputSchema || { type: "object", properties: {} },
        })),
        resources: safeResources,
      };
    });
  }

  function getMcpConnectorRow(id) {
    const cleanId = sanitizeMcpId(id);
    const rows = this.sql.exec("SELECT * FROM mcp_connectors WHERE id = ?", cleanId).toArray();
    return rows.length ? rows[0] : null;
  }

  function getWorkerMcpRoutingConfig() {
    const raw = this.getMeta("mcpRoutingConfigJson", "");
    if (!raw) return normalizeEcosystemRoutingConfig({});
    try {
      return normalizeEcosystemRoutingConfig(JSON.parse(raw));
    } catch (err) {
      console.warn("[worker-mcp-pool] invalid mcpRoutingConfigJson:", String(err?.message || err));
      return normalizeEcosystemRoutingConfig({});
    }
  }

  function setWorkerMcpRoutingConfig(patch = {}) {
    const current = this.getWorkerMcpRoutingConfig();
    const next = normalizeEcosystemRoutingConfig({ ...current, ...(patch && typeof patch === "object" ? patch : {}) });
    this.setMeta("mcpRoutingConfigJson", JSON.stringify(next), new Date().toISOString());
    return next;
  }

  async function embedWorkerTexts(texts = [], { signal = null } = {}) {
    const keys = collectGeminiKeys(this.env);
    const items = (Array.isArray(texts) ? texts : []).map((t) => String(t || "").trim().slice(0, 4000)).filter(Boolean);
    if (!keys.length || !items.length) return null;
    const fetcher = typeof this.env.__FETCH_GEMINI === "function" ? this.env.__FETCH_GEMINI : fetch;
    const out = [];
    for (const text of items) {
      let embedded = null;
      for (const apiKey of keys.slice(0, 3)) {
        const invoke = async (useVertex) => {
          const url = buildGeminiUrl("gemini-embedding-2", "embedContent", apiKey, { useVertex });
          const resp = await fetcher(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            ...(signal ? { signal } : {}),
            body: JSON.stringify({
              content: { parts: [{ text }] },
              outputDimensionality: 256,
            }),
          });
          if (!resp?.ok) {
            const err = new Error(`Embed HTTP ${resp?.status || 500}`);
            err.status = resp?.status;
            throw err;
          }
          const data = await resp.json().catch(() => null);
          return Array.isArray(data?.embedding?.values) ? data.embedding.values : [];
        };
        try {
          let vec = [];
          try {
            vec = await invoke(false);
          } catch (primaryErr) {
            if (signal?.aborted) throw primaryErr;
            if (isVertexExpressKey(apiKey) && [400, 401, 403, 404].includes(Number(primaryErr?.status))) {
              vec = await invoke(true);
            } else {
              throw primaryErr;
            }
          }
          if (vec.length > 0) {
            embedded = vec;
            break;
          }
        } catch (err) {
          if (signal?.aborted || err?.name === "AbortError") throw err;
        }
      }
      if (!embedded) return null;
      out.push(embedded);
    }
    return out;
  }

  function getWorkerToolVectorsMap() {
    const map = new Map();
    try {
      const rows = this.sql.exec("SELECT tool_key, vector_json FROM mcp_tool_vectors").toArray();
      for (const r of rows) {
        try {
          const vec = JSON.parse(r.vector_json || "[]");
          if (Array.isArray(vec) && vec.length > 0) map.set(r.tool_key, vec);
        } catch (parseErr) {
          console.warn(`[worker-mcp-pool] invalid vector_json for ${r.tool_key}:`, String(parseErr?.message || parseErr));
        }
      }
    } catch (sqlErr) {
      console.warn("[worker-mcp-pool] getWorkerToolVectorsMap SQL failed:", String(sqlErr?.message || sqlErr));
    }
    return map;
  }

  async function warmWorkerMcpToolVectors(serverId = "", { signal = null } = {}) {
    const keys = collectGeminiKeys(this.env);
    if (!keys.length) {
      return { indexedCount: 0, totalVectors: this.getWorkerToolVectorsMap().size, backend: "bm25_fallback" };
    }
    const cleanFilter = serverId ? sanitizeMcpServerId(serverId) : "";
    const connectors = this.listMcpConnectorsPublic();
    const existingDigests = new Map();
    try {
      const rows = this.sql.exec("SELECT tool_key, manifest_digest FROM mcp_tool_vectors").toArray();
      for (const r of rows) existingDigests.set(r.tool_key, r.manifest_digest);
    } catch (err) {
      console.warn("[worker-mcp-pool] existing digests query failed:", String(err?.message || err));
    }

    const pending = [];
    for (const conn of connectors) {
      if (!conn || conn.enabled === false) continue;
      if (cleanFilter && conn.id !== cleanFilter) continue;
      const digest = String(conn.manifestDigest || conn.attestedDigest || "");
      for (const tool of Array.isArray(conn.tools) ? conn.tools : []) {
        if (!tool || !tool.name) continue;
        const toolKey = buildMcpToolQualifiedName(conn.id, tool.name);
        if (existingDigests.get(toolKey) === digest) continue;
        pending.push({
          toolKey,
          serverId: conn.id,
          manifestDigest: digest,
          text: buildMcpToolCanonicalText({ connector: conn, tool }),
        });
      }
    }

    let indexedCount = 0;
    for (let i = 0; i < pending.length; i += 6) {
      const batch = pending.slice(i, i + 6);
      const vectors = await this.embedWorkerTexts(batch.map((b) => b.text), { signal }).catch(() => null);
      if (!Array.isArray(vectors) || !vectors.length) break;
      const now = Date.now();
      for (let j = 0; j < batch.length; j += 1) {
        const vec = vectors[j];
        if (!Array.isArray(vec) || !vec.length) continue;
        this.sql.exec(
          `INSERT INTO mcp_tool_vectors (tool_key, server_id, manifest_digest, model_id, dims, vector_json, updated_at_ms)
           VALUES (?, ?, ?, 'gemini-embedding-2', ?, ?, ?)
           ON CONFLICT(tool_key) DO UPDATE SET
             manifest_digest = excluded.manifest_digest,
             dims = excluded.dims,
             vector_json = excluded.vector_json,
             updated_at_ms = excluded.updated_at_ms`,
          batch[j].toolKey,
          batch[j].serverId,
          batch[j].manifestDigest,
          vec.length,
          JSON.stringify(vec),
          now
        );
        indexedCount += 1;
      }
    }
    const totalVectors = this.getWorkerToolVectorsMap().size;
    return {
      indexedCount,
      totalVectors,
      backend: totalVectors > 0 ? "hybrid_embeddings" : "bm25_fallback",
    };
  }

  function recordWorkerMcpTransition({ role = "worker", prevTool = "", nextTool = "", ok = true } = {}) {
    const cleanRole = role === "side" ? "side" : role === "coordinator" ? "coordinator" : "worker";
    if (cleanRole === "side") return null;
    const prev = String(prevTool || "").trim().slice(0, 80);
    const next = String(nextTool || "").trim().slice(0, 80);
    if (!prev || !next || prev === next || prev === MCP_DISCOVER_TOOL_NAME || next === MCP_DISCOVER_TOOL_NAME) {
      return null;
    }
    const now = Date.now();
    this.sql.exec(
      `INSERT INTO mcp_tool_transitions (role, prev_tool, next_tool, transition_count, success_count, last_used_at_ms)
       VALUES (?, ?, ?, 1, ?, ?)
       ON CONFLICT(role, prev_tool, next_tool) DO UPDATE SET
         transition_count = mcp_tool_transitions.transition_count + 1,
         success_count = mcp_tool_transitions.success_count + ?,
         last_used_at_ms = excluded.last_used_at_ms`,
      cleanRole,
      prev,
      next,
      ok ? 1 : 0,
      now,
      ok ? 1 : 0
    );
    return { role: cleanRole, prevTool: prev, nextTool: next };
  }

  function getWorkerMcpTransitionEdges(role = "", limit = 24) {
    const filterRole = role === "coordinator" || role === "worker" ? role : "";
    const lim = Math.max(1, Math.min(64, Number(limit) || 24));
    try {
      const rows = filterRole
        ? this.sql
            .exec(
              "SELECT role, prev_tool, next_tool, transition_count, success_count, last_used_at_ms FROM mcp_tool_transitions WHERE role = ? ORDER BY transition_count DESC, success_count DESC LIMIT ?",
              filterRole,
              lim
            )
            .toArray()
        : this.sql
            .exec(
              "SELECT role, prev_tool, next_tool, transition_count, success_count, last_used_at_ms FROM mcp_tool_transitions ORDER BY transition_count DESC, success_count DESC LIMIT ?",
              lim
            )
            .toArray();
      return rows.map((r) => ({
        role: r.role,
        prevTool: r.prev_tool,
        nextTool: r.next_tool,
        transitionCount: Number(r.transition_count || 0),
        successCount: Number(r.success_count || 0),
        lastUsedAtMs: Number(r.last_used_at_ms || 0),
      }));
    } catch (err) {
      console.warn("[worker-mcp-pool] transition edge query failed:", String(err?.message || err));
      return [];
    }
  }

  async function embedWorkerQueryWithCache(query = "", { signal = null } = {}) {
    const cleanQ = String(query || "").trim().slice(0, 600);
    const cfg = this.getWorkerMcpRoutingConfig();
    if (!cleanQ || cfg.semanticMode === "bm25_only") return null;
    const key = cleanQ.toLowerCase();
    if (this.mcpQueryVectorLru.has(key)) {
      const hit = this.mcpQueryVectorLru.get(key);
      this.mcpQueryVectorLru.delete(key);
      this.mcpQueryVectorLru.set(key, hit);
      return hit;
    }
    const vecs = await this.embedWorkerTexts([cleanQ], { signal }).catch(() => null);
    const vec = Array.isArray(vecs?.[0]) && vecs[0].length > 0 ? vecs[0] : null;
    if (vec) {
      if (this.mcpQueryVectorLru.size >= 64) {
        const oldest = this.mcpQueryVectorLru.keys().next().value;
        if (oldest) this.mcpQueryVectorLru.delete(oldest);
      }
      this.mcpQueryVectorLru.set(key, vec);
    }
    return vec;
  }

  async function getWorkerMcpRoutingContextAsync({ query = "", role = "worker", signal = null, forceSemantic = false } = {}) {
    const cleanRole = role === "side" ? "side" : role === "coordinator" ? "coordinator" : "worker";
    if (cleanRole === "side") {
      return { queryVector: null, toolVectors: new Map(), transitionEdges: [] };
    }
    const cfg = this.getWorkerMcpRoutingConfig();
    const wantSemantic = (forceSemantic || cfg.mode !== "static_all") && cfg.semanticMode !== "bm25_only";
    if (wantSemantic) {
      await this.warmWorkerMcpToolVectors("", { signal }).catch(() => {});
    }
    const queryVector = wantSemantic && query ? await this.embedWorkerQueryWithCache(query, { signal }) : null;
    return {
      queryVector,
      toolVectors: this.getWorkerToolVectorsMap(),
      transitionEdges: this.getWorkerMcpTransitionEdges(cleanRole),
    };
  }

  function attachWorkerRowsToMcpBundle(bundle) {
    const rawRows = this.sql.exec("SELECT * FROM mcp_connectors").toArray();
    const rowById = new Map(rawRows.map((r) => [r.id, r]));
    const toolLookup = new Map();
    for (const [qName, entry] of bundle?.toolLookup instanceof Map ? bundle.toolLookup.entries() : []) {
      const srvId = entry?.connector?.id || "";
      const row = rowById.get(srvId) || this.getMcpConnectorRow(srvId);
      toolLookup.set(qName, { ...entry, ...(row ? { connectorRow: row } : {}) });
    }
    return {
      declarations: Array.isArray(bundle?.declarations) ? bundle.declarations : [],
      toolLookup,
      routingTrace: bundle?.routingTrace || null,
    };
  }

  function buildWorkerMcpToolBundle(role = "worker", opts = {}) {
    if (role === "side") {
      return { declarations: [], toolLookup: new Map(), routingTrace: { mode: "isolated_side", role: "side", selectedTools: [] } };
    }
    const cleanRole = role === "coordinator" ? "coordinator" : "worker";
    const pubConnectors = this.listMcpConnectorsPublic();
    const cfg = opts.routingConfig ? normalizeEcosystemRoutingConfig(opts.routingConfig) : this.getWorkerMcpRoutingConfig();
    const bundle = buildMcpGeminiToolDeclarations(pubConnectors, cleanRole, opts.maxTools, {
      routingConfig: cfg,
      userIntentText: String(opts.userIntentText || ""),
      queryVector: opts.queryVector || null,
      toolVectors: opts.toolVectors || this.getWorkerToolVectorsMap(),
      transitionEdges: Array.isArray(opts.transitionEdges) ? opts.transitionEdges : this.getWorkerMcpTransitionEdges(cleanRole),
      excludeTools: Array.isArray(opts.excludeTools) ? opts.excludeTools : [],
      usedTools: Array.isArray(opts.usedTools) ? opts.usedTools : [],
      connectorFilter: String(opts.connectorFilter || ""),
      includeDiscoveryMetaTool:
        typeof opts.includeDiscoveryMetaTool === "boolean" ? opts.includeDiscoveryMetaTool : cfg.discoverMetaTool !== false,
    });
    return this.attachWorkerRowsToMcpBundle(bundle);
  }

  async function buildWorkerMcpToolBundleAsync(role = "worker", opts = {}) {
    if (role === "side") {
      return { declarations: [], toolLookup: new Map(), routingTrace: { mode: "isolated_side", role: "side", selectedTools: [] } };
    }
    const cleanRole = role === "coordinator" ? "coordinator" : "worker";
    const routingCtx = await this.getWorkerMcpRoutingContextAsync({
      query: String(opts.userIntentText || ""),
      role: cleanRole,
      signal: opts.signal || null,
    }).catch(() => ({ queryVector: null, toolVectors: new Map(), transitionEdges: [] }));
    return this.buildWorkerMcpToolBundle(cleanRole, {
      ...opts,
      queryVector: routingCtx.queryVector,
      toolVectors: routingCtx.toolVectors,
      transitionEdges: routingCtx.transitionEdges,
    });
  }

  async function discoverWorkerMcpToolsForRun({
    query = "",
    connectorId = "",
    role = "worker",
    excludeTools = [],
    usedTools = [],
    limit = 4,
    signal = null,
  } = {}) {
    const cleanRole = role === "side" ? "side" : role === "coordinator" ? "coordinator" : "worker";
    if (cleanRole === "side") {
      return {
        ok: false,
        scoringBackend: "isolated_side",
        declarations: [],
        toolLookup: new Map(),
        activatedTools: [],
        matchedResources: [],
      };
    }
    const cleanLimit = Math.max(1, Math.min(6, Number.parseInt(String(limit ?? 4), 10) || 4));
    const routingCfg = this.getWorkerMcpRoutingConfig();
    const routingCtx = await this.getWorkerMcpRoutingContextAsync({ query, role: cleanRole, signal, forceSemantic: true });
    const pubConnectors = this.listMcpConnectorsPublic();
    const rawPack = buildMcpGeminiToolDeclarations(pubConnectors, cleanRole, cleanLimit, {
      routingConfig: { ...routingCfg, mode: "rag_mcp_adaptive", topK: cleanLimit },
      userIntentText: query,
      connectorFilter: connectorId,
      excludeTools,
      usedTools,
      queryVector: routingCtx.queryVector,
      toolVectors: routingCtx.toolVectors,
      transitionEdges: routingCtx.transitionEdges,
      includeDiscoveryMetaTool: false,
    });
    const pack = this.attachWorkerRowsToMcpBundle(rawPack);
    const trace = retrieveMcpToolsForIntent({
      connectors: pubConnectors,
      query,
      role: cleanRole,
      routingConfig: { ...routingCfg, mode: "rag_mcp_adaptive", topK: cleanLimit },
      excludeTools,
      usedTools,
      queryVector: routingCtx.queryVector,
      toolVectors: routingCtx.toolVectors,
      transitionEdges: routingCtx.transitionEdges,
      includeDiscoveryMetaTool: false,
    });
    return {
      ok: true,
      scoringBackend: rawPack.routingTrace.scoringBackend,
      declarations: pack.declarations,
      toolLookup: pack.toolLookup,
      activatedTools: rawPack.routingTrace.selectedTools,
      matchedResources: trace.matchedResources,
    };
  }

  function getValidWorkerHttpSession(connectorRow) {
    if (!connectorRow?.id) return null;
    const rec = this.mcpHttpSessions.get(connectorRow.id);
    if (!rec) return null;
    if (Date.now() - rec.lastUsedAtMs > this.mcpHttpSessionTtlMs) {
      this.mcpHttpSessions.delete(connectorRow.id);
      return null;
    }
    if (connectorRow.endpoint && rec.endpoint && connectorRow.endpoint !== rec.endpoint) {
      this.mcpHttpSessions.delete(connectorRow.id);
      return null;
    }
    return rec;
  }

  function getWorkerMcpPoolStatus(serverId = "") {
    const cleanFilter = serverId ? sanitizeMcpId(serverId) : "";
    const now = Date.now();
    const list = [];
    for (const c of this.listMcpConnectorsPublic()) {
      if (cleanFilter && c.id !== cleanFilter) continue;
      if (c.transport === "streamable_http") {
        const sess = this.getValidWorkerHttpSession({ id: c.id, endpoint: c.endpoint });
        const stateless = Boolean(c.protocolProfile?.stateless || sess?.stateless);
        list.push({
          serverId: c.id,
          serverName: c.name,
          transport: "streamable_http",
          state: sess ? (stateless ? "on_demand" : "warm") : stateless ? "on_demand" : "idle",
          pid: 0,
          sessionPrefix: sess?.sessionId ? String(sess.sessionId).slice(0, 8) : "",
          protocolVersion: sess?.protocolVersion || c.protocolProfile?.protocolVersion || "",
          callCount: sess?.callCount || 0,
          spawnCount: 0,
          reinitCount: sess?.reinitCount || 0,
          lastUsedAtMs: sess?.lastUsedAtMs || 0,
          idleExpiresInMs: sess ? Math.max(0, this.mcpHttpSessionTtlMs - (now - sess.lastUsedAtMs)) : 0,
        });
      } else {
        list.push({
          serverId: c.id,
          serverName: c.name,
          transport: c.transport,
          state: "on_demand",
          pid: 0,
          sessionPrefix: "",
          protocolVersion: c.protocolProfile?.protocolVersion || MCP_PROTOCOL_LATEST,
          callCount: 0,
          spawnCount: 0,
          reinitCount: 0,
          lastUsedAtMs: 0,
          idleExpiresInMs: 0,
        });
      }
    }
    const warmHttpCount = list.filter((x) => x.transport === "streamable_http" && x.state === "warm").length;
    const totalPooledCalls = list.reduce((acc, x) => acc + Number(x.callCount || 0), 0);
    return {
      stdioIdleTtlMs: 0,
      httpSessionTtlMs: this.mcpHttpSessionTtlMs,
      connectors: list,
      summary: {
        warmStdioCount: 0,
        warmHttpCount,
        totalWarmCount: warmHttpCount,
        totalPooledCalls,
      },
    };
  }

  async function ensureWorkerHttpSession(connectorRow, { signal = null, forceReinit = false } = {}) {
    const existing = forceReinit ? null : this.getValidWorkerHttpSession(connectorRow);
    if (existing) {
      existing.lastUsedAtMs = Date.now();
      return existing;
    }
    const prevRec = connectorRow?.id ? this.mcpHttpSessions.get(connectorRow.id) : null;
    const reinitCount = forceReinit ? Number(prevRec?.reinitCount || 0) + 1 : Number(prevRec?.reinitCount || 0);
    const protocolProfile = this.parseWorkerRowProtocolProfile(connectorRow);
    let activeVersion = protocolProfile.protocolVersion || MCP_PROTOCOL_LATEST;
    let initResp;
    try {
      initResp = await this.callWorkerMcpHttp(
        connectorRow,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: buildMcpInitializeParams({
            clientName: "ai-kb-edge",
            clientVersion: "1.0.0",
            preferVersion: activeVersion,
            includeExtensions: activeVersion === MCP_PROTOCOL_LATEST,
          }),
        },
        { protocolVersion: activeVersion, signal }
      );
    } catch (err) {
      if (!isProtocolVersionMismatchError(err)) throw err;
      activeVersion = MCP_PROTOCOL_LEGACY;
      initResp = await this.callWorkerMcpHttp(
        connectorRow,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: buildMcpInitializeParams({
            clientName: "ai-kb-edge",
            clientVersion: "1.0.0",
            preferVersion: MCP_PROTOCOL_LEGACY,
            includeExtensions: false,
          }),
        },
        { protocolVersion: activeVersion, signal }
      );
    }
    const parsedProf = parseInitializeProtocolProfile(initResp.result || {}, {
      transport: "streamable_http",
      requestedVersion: activeVersion,
      nowIso: new Date().toISOString(),
    });
    const finalVersion = parsedProf.protocolVersion || activeVersion;
    const sessionId = parsedProf.stateless ? "" : initResp.sessionId || "";
    if (!parsedProf.stateless) {
      try {
        await this.callWorkerMcpHttp(
          connectorRow,
          { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
          { sessionId, protocolVersion: finalVersion, signal }
        );
      } catch (err) {
        console.warn("[worker-mcp-pool] notifications/initialized failed:", String(err?.message || err));
      }
    }
    const record = {
      sessionId,
      protocolVersion: finalVersion,
      stateless: Boolean(parsedProf.stateless),
      callCount: Number(prevRec?.callCount || 0),
      reinitCount,
      lastUsedAtMs: Date.now(),
      endpoint: connectorRow.endpoint || "",
    };
    if (connectorRow?.id) {
      this.mcpHttpSessions.set(connectorRow.id, record);
    }
    return record;
  }

  async function callWorkerWithPooledSession(connectorRow, payloadOrFn, { signal = null } = {}) {
    const prof = this.parseWorkerRowProtocolProfile(connectorRow);
    const skipInit = shouldSkipInitializePerCall({ transport: connectorRow.transport, protocolProfile: prof });
    let sess = skipInit
      ? this.getValidWorkerHttpSession(connectorRow) || {
          sessionId: "",
          protocolVersion: prof.protocolVersion || MCP_PROTOCOL_LATEST,
          stateless: true,
          callCount: 0,
          reinitCount: 0,
          lastUsedAtMs: Date.now(),
          endpoint: connectorRow.endpoint || "",
        }
      : await this.ensureWorkerHttpSession(connectorRow, { signal, forceReinit: false });

    const invoke = async (activeSess) => {
      const payload = typeof payloadOrFn === "function" ? payloadOrFn(activeSess) : payloadOrFn;
      const resp = await this.callWorkerMcpHttp(connectorRow, payload, {
        sessionId: activeSess.sessionId,
        protocolVersion: activeSess.protocolVersion,
        signal,
      });
      activeSess.lastUsedAtMs = Date.now();
      activeSess.callCount = Number(activeSess.callCount || 0) + 1;
      if (resp.sessionId && !activeSess.stateless) {
        activeSess.sessionId = resp.sessionId;
      }
      if (connectorRow?.id && !activeSess.stateless) {
        this.mcpHttpSessions.set(connectorRow.id, activeSess);
      }
      return resp;
    };

    try {
      return await invoke(sess);
    } catch (err) {
      const msg = String(err?.message || "");
      const isExpired = Number(err?.httpStatus) === 404 || /\bHTTP 404\b|session|initialize|not initialized|expired/i.test(msg);
      if (isExpired) {
        if (connectorRow?.id) this.mcpHttpSessions.delete(connectorRow.id);
        sess = await this.ensureWorkerHttpSession(connectorRow, { signal, forceReinit: true });
        return await invoke(sess);
      }
      throw err;
    }
  }

  async function reconnectWorkerMcpPool(serverId = "") {
    const cleanFilter = serverId ? sanitizeMcpId(serverId) : "";
    const targets = cleanFilter
      ? [this.getMcpConnectorRow(cleanFilter)].filter(Boolean)
      : this.sql.exec("SELECT * FROM mcp_connectors").toArray();
    if (cleanFilter && !targets.length) throw new Error(`Connector "${serverId}" not found.`);
    for (const row of targets) {
      this.mcpHttpSessions.delete(row.id);
    }
    if (cleanFilter && targets[0].enabled && targets[0].transport === "streamable_http") {
      await this.ensureWorkerHttpSession(targets[0], { forceReinit: true }).catch(() => {});
    }
    return this.getWorkerMcpPoolStatus(cleanFilter);
  }

  async function callWorkerMcpHttp(connectorRow, payload, sessionOrOpts = "") {
    const opts =
      typeof sessionOrOpts === "string"
        ? { sessionId: sessionOrOpts }
        : sessionOrOpts && typeof sessionOrOpts === "object"
          ? sessionOrOpts
          : {};
    const sessionId = String(opts.sessionId || "");
    const protocolVersion = opts.protocolVersion || MCP_PROTOCOL_LEGACY;
    const allowLocalhost = this.env.ALLOW_LOCAL_MCP_TEST === "1";
    const check = validateWorkerMcpUrl(connectorRow.endpoint, { allowLocalhost });
    if (!check.ok) throw new Error(check.error);

    const storedHeaders = await this.unsealMcpHeadersRecord(connectorRow.headers_json || "{}");
    const headers = buildMcpRequestHeaders({
      protocolVersion,
      sessionId,
      customHeaders: storedHeaders,
    });
    const fetcher = typeof this.env.__FETCH_MCP === "function" ? this.env.__FETCH_MCP : fetch;
    const resp = await fetcher(check.url, {
      method: "POST",
      headers,
      redirect: "error",
      ...(opts.signal ? { signal: opts.signal } : {}),
      body: JSON.stringify(payload),
    });
    const nextSessionId = resp.headers.get("Mcp-Session-Id") || resp.headers.get("mcp-session-id") || sessionId;
    const ct = resp.headers.get("content-type") || "";
    const rawText = await resp.text().catch(() => "");
    if (!resp.ok) {
      const err = new Error(`MCP server HTTP ${resp.status}: ${rawText.slice(0, 200)}`);
      err.httpStatus = resp.status;
      throw err;
    }
    if (payload.id === undefined || payload.id === null) return { ok: true, result: null, sessionId: nextSessionId };
    const parsed = parseWorkerMcpBody(ct, rawText, payload.id);
    if (!parsed.ok) throw new Error(parsed.error);
    return { ok: true, result: parsed.result, sessionId: nextSessionId };
  }

  async function discoverWorkerMcpConnector(connectorRow) {
    const nowIso = new Date().toISOString();
    if (connectorRow.transport === "builtin") {
      return {
        tools: EDGE_BUILTIN_TOOLS,
        resources: EDGE_BUILTIN_RESOURCES,
        protocolProfile: normalizeMcpProtocolProfile({}, { transport: "builtin", attested: true, nowIso }),
      };
    }

    let requestedVersion = MCP_PROTOCOL_LATEST;
    let initResp;
    try {
      initResp = await this.callWorkerMcpHttp(
        connectorRow,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: buildMcpInitializeParams({
            clientName: "ai-kb-edge",
            clientVersion: "1.0.0",
            preferVersion: MCP_PROTOCOL_LATEST,
          }),
        },
        { protocolVersion: MCP_PROTOCOL_LATEST }
      );
    } catch (err) {
      if (!isProtocolVersionMismatchError(err)) throw err;
      requestedVersion = MCP_PROTOCOL_LEGACY;
      initResp = await this.callWorkerMcpHttp(
        connectorRow,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: buildMcpInitializeParams({
            clientName: "ai-kb-edge",
            clientVersion: "1.0.0",
            preferVersion: MCP_PROTOCOL_LEGACY,
            includeExtensions: false,
          }),
        },
        { protocolVersion: MCP_PROTOCOL_LEGACY }
      );
    }

    let existingOptIn = false;
    try {
      const prevProf = JSON.parse(String(connectorRow.protocol_profile_json || "{}"));
      existingOptIn = Boolean(prevProf?.extensions?.mcpAppsOptIn);
    } catch (err) {
      console.warn("[worker-mcp-pool] invalid existing protocol_profile_json:", String(err?.message || err));
    }

    const protocolProfile = parseInitializeProtocolProfile(initResp.result || {}, {
      transport: "streamable_http",
      requestedVersion,
      existingOptIn,
      attested: Boolean(connectorRow.attested_digest && !connectorRow.drift_detected),
      driftDetected: Boolean(connectorRow.drift_detected),
      nowIso,
    });
    const sessionId = protocolProfile.stateless ? "" : initResp.sessionId || "";
    const activeVersion = protocolProfile.protocolVersion;

    if (!protocolProfile.stateless) {
      try {
        await this.callWorkerMcpHttp(
          connectorRow,
          { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
          { sessionId, protocolVersion: activeVersion }
        );
      } catch (err) {
        console.warn("[worker-mcp-pool] discover notifications/initialized failed:", String(err?.message || err));
      }
    }

    if (connectorRow?.id && !protocolProfile.stateless && sessionId) {
      this.mcpHttpSessions.set(connectorRow.id, {
        sessionId,
        protocolVersion: activeVersion,
        stateless: false,
        callCount: 0,
        reinitCount: 0,
        lastUsedAtMs: Date.now(),
        endpoint: connectorRow.endpoint || "",
      });
    } else if (connectorRow?.id && protocolProfile.stateless) {
      this.mcpHttpSessions.delete(connectorRow.id);
    }

    const toolsResp = await this.callWorkerMcpHttp(
      connectorRow,
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      { sessionId, protocolVersion: activeVersion }
    );
    let resources = [];
    try {
      const resResp = await this.callWorkerMcpHttp(
        connectorRow,
        { jsonrpc: "2.0", id: 3, method: "resources/list", params: {} },
        { sessionId, protocolVersion: activeVersion }
      );
      if (Array.isArray(resResp.result?.resources)) resources = resResp.result.resources;
    } catch (err) {
      console.warn("[worker-mcp-pool] optional resources/list failed:", String(err?.message || err));
    }
    return {
      tools: Array.isArray(toolsResp.result?.tools) ? toolsResp.result.tools : [],
      resources,
      protocolProfile,
    };
  }

  return {
    parseWorkerRowProtocolProfile,
    listMcpConnectorsPublic,
    getMcpConnectorRow,
    getWorkerMcpRoutingConfig,
    setWorkerMcpRoutingConfig,
    embedWorkerTexts,
    getWorkerToolVectorsMap,
    warmWorkerMcpToolVectors,
    recordWorkerMcpTransition,
    getWorkerMcpTransitionEdges,
    embedWorkerQueryWithCache,
    getWorkerMcpRoutingContextAsync,
    attachWorkerRowsToMcpBundle,
    buildWorkerMcpToolBundle,
    buildWorkerMcpToolBundleAsync,
    discoverWorkerMcpToolsForRun,
    getValidWorkerHttpSession,
    getWorkerMcpPoolStatus,
    ensureWorkerHttpSession,
    callWorkerWithPooledSession,
    reconnectWorkerMcpPool,
    callWorkerMcpHttp,
    discoverWorkerMcpConnector,
  };
}
