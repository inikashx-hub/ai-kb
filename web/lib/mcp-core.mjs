// Pure zero-dependency Model Context Protocol (MCP) helpers shared across
// Node Express server, browser workspace UI, and test suite.

import { makeThreadUid, mergeToolSources } from "./project-core.mjs";

export const MCP_MAX_TOOLS_PER_TURN = 16;

const WRITE_VERB_RE =
  /^(?:create|append|update|upsert|write|add|insert|delete|remove|schedule|post|send|sync|log|mark|complete|archive|set|put|patch|save|modify|edit|assign|clear|revoke)(?:_|$)/i;
const WRITE_SUFFIX_RE =
  /_(?:create|append|update|upsert|write|add|insert|delete|remove|schedule|post|send|sync|log|save|modify|edit|set|put|patch)$/i;
const SAFE_BINARIES = new Set([
  "npx",
  "node",
  "uvx",
  "python",
  "python3",
  "deno",
  "bun",
]);
const SHELL_META_RE = /[;&|`$><\r\n]/;

export function sanitizeMcpServerId(rawId = "", fallbackTitle = "") {
  const src = String(rawId || fallbackTitle || "mcp").trim().toLowerCase();
  const clean = src.replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28);
  return clean || makeThreadUid("mcp").slice(0, 24);
}

export function buildMcpToolQualifiedName(serverId, toolName) {
  const srv = sanitizeMcpServerId(serverId);
  const fn = String(toolName || "tool")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32) || "tool";
  return `mcp__${srv}__${fn}`.slice(0, 64);
}

export function parseMcpToolQualifiedName(qualifiedName = "") {
  const s = String(qualifiedName || "").trim();
  const m = s.match(/^mcp__([a-z0-9_-]{1,28})__([a-zA-Z0-9_-]{1,40})$/);
  if (!m) return { isMcp: false, serverId: "", toolName: s };
  return { isMcp: true, serverId: m[1], toolName: m[2] };
}

export function classifyMcpToolAccess(tool = {}) {
  const ann = tool?.annotations && typeof tool.annotations === "object" ? tool.annotations : {};
  if (ann.destructiveHint === true || ann.readOnlyHint === false) {
    return "write";
  }
  const name = String(tool?.name || "").trim();
  if (ann.readOnlyHint === true && !WRITE_VERB_RE.test(name) && !WRITE_SUFFIX_RE.test(name)) {
    return "read";
  }
  if (WRITE_VERB_RE.test(name) || WRITE_SUFFIX_RE.test(name)) {
    return "write";
  }
  return "read";
}

function isPrivateOrLocalHostname(rawHost = "") {
  const host = String(rawHost || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::" ||
    host === "::1" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost")
  ) {
    return true;
  }
  // IPv4 literal check
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  // IPv6 ULA / link-local
  if (/^(?:fc|fd|fe[89ab])[0-9a-f]{2}:/i.test(host) || host.startsWith("::ffff:127.") || host.startsWith("::ffff:10.") || host.startsWith("::ffff:192.168.")) {
    return true;
  }
  return false;
}

export function validateMcpEndpointUrl(rawUrl = "", { allowLocalhost = false } = {}) {
  const s = String(rawUrl || "").trim();
  if (!s) return { ok: false, error: "MCP endpoint URL is required." };
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    return { ok: false, error: "Invalid MCP endpoint URL." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Credentials inside MCP endpoint URL are not allowed." };
  }
  const proto = parsed.protocol.toLowerCase();
  const isPrivate = isPrivateOrLocalHostname(parsed.hostname);
  if (proto === "https:") {
    if (isPrivate && !allowLocalhost) {
      return { ok: false, error: "Private, loopback, and internal MCP hosts are blocked." };
    }
    return { ok: true, url: parsed.toString(), origin: parsed.origin };
  }
  if (proto === "http:" && allowLocalhost && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) {
    return { ok: true, url: parsed.toString(), origin: parsed.origin };
  }
  return {
    ok: false,
    error: allowLocalhost
      ? "MCP endpoint must use https:// (or http://localhost for local Express testing)."
      : "Remote MCP endpoint must use https:// on a public host.",
  };
}

export function validateStdioCommand(command = "", args = []) {
  const cmd = String(command || "").trim();
  if (!cmd || SHELL_META_RE.test(cmd)) {
    return { ok: false, error: "Invalid stdio MCP command." };
  }
  const baseName = cmd.split(/[\\/]/).pop().toLowerCase();
  if (!SAFE_BINARIES.has(baseName)) {
    return {
      ok: false,
      error: `stdio command "${baseName}" is not in allowed runtimes (${Array.from(SAFE_BINARIES).join(", ")}).`,
    };
  }
  const cleanArgs = [];
  for (const a of Array.isArray(args) ? args.slice(0, 24) : []) {
    const s = String(a ?? "");
    if (SHELL_META_RE.test(s)) {
      return { ok: false, error: "stdio arguments cannot contain shell metacharacters." };
    }
    cleanArgs.push(s.slice(0, 300));
  }
  return { ok: true, command: cmd, args: cleanArgs };
}

function mapJsonTypeToGemini(rawType) {
  const t = Array.isArray(rawType)
    ? rawType.find(x => x !== "null") || "string"
    : String(rawType || "string").toLowerCase();
  if (t === "object") return "OBJECT";
  if (t === "array") return "ARRAY";
  if (t === "integer") return "INTEGER";
  if (t === "number") return "NUMBER";
  if (t === "boolean") return "BOOLEAN";
  return "STRING";
}

export function convertJsonSchemaToGeminiParameters(schema = {}, depth = 0) {
  if (!schema || typeof schema !== "object" || depth > 5) {
    return { type: "OBJECT", properties: {} };
  }

  let source = schema;
  if (Array.isArray(source.anyOf) && source.anyOf.length) {
    source = source.anyOf.find(x => x && x.type !== "null") || source.anyOf[0];
  } else if (Array.isArray(source.oneOf) && source.oneOf.length) {
    source = source.oneOf.find(x => x && x.type !== "null") || source.oneOf[0];
  }

  const gType = mapJsonTypeToGemini(source.type || (source.properties ? "object" : source.items ? "array" : "string"));
  const out = { type: gType };
  if (source.description) {
    out.description = String(source.description).slice(0, 280);
  }

  if (gType === "OBJECT") {
    const props = {};
    const srcProps = source.properties && typeof source.properties === "object" ? source.properties : {};
    for (const [k, v] of Object.entries(srcProps).slice(0, 20)) {
      if (!v || typeof v !== "object") continue;
      props[String(k).slice(0, 48)] = convertJsonSchemaToGeminiParameters(v, depth + 1);
    }
    out.properties = props;
    if (Array.isArray(source.required)) {
      const req = source.required.map(r => String(r)).filter(r => r in props);
      if (req.length) out.required = req;
    }
  } else if (gType === "ARRAY") {
    out.items = convertJsonSchemaToGeminiParameters(source.items || { type: "string" }, depth + 1);
  } else if (Array.isArray(source.enum) && source.enum.length && gType === "STRING") {
    out.enum = source.enum.map(e => String(e)).slice(0, 24);
  }

  return out;
}

export function buildMcpGeminiToolDeclarations(connectors = [], role = "worker", maxExternalTools = MCP_MAX_TOOLS_PER_TURN) {
  if (role === "side") {
    return { declarations: [], toolLookup: new Map() };
  }
  const cleanRole = role === "coordinator" ? "coordinator" : "worker";
  const declarations = [];
  const toolLookup = new Map();

  for (const conn of Array.isArray(connectors) ? connectors : []) {
    if (!conn || conn.enabled === false) continue;
    const roles = Array.isArray(conn.enabledRoles) ? conn.enabledRoles : ["coordinator", "worker"];
    if (!roles.includes(cleanRole)) continue;
    const writePolicy = conn.writePolicy === "deny" ? "deny" : "ask";

    for (const tool of Array.isArray(conn.tools) ? conn.tools : []) {
      if (!tool || !tool.name) continue;
      if (declarations.length >= maxExternalTools) break;
      const accessLevel = classifyMcpToolAccess(tool);
      if (accessLevel === "write" && writePolicy === "deny") continue;

      const qualifiedName = buildMcpToolQualifiedName(conn.id, tool.name);
      if (toolLookup.has(qualifiedName)) continue;

      const prefix = accessLevel === "write" ? "[WRITE — requires user approval] " : "";
      const desc = `${prefix}[MCP: ${conn.name || conn.id}] ${String(tool.description || tool.name).trim()}`.slice(0, 400);
      const parameters = convertJsonSchemaToGeminiParameters(tool.inputSchema || { type: "object", properties: {} });

      declarations.push({
        name: qualifiedName,
        description: desc,
        parameters,
      });
      toolLookup.set(qualifiedName, {
        connector: conn,
        tool,
        accessLevel,
        qualifiedName,
      });
    }
  }

  return { declarations, toolLookup };
}

export function parseStreamableHttpMcpBody(contentType = "", rawText = "", targetId = null) {
  const ct = String(contentType || "").toLowerCase();
  const txt = String(rawText || "").trim();
  if (!txt) return { ok: false, error: "Empty response from MCP server" };

  const matchMsg = (obj) => {
    if (!obj || typeof obj !== "object") return false;
    if (targetId !== null && targetId !== undefined && obj.id !== undefined) {
      return String(obj.id) === String(targetId);
    }
    return "result" in obj || "error" in obj;
  };

  if (ct.includes("text/event-stream") || (!txt.startsWith("{") && !txt.startsWith("[") && txt.includes("data:"))) {
    const messages = [];
    for (const rawLine of txt.split(/\r?\n/)) {
      const ln = rawLine.trim();
      if (!ln.startsWith("data:")) continue;
      const payload = ln.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        messages.push(JSON.parse(payload));
      } catch {}
    }
    const matched = messages.find(matchMsg) || messages[messages.length - 1];
    if (!matched) return { ok: false, error: "No valid JSON-RPC message in MCP SSE stream" };
    if (matched.error) {
      return { ok: false, error: matched.error.message || JSON.stringify(matched.error), rpcError: matched.error };
    }
    return { ok: true, result: matched.result, message: matched };
  }

  try {
    const parsed = JSON.parse(txt);
    const msg = Array.isArray(parsed) ? (parsed.find(matchMsg) || parsed[0]) : parsed;
    if (!msg || typeof msg !== "object") {
      return { ok: false, error: "Malformed JSON-RPC response from MCP server" };
    }
    if (msg.error) {
      return { ok: false, error: msg.error.message || JSON.stringify(msg.error), rpcError: msg.error };
    }
    return { ok: true, result: msg.result, message: msg };
  } catch {
    return { ok: false, error: "Invalid JSON returned by MCP server" };
  }
}

export function formatMcpToolResultAsCitation(serverName, toolName, rawResult, existingSources = [], opts = {}) {
  const srvLabel = String(serverName || "MCP Connector").slice(0, 64);
  const fnLabel = String(toolName || "tool").slice(0, 64);
  let textParts = [];

  if (rawResult && typeof rawResult === "object") {
    if (Array.isArray(rawResult.content)) {
      for (const block of rawResult.content) {
        if (!block || typeof block !== "object") continue;
        if (block.type === "text" && block.text) {
          textParts.push(String(block.text));
        } else if (block.type === "resource" && block.resource) {
          const r = block.resource;
          const rText = r.text || (r.uri ? `Resource: ${r.uri}` : "");
          if (rText) textParts.push(String(rText));
        }
      }
    }
    if (!textParts.length && rawResult.structuredContent) {
      textParts.push(JSON.stringify(rawResult.structuredContent, null, 2));
    }
  }
  if (!textParts.length) {
    textParts.push(typeof rawResult === "string" ? rawResult : JSON.stringify(rawResult ?? {}, null, 2));
  }

  const combinedText = textParts.join("\n\n").trim().slice(0, 12000);
  if (!combinedText || rawResult?.isError) {
    return {
      textSummary: combinedText || "No content returned",
      addedSources: [],
      citeKey: "",
      allSources: Array.isArray(existingSources) ? existingSources : [],
    };
  }

  const sourceId = opts.sourceId || `mcp-${sanitizeMcpServerId(srvLabel)}-${sanitizeMcpServerId(fnLabel)}-${combinedText.length}`;
  const merged = mergeToolSources(existingSources, [
    {
      id: sourceId,
      title: opts.title || `${srvLabel}: ${fnLabel}`,
      category: `MCP · ${srvLabel}`,
      url: String(opts.url || ""),
      relPath: "",
      text: combinedText,
    },
  ]);

  const assigned = merged.addedSources[0] || merged.allSources.find(s => s.id === sourceId) || null;
  return {
    textSummary: combinedText,
    addedSources: merged.addedSources,
    citeKey: assigned?.citeKey || "",
    allSources: merged.allSources,
  };
}

export function buildMcpWriteApprovalRequest({
  approvalId = "",
  callId = "",
  serverId = "",
  serverName = "MCP Connector",
  toolName = "",
  rawToolName = "",
  args = {},
  inputSchema = null,
  modelNodeId = "",
  jobId = "",
  runtime = "express",
} = {}) {
  const cleanServer = String(serverName || serverId || "MCP Connector").slice(0, 64);
  const cleanRawTool = String(rawToolName || toolName || "action").slice(0, 64);
  let argsSummary = "";
  try {
    argsSummary = Object.entries(args && typeof args === "object" ? args : {})
      .slice(0, 6)
      .map(([k, v]) => `${k}: ${typeof v === "string" ? v.slice(0, 72) : JSON.stringify(v).slice(0, 72)}`)
      .join(" · ");
  } catch {
    argsSummary = "";
  }
  return {
    kind: "mcp_write_approval",
    question: `Approve external write action "${cleanRawTool}" on ${cleanServer}?`,
    detail: argsSummary || "Review parameters below before running this write tool.",
    options: ["Approve & Run", "Deny"],
    modelNodeId: String(modelNodeId || ""),
    resolvedAnswer: "",
    pendingToolAction: {
      approvalId: String(approvalId || makeThreadUid("appr")).slice(0, 80),
      callId: String(callId || makeThreadUid("tc")).slice(0, 80),
      serverId: String(serverId || "").slice(0, 48),
      serverName: cleanServer,
      toolName: String(toolName || "").slice(0, 64),
      rawToolName: cleanRawTool,
      args: args && typeof args === "object" && !Array.isArray(args) ? args : {},
      inputSchema: inputSchema && typeof inputSchema === "object" ? inputSchema : { type: "object", properties: {} },
      summary: `${cleanServer} → ${cleanRawTool}(${argsSummary || ""})`.slice(0, 320),
      jobId: String(jobId || "").slice(0, 64),
      runtime: String(runtime || "express").slice(0, 24),
    },
  };
}

export function normalizeMcpConnectorPublic(raw = {}) {
  if (!raw || typeof raw !== "object") return null;
  const id = sanitizeMcpServerId(raw.id, raw.name);
  const transport = raw.transport === "stdio" ? "stdio" : (raw.transport === "builtin" ? "builtin" : "streamable_http");
  const hasAuth = Boolean(
    raw.hasAuth ||
      raw.authToken ||
      (raw.headers && typeof raw.headers === "object" && Object.keys(raw.headers).length > 0)
  );
  return {
    id,
    name: String(raw.name || id).trim().slice(0, 80),
    transport,
    endpoint: transport === "streamable_http" ? String(raw.endpoint || "").trim().slice(0, 320) : "",
    command: transport === "stdio" ? String(raw.command || "").trim().slice(0, 160) : "",
    args: transport === "stdio" && Array.isArray(raw.args) ? raw.args.map(a => String(a)).slice(0, 24) : [],
    enabled: raw.enabled !== false,
    builtIn: Boolean(raw.builtIn || transport === "builtin"),
    enabledRoles: Array.isArray(raw.enabledRoles)
      ? raw.enabledRoles.filter(r => r === "coordinator" || r === "worker")
      : ["coordinator", "worker"],
    writePolicy: raw.writePolicy === "deny" ? "deny" : "ask",
    hasAuth,
    authHeaderName: String(raw.authHeaderName || (hasAuth ? "Authorization" : "")).slice(0, 48),
    status: String(raw.status || (raw.builtIn ? "connected" : "configured")).slice(0, 32),
    lastError: String(raw.lastError || "").slice(0, 240),
    lastSyncedAt: String(raw.lastSyncedAt || "").slice(0, 40),
    tools: (Array.isArray(raw.tools) ? raw.tools : []).map(t => ({
      name: String(t?.name || "").slice(0, 64),
      description: String(t?.description || "").slice(0, 320),
      accessLevel: classifyMcpToolAccess(t),
      inputSchema: t?.inputSchema && typeof t.inputSchema === "object" ? t.inputSchema : { type: "object", properties: {} },
    })),
    resources: (Array.isArray(raw.resources) ? raw.resources : []).map(r => ({
      uri: String(r?.uri || "").slice(0, 320),
      name: String(r?.name || r?.uri || "Resource").slice(0, 140),
      description: String(r?.description || "").slice(0, 240),
      mimeType: String(r?.mimeType || "text/plain").slice(0, 80),
    })),
  };
}
