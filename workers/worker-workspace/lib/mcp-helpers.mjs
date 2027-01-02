export const MCP_WRITE_VERB_RE = /^(?:create|append|update|upsert|write|add|insert|delete|remove|schedule|post|send|sync|log|mark|complete|archive|set|put|patch|save|modify|edit|assign|clear|revoke)(?:_|$)/i;
export const MCP_WRITE_SUFFIX_RE = /_(?:create|append|update|upsert|write|add|insert|delete|remove|schedule|post|send|sync|log|save|modify|edit|set|put|patch)$/i;

function makeFallbackMcpUid(prefix = "mcp") {
  const rand = globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 10)
    : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export function sanitizeMcpId(rawId = "", fallback = "") {
  const s = String(rawId || fallback || "mcp").trim().toLowerCase();
  const clean = s.replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28);
  return clean || makeFallbackMcpUid("mcp").slice(0, 24);
}

export function classifyWorkerMcpTool(tool = {}) {
  const ann = tool?.annotations && typeof tool.annotations === "object" ? tool.annotations : {};
  if (ann.destructiveHint === true || ann.readOnlyHint === false) return "write";
  const name = String(tool?.name || "").trim();
  if (ann.readOnlyHint === true && !MCP_WRITE_VERB_RE.test(name) && !MCP_WRITE_SUFFIX_RE.test(name)) return "read";
  if (MCP_WRITE_VERB_RE.test(name) || MCP_WRITE_SUFFIX_RE.test(name)) return "write";
  return "read";
}

export function isPrivateWorkerHost(rawHost = "") {
  const host = String(rawHost || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (host === "localhost" || host === "0.0.0.0" || host === "::" || host === "::1" || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost")) {
    return true;
  }
  const m4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m4) {
    const [a, b] = [Number(m4[1]), Number(m4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  if (/^(?:fc|fd|fe[89ab])[0-9a-f]{2}:/i.test(host) || host.startsWith("::ffff:127.") || host.startsWith("::ffff:10.") || host.startsWith("::ffff:192.168.")) {
    return true;
  }
  return false;
}

export function validateWorkerMcpUrl(rawUrl = "", { allowLocalhost = false } = {}) {
  const s = String(rawUrl || "").trim();
  if (!s) return { ok: false, error: "MCP endpoint URL is required." };
  let parsed;
  try { parsed = new URL(s); } catch { return { ok: false, error: "Invalid MCP endpoint URL." }; }
  if (parsed.username || parsed.password) return { ok: false, error: "Credentials in MCP URL are not allowed." };
  const proto = parsed.protocol.toLowerCase();
  const isPriv = isPrivateWorkerHost(parsed.hostname);
  if (proto === "https:") {
    if (isPriv && !allowLocalhost) return { ok: false, error: "Private or internal MCP hosts are blocked." };
    return { ok: true, url: parsed.toString() };
  }
  if (proto === "http:" && allowLocalhost && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) {
    return { ok: true, url: parsed.toString() };
  }
  return { ok: false, error: "Worker remote MCP endpoint must use https:// on a public host." };
}

export function convertWorkerJsonSchemaToGemini(schema = {}, depth = 0) {
  if (!schema || typeof schema !== "object" || depth > 5) return { type: "OBJECT", properties: {} };
  let src = schema;
  if (Array.isArray(src.anyOf) && src.anyOf.length) src = src.anyOf.find((x) => x && x.type !== "null") || src.anyOf[0];
  else if (Array.isArray(src.oneOf) && src.oneOf.length) src = src.oneOf.find((x) => x && x.type !== "null") || src.oneOf[0];
  const rawT = Array.isArray(src.type) ? (src.type.find((x) => x !== "null") || "string") : String(src.type || (src.properties ? "object" : src.items ? "array" : "string")).toLowerCase();
  const typeMap = { object: "OBJECT", array: "ARRAY", integer: "INTEGER", number: "NUMBER", boolean: "BOOLEAN" };
  const gType = typeMap[rawT] || "STRING";
  const out = { type: gType };
  if (src.description) out.description = String(src.description).slice(0, 280);
  if (gType === "OBJECT") {
    const props = {};
    const srcProps = src.properties && typeof src.properties === "object" ? src.properties : {};
    for (const [k, v] of Object.entries(srcProps).slice(0, 20)) {
      if (v && typeof v === "object") props[String(k).slice(0, 48)] = convertWorkerJsonSchemaToGemini(v, depth + 1);
    }
    out.properties = props;
    if (Array.isArray(src.required)) {
      const req = src.required.map((r) => String(r)).filter((r) => r in props);
      if (req.length) out.required = req;
    }
  } else if (gType === "ARRAY") {
    out.items = convertWorkerJsonSchemaToGemini(src.items || { type: "string" }, depth + 1);
  } else if (Array.isArray(src.enum) && src.enum.length && gType === "STRING") {
    out.enum = src.enum.map((e) => String(e)).slice(0, 24);
  }
  return out;
}

export function parseWorkerMcpBody(contentType = "", rawText = "", targetId = null) {
  const ct = String(contentType || "").toLowerCase();
  const txt = String(rawText || "").trim();
  if (!txt) return { ok: false, error: "Empty response from MCP server" };
  const matchMsg = (obj) => {
    if (!obj || typeof obj !== "object") return false;
    if (targetId !== null && targetId !== undefined && obj.id !== undefined) return String(obj.id) === String(targetId);
    return "result" in obj || "error" in obj;
  };
  if (ct.includes("text/event-stream") || (!txt.startsWith("{") && !txt.startsWith("[") && txt.includes("data:"))) {
    const msgs = [];
    for (const ln of txt.split(/\r?\n/)) {
      const t = ln.trim();
      if (!t.startsWith("data:")) continue;
      const p = t.slice(5).trim();
      if (!p || p === "[DONE]") continue;
      try { msgs.push(JSON.parse(p)); } catch {}
    }
    const matched = msgs.find(matchMsg) || msgs[msgs.length - 1];
    if (!matched) return { ok: false, error: "No valid JSON-RPC message in MCP stream" };
    if (matched.error) return { ok: false, error: matched.error.message || JSON.stringify(matched.error) };
    return { ok: true, result: matched.result };
  }
  try {
    const parsed = JSON.parse(txt);
    const msg = Array.isArray(parsed) ? (parsed.find(matchMsg) || parsed[0]) : parsed;
    if (!msg || typeof msg !== "object") return { ok: false, error: "Malformed JSON-RPC response" };
    if (msg.error) return { ok: false, error: msg.error.message || JSON.stringify(msg.error) };
    return { ok: true, result: msg.result };
  } catch {
    return { ok: false, error: "Invalid JSON from MCP server" };
  }
}

export const EDGE_BUILTIN_TOOLS = [
  {
    name: "search_workspace_threads",
    description: "Search organized Study Chats (active & archived via FTS5 + BM25F + vector similarity) and Shared Project Memory on Cloudflare Worker 1.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keyword, formula, question, or topic to search across all study chats & memory" },
        subject: { type: "string", description: "Optional subject filter (Quant, Reasoning, English, GA, General)" },
        folder: { type: "string", description: "Optional folder/topic filter" },
        includeArchived: { type: "boolean", description: "Whether to include archived study chats (default true)" },
      },
    },
  },
  {
    name: "read_vault_tracks",
    description: "Read synced [TRACK] mistake logs from Cloudflare Worker 2 Vault.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: { limit: { type: "integer", description: "Max entries to return (default 12)" } },
    },
  },
  {
    name: "save_vault_study_note",
    description: "Save a structured study note into synced Custom Notes and Worker 2 Vault.",
    annotations: { readOnlyHint: false },
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Concise note title" },
        subject: { type: "string", description: "Subject (Quant, Reasoning, English, GA)" },
        content: { type: "string", description: "Markdown study note body" },
      },
      required: ["title", "content"],
    },
  },
  {
    name: "schedule_duet_checkin",
    description: "Schedule a proactive Duet study reminder check-in notification (after delayMinutes).",
    annotations: { readOnlyHint: false },
    inputSchema: {
      type: "object",
      properties: {
        message: { type: "string", description: "Reminder message shown in Tasks & Push" },
        threadId: { type: "string", description: "Optional thread ID to focus" },
        delayMinutes: { type: "integer", description: "Minutes from now to fire (default 60)" },
      },
      required: ["message"],
    },
  },
  {
    name: "upsert_study_routine",
    description: "Create or update an autonomous recurring study routine on Worker 1.",
    annotations: { readOnlyHint: false },
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Routine name" },
        scheduleKind: { type: "string", enum: ["daily", "interval", "webhook"], description: "Trigger kind" },
        scheduleValue: { type: "string", description: "HH:MM for daily or minutes for interval" },
        goalPrompt: { type: "string", description: "Prompt executed when routine fires" },
        topicScope: { type: "string", description: "Optional SBI PO subject/topic" },
      },
      required: ["title", "goalPrompt"],
    },
  },
  {
    name: "schedule_duet_followup",
    description: "Schedule a proactive agent follow-up run after delayMinutes. Dispatches background agent check-in and queues a finished deliverable into Outbox.",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Agent prompt or instruction to execute during the follow-up" },
        reason: { type: "string", description: "Reason for follow-up (e.g., 'Review Quant Sectional errors', 'Post-drill mock review')" },
        delayMinutes: { type: "integer", description: "Minutes from now to trigger follow-up run (default 60, max 10080)" },
        threadId: { type: "string", description: "Optional thread ID to run in (default 'thread-coordinator')" },
        targetRole: { type: "string", description: "Agent role ('coordinator' or 'worker', default 'coordinator')" },
      },
      required: ["prompt"],
    },
  },
  {
    name: "web_search_realtime",
    description: "Search the live web using Tavily and/or Exa (configured via Cloudflare Secrets TAVILY_API_KEY / EXA_API_KEY) and return grounded snippets with [W#] citations.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query (2-4000 chars)" },
        mode: { type: "string", enum: ["fast", "balanced", "deep"], description: "Retrieval budget: fast, balanced, or deep (queries both Tavily & Exa when available)" },
        recencyDays: { type: "integer", description: "Optional freshness window in days (1-3650)" },
        domains: { type: "array", items: { type: "string" }, description: "Optional domain allowlist" },
        excludeDomains: { type: "array", items: { type: "string" }, description: "Optional domain blocklist" },
        limit: { type: "integer", description: "Max results (1-20, default 8)" },
        preferredProvider: { type: "string", enum: ["tavily", "exa"], description: "Optional preferred provider" },
      },
      required: ["query"],
    },
  },
];

export const EDGE_BUILTIN_RESOURCES = [
  {
    uri: "edge://study-memory",
    name: "Synced Project Memory",
    description: "Cross-thread study memory and pinned document IDs synced in Worker 1.",
    mimeType: "text/markdown",
  },
  {
    uri: "edge://track-radar",
    name: "Vault [TRACK] Radar",
    description: "Synced mistake tracker entries persisted in Worker 2 B2 Vault.",
    mimeType: "text/markdown",
  },
];
