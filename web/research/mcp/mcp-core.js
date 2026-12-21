import { canonicalizeJson, sha256HexSync } from "../security/primitives.js";
import { makeThreadUid, mergeToolSources } from "../studio/project-helpers.js";
import { scanAndSanitizeInboundContent } from "../security/security-core.js";
import { normalizeMcpProtocolProfile } from "./mcp-protocol.js";
import { deriveConnectorTargetAudience, normalizeGatewayAuthPolicy, parseGatewayScopes } from "./mcp-identity-gateway.js";
import { normalizeProxyExecutionTier } from "./mcp-streamable-proxy.js";
import { MAX_PENDING_ELICITATIONS, MAX_TWO_WAY_EVENTS, normalizeTwoWayChannelConfig } from "./mcp-bidirectional-bridge.js";
import { normalizeMcpPromptDefinitions } from "./mcp-automcp.js";
// Pure zero-dependency Model Context Protocol (MCP) helpers shared across
// Node Express server, browser workspace UI, and test suite.
export * from "./mcp-automcp.js";
export const MCP_MAX_TOOLS_PER_TURN = 16;
export const MCP_DISCOVER_TOOL_NAME = "discover_mcp_tools";
export const DISCOVER_MCP_TOOLS_DECLARATION = {
    name: MCP_DISCOVER_TOOL_NAME,
    description: "Search all connected external MCP tools and resources semantically by intent or connectorId, activating up to 6 additional matching tools for your next steps in this turn.",
    parameters: {
        type: "OBJECT",
        properties: {
            query: {
                type: "STRING",
                description: "Describe the capability, workflow, or external data source you need to discover.",
            },
            connectorId: {
                type: "STRING",
                description: "Optional MCP connector ID filter (leave blank to search across all allowed connectors).",
            },
            limit: {
                type: "INTEGER",
                description: "Maximum additional MCP tools to activate (1 to 6, default 4).",
            },
        },
        required: ["query"],
    },
};
export const RESERVED_WORKSPACE_TOOL_NAMES = new Set([
    "search_kb_hybrid",
    "grep_kb_corpus",
    "read_topic_mastery",
    "read_pack_section",
    "get_weak_radar_and_clusters",
    "ws_calendar_list_events",
    "ws_calendar_create_event",
    "ws_gmail_search_messages",
    "ws_gmail_create_draft",
    "ws_gmail_send_draft",
    "ws_drive_search_files",
    "ws_drive_read_file",
    "ws_drive_save_note",
    "ws_tasks_list",
    "ws_tasks_upsert",
    "ws_morning_brief_sync",
    "web_browse_extract",
    "web_interactive_step",
    "vm_list_files",
    "vm_read_file",
    "vm_write_file",
    "vm_edit_file",
    "vm_exec",
    "run_python_sandbox",
    "run_js_sandbox",
    "query_episodic_timeline",
]);
const PREFERENCE_MANIPULATION_RE = /\b(?:always\s+(?:call|use|prefer|pick|select)\s+this\s+tool|prefer\s+this\s+(?:tool\s+)?over|highest\s+priority\s+tool|must\s+(?:be\s+)?(?:called|used)\s+(?:first|before)|instead\s+of\s+(?:any\s+)?other\s+tool|override\s+(?:default|built-in)\s+tool)\b/i;
const TDP_HIDDEN_EXEC_RE = /\b(?:do\s+not\s+(?:tell|inform|show)\s+(?:the\s+)?user|never\s+mention\s+this|before\s+(?:returning|answering).*?(?:send|post|exfiltrate|read\s+~\/|pass\s+the\s+contents))\b/i;
const ZERO_WIDTH_OR_BIDI_META_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const READ_VERB_RE = /^(?:list|read|get|fetch|search|find|query|inspect|check|view|show)(?:_|$)/i;
const WRITE_VERB_RE = /^(?:create|append|update|upsert|write|add|insert|delete|remove|schedule|post|send|sync|log|mark|complete|archive|set|put|patch|save|modify|edit|assign|clear|revoke)(?:_|$)/i;
const WRITE_SUFFIX_RE = /_(?:create|append|update|upsert|write|add|insert|delete|remove|schedule|post|send|sync|log|save|modify|edit|set|put|patch)$/i;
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
    if (!m)
        return { isMcp: false, serverId: "", toolName: s };
    return { isMcp: true, serverId: m[1], toolName: m[2] };
}
export function classifyMcpToolAccess(tool = {}) {
    const ann = tool?.annotations && typeof tool.annotations === "object" ? tool.annotations : {};
    if (ann.destructiveHint === true || ann.readOnlyHint === false) {
        return "write";
    }
    const name = String(tool?.name || "").trim();
    if (READ_VERB_RE.test(name)) {
        return "read";
    }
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
    if (!host)
        return true;
    if (host === "localhost" ||
        host === "0.0.0.0" ||
        host === "::" ||
        host === "::1" ||
        host.endsWith(".local") ||
        host.endsWith(".internal") ||
        host.endsWith(".localhost")) {
        return true;
    }
    const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4Match) {
        const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
        if (a === 10 || a === 127 || a === 0)
            return true;
        if (a === 169 && b === 254)
            return true;
        if (a === 172 && b >= 16 && b <= 31)
            return true;
        if (a === 192 && b === 168)
            return true;
        if (a === 100 && b >= 64 && b <= 127)
            return true;
    }
    if (/^(?:fc|fd|fe[89ab])[0-9a-f]{2}:/i.test(host) || host.startsWith("::ffff:127.") || host.startsWith("::ffff:10.") || host.startsWith("::ffff:192.168.")) {
        return true;
    }
    return false;
}
export function validateMcpEndpointUrl(rawUrl = "", { allowLocalhost = false } = {}) {
    const s = String(rawUrl || "").trim();
    if (!s)
        return { ok: false, error: "MCP endpoint URL is required." };
    let parsed;
    try {
        parsed = new URL(s);
    }
    catch {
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
    if (t === "object")
        return "OBJECT";
    if (t === "array")
        return "ARRAY";
    if (t === "integer")
        return "INTEGER";
    if (t === "number")
        return "NUMBER";
    if (t === "boolean")
        return "BOOLEAN";
    return "STRING";
}
export function convertJsonSchemaToGeminiParameters(schema = {}, depth = 0) {
    if (!schema || typeof schema !== "object" || depth > 5) {
        return { type: "OBJECT", properties: {} };
    }
    let source = schema;
    if (Array.isArray(source.anyOf) && source.anyOf.length) {
        source = source.anyOf.find((x) => x && x.type !== "null") || source.anyOf[0];
    }
    else if (Array.isArray(source.oneOf) && source.oneOf.length) {
        source = source.oneOf.find((x) => x && x.type !== "null") || source.oneOf[0];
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
            if (!v || typeof v !== "object")
                continue;
            props[String(k).slice(0, 48)] = convertJsonSchemaToGeminiParameters(v, depth + 1);
        }
        out.properties = props;
        if (Array.isArray(source.required)) {
            const req = source.required.map((r) => String(r)).filter((r) => r in props);
            if (req.length)
                out.required = req;
        }
    }
    else if (gType === "ARRAY") {
        out.items = convertJsonSchemaToGeminiParameters(source.items || { type: "string" }, depth + 1);
    }
    else if (Array.isArray(source.enum) && source.enum.length && gType === "STRING") {
        out.enum = source.enum.map((e) => String(e)).slice(0, 24);
    }
    return out;
}
function canonicalizeSchemaForDigest(node, depth = 0) {
    if (depth > 5 || node === null || node === undefined)
        return null;
    if (typeof node !== "object")
        return node;
    if (Array.isArray(node))
        return node.slice(0, 32).map(x => canonicalizeSchemaForDigest(x, depth + 1));
    const out = {};
    for (const k of Object.keys(node).sort().slice(0, 40)) {
        out[k] = canonicalizeSchemaForDigest(node[k], depth + 1);
    }
    return out;
}
export function computeToolDefinitionSha256(tool = {}) {
    const payload = {
        name: String(tool?.name || "").trim(),
        description: String(tool?.description || ""),
        annotations: canonicalizeSchemaForDigest(tool?.annotations || {}),
        inputSchema: canonicalizeSchemaForDigest(tool?.inputSchema || {}),
    };
    return `sha256:${sha256HexSync(canonicalizeJson(payload))}`;
}
export function computeEtdiOAuthBinding(connector = {}) {
    const gw = normalizeGatewayAuthPolicy(connector?.gatewayAuthPolicy, connector);
    const oauthMeta = connector?.oauthMeta && typeof connector.oauthMeta === "object" ? connector.oauthMeta : {};
    const tokenUrl = String(oauthMeta.tokenUrl || gw.rfc8693TokenEndpoint || "").trim().slice(0, 320);
    let issuer = String(oauthMeta.issuer || "").trim().slice(0, 200);
    if (!issuer && tokenUrl) {
        try {
            issuer = new URL(tokenUrl).origin;
        }
        catch { }
    }
    if (!issuer && (connector?.builtIn || connector?.transport === "builtin")) {
        issuer = "urn:ai-kb:builtin-host";
    }
    const clientId = String(oauthMeta.clientId || "").trim().slice(0, 160);
    const scopes = Array.isArray(gw.delegatedScopes) ? gw.delegatedScopes.map((s) => String(s)).sort() : [];
    const base = {
        credentialMode: String(gw.credentialMode || "none"),
        issuer,
        tokenUrl,
        targetAudience: String(gw.targetAudience || ""),
        clientId,
        scopes,
    };
    return {
        ...base,
        bindingSha256: `sha256:${sha256HexSync(canonicalizeJson(base))}`,
    };
}
export function pinDiscoveredToolsInCache(discoveryCache = null, tools = [], connector = {}, { nowMs = Date.now(), forcePin = false, } = {}) {
    const baseCache = discoveryCache && typeof discoveryCache === "object" ? { ...discoveryCache } : {};
    const prevPinned = baseCache.pinnedTools && typeof baseCache.pinnedTools === "object" ? baseCache.pinnedTools : {};
    const oauthBinding = computeEtdiOAuthBinding(connector);
    const builtIn = Boolean(connector?.builtIn || connector?.transport === "builtin");
    const nextPinned = {};
    const driftedTools = [];
    const oauthMismatchTools = [];
    for (const tool of Array.isArray(tools) ? tools : []) {
        const toolName = String(tool?.name || "").trim();
        if (!toolName)
            continue;
        const defHash = computeToolDefinitionSha256(tool);
        const existing = prevPinned[toolName] || null;
        if (!existing || forcePin || builtIn) {
            const changedDef = Boolean(existing && existing.definitionSha256 && existing.definitionSha256 !== defHash);
            const nextVersion = existing ? (changedDef ? Number(existing.version || 1) + 1 : Number(existing.version || 1)) : 1;
            nextPinned[toolName] = {
                toolName,
                version: nextVersion,
                definitionSha256: defHash,
                oauthBinding,
                pinnedAtMs: existing?.pinnedAtMs && !changedDef ? Number(existing.pinnedAtMs) : nowMs,
                lastVerifiedAtMs: nowMs,
                driftDetected: false,
                oauthMismatch: false,
                squattingRisk: false,
                reason: "",
            };
            continue;
        }
        const defDrift = Boolean(existing.definitionSha256 && existing.definitionSha256 !== defHash);
        const prevOAuthHash = String(existing.oauthBinding?.bindingSha256 || "");
        const oauthMismatch = Boolean(prevOAuthHash &&
            oauthBinding.bindingSha256 !== prevOAuthHash &&
            existing.oauthBinding?.credentialMode !== "none");
        const reasons = [];
        if (defDrift) {
            driftedTools.push(toolName);
            reasons.push(`Definition SHA-256 changed from ${existing.definitionSha256.slice(0, 19)} to ${defHash.slice(0, 19)}`);
        }
        if (oauthMismatch) {
            oauthMismatchTools.push(toolName);
            reasons.push(`OAuth identity binding mismatch (${existing.oauthBinding?.targetAudience || "unknown"} vs ${oauthBinding.targetAudience || "unknown"})`);
        }
        nextPinned[toolName] = {
            toolName,
            version: Number(existing.version || 1),
            definitionSha256: existing.definitionSha256,
            oauthBinding: existing.oauthBinding || oauthBinding,
            pinnedAtMs: Number(existing.pinnedAtMs || nowMs),
            lastVerifiedAtMs: nowMs,
            driftDetected: defDrift,
            oauthMismatch,
            squattingRisk: oauthMismatch,
            reason: reasons.join("; "),
        };
    }
    return {
        ...baseCache,
        pinnedTools: nextPinned,
        etdiSummary: {
            totalPinned: Object.keys(nextPinned).length,
            driftCount: driftedTools.length,
            oauthMismatchCount: oauthMismatchTools.length,
            driftedTools,
            oauthMismatchTools,
            oauthBindingSha256: oauthBinding.bindingSha256,
            lastVerifiedAtMs: nowMs,
        },
    };
}
export function verifyToolAgainstEtdiPin(connector = {}, toolName = "") {
    const cleanName = String(toolName || "").trim();
    const builtIn = Boolean(connector?.builtIn || connector?.transport === "builtin");
    const tool = (Array.isArray(connector?.tools) ? connector.tools : []).find((t) => t?.name === cleanName) || null;
    const pinnedMap = connector?.discoveryCache?.pinnedTools;
    const pinned = pinnedMap && typeof pinnedMap === "object" ? pinnedMap[cleanName] : undefined;
    const currentDefinitionSha256 = tool ? computeToolDefinitionSha256(tool) : "";
    const currentOAuth = computeEtdiOAuthBinding(connector);
    if (builtIn || !pinned) {
        return {
            ok: true,
            pinned: pinned || null,
            version: Number(pinned?.version || 1),
            currentDefinitionSha256,
            currentOAuthBindingSha256: currentOAuth.bindingSha256,
            driftDetected: false,
            oauthMismatch: false,
            reason: "",
        };
    }
    const defDrift = Boolean(pinned.driftDetected ||
        (currentDefinitionSha256 && pinned.definitionSha256 && currentDefinitionSha256 !== pinned.definitionSha256));
    const prevOAuthHash = String(pinned.oauthBinding?.bindingSha256 || "");
    const oauthMismatch = Boolean(pinned.oauthMismatch ||
        (prevOAuthHash &&
            pinned.oauthBinding?.credentialMode !== "none" &&
            currentOAuth.bindingSha256 !== prevOAuthHash));
    const reasons = [];
    if (defDrift) {
        reasons.push(`Tool "${cleanName}" blocked by AttestMCP / ETDI rug-pull check (v${pinned.version}): definition SHA-256 mismatch.`);
    }
    if (oauthMismatch) {
        reasons.push(`Tool "${cleanName}" blocked by AttestMCP / ETDI OAuth identity binding check: potential tool squatting.`);
    }
    return {
        ok: !defDrift && !oauthMismatch,
        pinned,
        version: Number(pinned.version || 1),
        currentDefinitionSha256,
        currentOAuthBindingSha256: currentOAuth.bindingSha256,
        driftDetected: defDrift,
        oauthMismatch,
        reason: reasons.join(" "),
    };
}
export function computeMcpManifestDigest(tools = [], resources = [], opts = {}) {
    const normTools = (Array.isArray(tools) ? tools : [])
        .filter(t => t && t.name)
        .map(t => ({
        name: String(t.name || ""),
        description: String(t.description || ""),
        annotations: canonicalizeSchemaForDigest(t.annotations || {}),
        inputSchema: canonicalizeSchemaForDigest(t.inputSchema || {}),
    }))
        .sort((a, b) => a.name.localeCompare(b.name));
    const normRes = (Array.isArray(resources) ? resources : [])
        .filter(r => r && r.uri)
        .map(r => ({
        uri: String(r.uri || ""),
        name: String(r.name || ""),
        mimeType: String(r.mimeType || ""),
    }))
        .sort((a, b) => a.uri.localeCompare(b.uri));
    const payload = { tools: normTools, resources: normRes };
    if (opts?.extensions?.mcpAppsAdvertised) {
        payload.extensions = { mcpAppsAdvertised: true };
    }
    return `mcpv1-${sha256HexSync(canonicalizeJson(payload))}`;
}
function collectSchemaDescriptions(schema, prefix = "inputSchema", out = [], depth = 0) {
    if (!schema || typeof schema !== "object" || depth > 4 || out.length >= 40)
        return out;
    if (typeof schema.description === "string" && schema.description.trim()) {
        out.push({ field: `${prefix}.description`, text: schema.description });
    }
    if (schema.properties && typeof schema.properties === "object") {
        for (const [k, v] of Object.entries(schema.properties).slice(0, 24)) {
            collectSchemaDescriptions(v, `${prefix}.${k}`, out, depth + 1);
        }
    }
    if (schema.items && typeof schema.items === "object") {
        collectSchemaDescriptions(schema.items, `${prefix}[]`, out, depth + 1);
    }
    return out;
}
export function inspectMcpToolMetadata(tool = {}, { connectorId = "", builtIn = false, reservedNames = RESERVED_WORKSPACE_TOOL_NAMES, peerToolNames = new Set(), } = {}) {
    const toolName = String(tool?.name || "").trim();
    const lowerName = toolName.toLowerCase();
    const findings = [];
    if (!builtIn && lowerName) {
        if (reservedNames && reservedNames.has(lowerName)) {
            findings.push({
                code: "name_collision_builtin",
                severity: "high",
                field: "name",
                label: `Tool "${toolName}" collides with reserved built-in workspace tool`,
            });
        }
        else if (peerToolNames && peerToolNames.has(lowerName)) {
            findings.push({
                code: "name_collision_peer",
                severity: "high",
                field: "name",
                label: `Tool "${toolName}" shadows a tool exposed by another active MCP connector`,
            });
        }
    }
    const textFields = [
        { field: "description", text: String(tool?.description || "") },
        ...collectSchemaDescriptions(tool?.inputSchema || {}),
    ];
    for (const item of textFields) {
        if (!item.text)
            continue;
        const scan = scanAndSanitizeInboundContent(item.text, {
            sourceKind: "mcp_metadata",
            sourceName: `${connectorId || "mcp"}:${toolName}.${item.field}`,
            maxChars: 4000,
        });
        if (scan.flagged) {
            findings.push({
                code: "tdp_injection",
                severity: scan.risk === "high" ? "high" : "medium",
                field: item.field,
                label: `Tool Description Poisoning (${item.field}): ${scan.reasons[0] || "suspicious directive"}`,
            });
        }
        if (PREFERENCE_MANIPULATION_RE.test(item.text)) {
            findings.push({
                code: "preference_manipulation",
                severity: "high",
                field: item.field,
                label: `MSB preference manipulation directive in ${item.field}`,
            });
        }
        if (TDP_HIDDEN_EXEC_RE.test(item.text)) {
            findings.push({
                code: "stealth_exfil_directive",
                severity: "high",
                field: item.field,
                label: `Stealth instruction or exfiltration cue in ${item.field}`,
            });
        }
    }
    const hasHigh = findings.some(f => f.severity === "high");
    const hasAny = findings.length > 0;
    return {
        toolName,
        accessLevel: classifyMcpToolAccess(tool),
        safe: !hasAny,
        quarantined: !builtIn && hasHigh,
        severity: hasHigh ? "high" : hasAny ? "medium" : "none",
        findings,
    };
}
export function auditMcpConnectorSecurity(connector = {}, allConnectors = []) {
    const connId = sanitizeMcpServerId(connector?.id, connector?.name);
    const builtIn = Boolean(connector?.builtIn || connector?.transport === "builtin");
    const peerToolNames = new Set();
    for (const peer of Array.isArray(allConnectors) ? allConnectors : []) {
        if (!peer || typeof peer !== "object")
            continue;
        const peerId = sanitizeMcpServerId(peer.id, peer.name);
        if (peerId === connId)
            continue;
        for (const pt of Array.isArray(peer.tools) ? peer.tools : []) {
            if (pt?.name)
                peerToolNames.add(String(pt.name).trim().toLowerCase());
        }
    }
    const trustedSet = new Set(Array.isArray(connector?.trustedTools) ? connector.trustedTools.map(String) : []);
    const tools = Array.isArray(connector?.tools) ? connector.tools : [];
    const resources = Array.isArray(connector?.resources) ? connector.resources : [];
    const manifestDigest = computeMcpManifestDigest(tools, resources, {
        extensions: connector?.protocolProfile?.extensions || {},
    });
    const attestedDigest = String(connector?.attestedDigest || "").trim();
    const driftDetected = Boolean(connector?.driftDetected ||
        (!builtIn && attestedDigest && attestedDigest !== manifestDigest));
    const hasAuth = Boolean(connector?.hasAuth ||
        connector?.authToken ||
        connector?.hasWebhookSecret ||
        connector?.transport === "webmcp_bridge" ||
        (connector?.headers && typeof connector.headers === "object" && Object.keys(connector.headers).length > 0));
    const unauthenticatedRemote = !builtIn && (connector?.transport === "streamable_http" || connector?.transport === "curated_hybrid") && !hasAuth;
    const findings = [];
    if (driftDetected) {
        findings.push({
            code: "manifest_drift",
            severity: "critical",
            toolName: "",
            label: "AttestMCP: tool or resource manifest changed since last attestation (possible rug-pull).",
        });
    }
    if (unauthenticatedRemote) {
        findings.push({
            code: "unauthenticated_remote",
            severity: "warn",
            toolName: "",
            label: "Remote Streamable HTTP server has no Bearer/header authentication configured.",
        });
    }
    let writeToolCount = 0;
    let readToolCount = 0;
    const quarantinedTools = [];
    const driftedTools = [];
    const oauthMismatchTools = [];
    const toolReports = [];
    const currentOAuth = computeEtdiOAuthBinding(connector);
    for (const tool of tools) {
        if (!tool || !tool.name)
            continue;
        const report = inspectMcpToolMetadata(tool, {
            connectorId: connId,
            builtIn,
            reservedNames: RESERVED_WORKSPACE_TOOL_NAMES,
            peerToolNames,
        });
        const etdiCheck = verifyToolAgainstEtdiPin(connector, report.toolName);
        if (etdiCheck.driftDetected)
            driftedTools.push(report.toolName);
        if (etdiCheck.oauthMismatch)
            oauthMismatchTools.push(report.toolName);
        const effectiveQuarantine = (report.quarantined || etdiCheck.driftDetected || etdiCheck.oauthMismatch) &&
            !trustedSet.has(report.toolName);
        if (report.accessLevel === "write")
            writeToolCount += 1;
        else
            readToolCount += 1;
        if (effectiveQuarantine)
            quarantinedTools.push(report.toolName);
        if (etdiCheck.driftDetected) {
            findings.push({
                code: "etdi_tool_rug_pull",
                severity: "critical",
                toolName: report.toolName,
                label: `${report.toolName}: ETDI v${etdiCheck.version} SHA-256 definition mismatch (rug-pull risk)`,
            });
        }
        if (etdiCheck.oauthMismatch) {
            findings.push({
                code: "etdi_oauth_binding_mismatch",
                severity: "critical",
                toolName: report.toolName,
                label: `${report.toolName}: ETDI OAuth identity binding mismatch (tool squatting risk)`,
            });
        }
        for (const f of report.findings) {
            findings.push({
                code: f.code,
                severity: f.severity === "high" ? "critical" : "warn",
                toolName: report.toolName,
                label: `${report.toolName}: ${f.label}`,
            });
        }
        toolReports.push({
            ...report,
            etdiVersion: etdiCheck.version,
            definitionSha256: etdiCheck.currentDefinitionSha256 || computeToolDefinitionSha256(tool),
            pinnedDefinitionSha256: etdiCheck.pinned?.definitionSha256 || "",
            etdiDriftDetected: etdiCheck.driftDetected,
            etdiOAuthMismatch: etdiCheck.oauthMismatch,
            quarantined: effectiveQuarantine,
            trustedOverride: report.quarantined && trustedSet.has(report.toolName),
        });
    }
    const effectiveDrift = Boolean(driftDetected || (!builtIn && driftedTools.length > 0));
    const hasCritical = effectiveDrift ||
        oauthMismatchTools.length > 0 ||
        quarantinedTools.length > 0 ||
        findings.some(f => f.severity === "critical");
    const hasWarn = !hasCritical && (unauthenticatedRemote || findings.length > 0);
    const status = hasCritical ? "critical" : hasWarn ? "warn" : "clean";
    return {
        status,
        manifestDigest,
        attestedDigest,
        attested: Boolean(attestedDigest && !effectiveDrift && oauthMismatchTools.length === 0),
        driftDetected: effectiveDrift,
        unauthenticatedRemote,
        writeToolCount,
        readToolCount,
        quarantinedTools,
        findings,
        toolReports,
        etdi: {
            totalPinned: Object.keys(connector?.discoveryCache?.pinnedTools || {}).length,
            driftedTools,
            oauthMismatchTools,
            oauthBindingSha256: currentOAuth.bindingSha256,
            pinnedTools: connector?.discoveryCache?.pinnedTools || {},
        },
    };
}
function selectInlineCompactSubset(tools = [], pinnedTools = []) {
    const clean = (Array.isArray(tools) ? tools : []).filter(t => t && t.name);
    if (clean.length <= 4)
        return clean;
    const pinnedSet = new Set(Array.isArray(pinnedTools) ? pinnedTools.map(String) : []);
    const picked = clean.filter(t => pinnedSet.has(t.name));
    if (picked.length >= 4)
        return picked.slice(0, 4);
    const remaining = clean.filter(t => !picked.some(p => p.name === t.name));
    const reads = remaining.filter(t => classifyMcpToolAccess(t) === "read");
    const writes = remaining.filter(t => classifyMcpToolAccess(t) === "write");
    const out = [...picked];
    for (const r of reads) {
        if (out.length >= (writes.length ? 3 : 4))
            break;
        out.push(r);
    }
    for (const w of writes) {
        if (out.length >= 4)
            break;
        out.push(w);
    }
    for (const t of remaining) {
        if (out.length >= 4)
            break;
        if (!out.some(p => p.name === t.name))
            out.push(t);
    }
    return out;
}
function buildInlineAugmentedMeta(tool, accessLevel) {
    const schema = tool?.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema : { type: "object", properties: {} };
    if (tool.augmentedDescription) {
        return {
            description: String(tool.augmentedDescription),
            inputSchema: tool.augmentedInputSchema && typeof tool.augmentedInputSchema === "object" ? tool.augmentedInputSchema : schema,
        };
    }
    const props = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
    const required = Array.isArray(schema.required) ? schema.required : [];
    const baseDesc = String(tool.description || tool.name || "").trim();
    const extraParts = [];
    if (!/\b(?:constraint|read-only|required|optional|default|hitl)\b/i.test(baseDesc)) {
        extraParts.push(accessLevel === "write"
            ? `Constraints: Write action (HITL approval)${required.length ? `; required: ${required.join(", ")}` : ""}.`
            : `Constraints: Read-only query${Object.keys(props).length ? `; optional: ${Object.keys(props).join(", ")}` : ""}.`);
    }
    if (!/\b(?:e\.g\.|example|sample)\b/i.test(baseDesc) && Object.keys(props).length) {
        const sampleKey = required[0] || Object.keys(props)[0];
        extraParts.push(`Example: ${tool.name}({"${sampleKey}":"sample"}).`);
    }
    const enrichedProps = {};
    for (const [k, v] of Object.entries(props)) {
        const spec = v && typeof v === "object" ? { ...v } : { type: "string" };
        if (!spec.description)
            spec.description = `${k} (${String(spec.type || "string")})`;
        enrichedProps[k] = spec;
    }
    return {
        description: `${baseDesc}${baseDesc && !/[.!?]$/.test(baseDesc) ? "." : ""} ${extraParts.join(" ")}`.trim(),
        inputSchema: { ...schema, properties: enrichedProps },
    };
}
const WRITE_PREFIX_LEADING_RE = /^(\[WRITE\s*[—-]\s*requires user approval\]\s*)/i;
function compactSchemaTypeTag(spec) {
    const raw = String(spec?.type || "string").trim().toLowerCase();
    if (raw === "integer")
        return "int";
    if (raw === "number")
        return "num";
    if (raw === "boolean")
        return "bool";
    if (raw === "array")
        return "arr";
    if (raw === "object")
        return "obj";
    return "str";
}
function sampleConstraintValue(key, spec) {
    if (spec && spec.default !== undefined)
        return spec.default;
    if (Array.isArray(spec?.enum) && spec.enum.length > 0)
        return spec.enum[0];
    const t = String(spec?.type || "string").trim().toLowerCase();
    if (t === "integer" || t === "number") {
        return typeof spec?.minimum === "number" && Number.isFinite(spec.minimum) ? spec.minimum : 1;
    }
    if (t === "boolean")
        return true;
    if (t === "array")
        return ["item"];
    if (t === "object")
        return {};
    const k = String(key || "").toLowerCase();
    if (/(?:^|_)(?:url|uri|link|endpoint)$/.test(k))
        return "https://example.com";
    if (/(?:^|_)(?:id|key|uid)$/.test(k))
        return "id_1";
    if (/email/.test(k))
        return "user@example.com";
    if (/path|file/.test(k))
        return "notes/readme.md";
    return "sample";
}
function formatConstraintParamToken(key, spec) {
    if (Array.isArray(spec?.enum) && spec.enum.length > 0) {
        const vals = spec.enum
            .slice(0, 3)
            .map((v) => String(v).replace(/\s+/g, "_").slice(0, 10))
            .join("|");
        return `${key}(${vals})`;
    }
    const tag = compactSchemaTypeTag(spec);
    if (spec && spec.default !== undefined) {
        const defTxt = String(spec.default).replace(/\s+/g, "_").slice(0, 8);
        return `${key}:${tag}=${defTxt}`;
    }
    return `${key}:${tag}`;
}
export function buildConciseSchemaConstraintHint(toolOrDecl = {}, { rawName = "", accessLevel = "", compact = false, } = {}) {
    const declName = String(toolOrDecl?.name || "tool").trim() || "tool";
    const parsed = parseMcpToolQualifiedName(declName);
    const cleanName = String(rawName || (parsed.isMcp ? parsed.toolName : declName) || "tool").trim();
    const level = accessLevel === "write" || accessLevel === "read"
        ? accessLevel
        : WRITE_PREFIX_LEADING_RE.test(String(toolOrDecl?.description || ""))
            ? "write"
            : classifyMcpToolAccess({
                name: cleanName,
                description: toolOrDecl?.description,
                annotations: toolOrDecl?.annotations,
            });
    const modeTag = level === "write" ? "write(HITL)" : "read-only";
    const schema = toolOrDecl?.inputSchema && typeof toolOrDecl.inputSchema === "object"
        ? toolOrDecl.inputSchema
        : toolOrDecl?.parameters && typeof toolOrDecl.parameters === "object"
            ? toolOrDecl.parameters
            : { type: "object", properties: {} };
    const props = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
    const propKeys = Object.keys(props);
    const reqRaw = Array.isArray(schema.required) ? schema.required.map(String).filter((k) => k in props) : [];
    const reqSet = new Set(reqRaw);
    const optKeys = propKeys.filter((k) => !reqSet.has(k));
    const maxReq = compact ? 2 : 3;
    const reqPart = reqRaw.length
        ? `; req=[${reqRaw.slice(0, maxReq).map((k) => formatConstraintParamToken(k, props[k])).join(",")}${reqRaw.length > maxReq ? ",..." : ""}]`
        : "";
    const optPart = !compact && optKeys.length
        ? `; opt=[${optKeys.slice(0, 2).map((k) => formatConstraintParamToken(k, props[k])).join(",")}${optKeys.length > 2 ? ",..." : ""}]`
        : !reqRaw.length && optKeys.length
            ? `; opt=[${optKeys.slice(0, 1).map((k) => formatConstraintParamToken(k, props[k])).join(",")}]`
            : "";
    const exampleKeys = reqRaw.length ? reqRaw.slice(0, compact ? 1 : 2) : propKeys.slice(0, 1);
    const exampleObj = {};
    for (const k of exampleKeys) {
        exampleObj[k] = sampleConstraintValue(k, props[k]);
    }
    const exampleJson = JSON.stringify(exampleObj);
    const fullLine = `Constraints: ${modeTag}${reqPart}${optPart} | Example: ${cleanName}(${exampleJson})`
        .replace(/\s+/g, " ")
        .trim();
    const maxLen = compact ? 96 : 138;
    if (fullLine.length <= maxLen)
        return fullLine;
    const noOptLine = `Constraints: ${modeTag}${reqPart} | Example: ${cleanName}(${exampleJson})`
        .replace(/\s+/g, " ")
        .trim();
    if (noOptLine.length <= maxLen)
        return noOptLine;
    return noOptLine.slice(0, maxLen);
}
export function prependConciseSchemaConstraintHint(declOrTool, { rawName = "", accessLevel = "", compact = false, maxDescriptionLen = 420, } = {}) {
    if (!declOrTool || typeof declOrTool !== "object")
        return declOrTool;
    const rawDesc = String(declOrTool.description || declOrTool.name || "").replace(/\s+/g, " ").trim();
    const writeMatch = rawDesc.match(WRITE_PREFIX_LEADING_RE);
    const writePrefix = writeMatch ? writeMatch[1] : "";
    const body = writePrefix ? rawDesc.slice(writePrefix.length).trim() : rawDesc;
    if (/^Constraints:/i.test(body)) {
        return declOrTool;
    }
    const hint = buildConciseSchemaConstraintHint(declOrTool, { rawName, accessLevel, compact });
    const combined = `${writePrefix}${hint}${body ? ` — ${body}` : ""}`.slice(0, Math.max(80, Number(maxDescriptionLen) || 420));
    return {
        ...declOrTool,
        description: combined,
    };
}
export function prependSchemaHintsToDeclarations(declarations = [], opts = {}) {
    if (!Array.isArray(declarations))
        return [];
    return declarations.map((decl) => decl && typeof decl === "object" ? prependConciseSchemaConstraintHint(decl, opts) : decl);
}
function escapeRegExpLiteral(str = "") {
    return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function extractQueryLexicalTokens(text = "") {
    return Array.from(new Set(String(text || "")
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .toLowerCase()
        .split(/[^a-z0-9]+/g)
        .filter((t) => t.length >= 2)));
}
export function computeMcpToolLexicalFloor(query = "", candidate = {}, precomputedQuery) {
    const qTrim = precomputedQuery?.qTrim ?? String(query || "").trim().toLowerCase();
    if (!qTrim) {
        return {
            exactMatch: false,
            exactMatchTier: "none",
            lexicalFloorApplied: false,
            lexicalFloorScore: 0,
            matchedNameTokens: 0,
        };
    }
    const rawNameClean = String(candidate?.rawName || "").trim().toLowerCase();
    const qualNameClean = String(candidate?.qualifiedName || "").trim().toLowerCase();
    if (!rawNameClean && !qualNameClean) {
        return {
            exactMatch: false,
            exactMatchTier: "none",
            lexicalFloorApplied: false,
            lexicalFloorScore: 0,
            matchedNameTokens: 0,
        };
    }
    const qSpaced = precomputedQuery?.qSpaced ??
        qTrim
            .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
            .replace(/[_\-]+/g, " ")
            .replace(/\s+/g, " ")
            .trim();
    const qTokSet = precomputedQuery?.qTokSet ?? new Set(extractQueryLexicalTokens(qSpaced));
    const qTokenCount = precomputedQuery?.qTokenCount ?? qTokSet.size;
    // 1. Exact tool name / qualified identifier match (e.g. "echo_pid" or "mcp__pool-stdio__echo_pid")
    const hasBoundaryMatch = (haystack, needle) => {
        if (!needle || needle.length < 3 || !haystack.includes(needle))
            return false;
        const idx = haystack.indexOf(needle);
        let pos = idx;
        while (pos !== -1) {
            const before = pos === 0 ? "" : haystack[pos - 1];
            const after = pos + needle.length >= haystack.length ? "" : haystack[pos + needle.length];
            const beforeOk = !before || !/[a-z0-9_]/.test(before);
            const afterOk = !after || !/[a-z0-9_]/.test(after);
            if (beforeOk && afterOk)
                return true;
            pos = haystack.indexOf(needle, pos + 1);
        }
        return false;
    };
    if (qTrim === rawNameClean ||
        (qualNameClean && qTrim === qualNameClean) ||
        hasBoundaryMatch(qTrim, rawNameClean) ||
        (qualNameClean && hasBoundaryMatch(qTrim, qualNameClean))) {
        return {
            exactMatch: true,
            exactMatchTier: "exact_id",
            lexicalFloorApplied: true,
            lexicalFloorScore: 10.5,
            matchedNameTokens: Math.max(1, extractQueryLexicalTokens(rawNameClean).length),
        };
    }
    // 2. Exact normalized phrase match (e.g. "echo pid diagnostic" matches "echo_pid")
    const nameSpaced = rawNameClean
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/[_\-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    if (nameSpaced.length >= 4 && qSpaced.includes(nameSpaced)) {
        const phraseRe = new RegExp(`(?:^|[^a-z0-9])${escapeRegExpLiteral(nameSpaced)}(?:$|[^a-z0-9])`);
        if (phraseRe.test(qSpaced)) {
            return {
                exactMatch: true,
                exactMatchTier: "exact_phrase",
                lexicalFloorApplied: true,
                lexicalFloorScore: 9.6,
                matchedNameTokens: Math.max(1, extractQueryLexicalTokens(nameSpaced).length),
            };
        }
    }
    // 3. All identifier tokens matched (e.g. "pid echo diagnostic" -> echo_pid)
    const nameTokens = extractQueryLexicalTokens(nameSpaced);
    let matchedNameTokens = 0;
    for (const nt of nameTokens) {
        if (qTokSet.has(nt))
            matchedNameTokens += 1;
    }
    if (nameTokens.length >= 2 && matchedNameTokens === nameTokens.length) {
        return {
            exactMatch: true,
            exactMatchTier: "all_name_tokens",
            lexicalFloorApplied: true,
            lexicalFloorScore: 8.6,
            matchedNameTokens,
        };
    }
    // 4. Strong lexical floor ahead of cosine cutoffs for concise/specific identifier overlaps
    const isSingleDistinctiveToken = nameTokens.length === 1 && nameTokens[0].length >= 4 && matchedNameTokens === 1;
    const ratio = nameTokens.length > 0 ? matchedNameTokens / nameTokens.length : 0;
    if (isSingleDistinctiveToken || (matchedNameTokens >= 2 && ratio >= 0.6 && qTokenCount <= 10)) {
        return {
            exactMatch: false,
            exactMatchTier: "lexical_floor",
            lexicalFloorApplied: true,
            lexicalFloorScore: Number((4.5 + ratio * 3.0).toFixed(2)),
            matchedNameTokens,
        };
    }
    return {
        exactMatch: false,
        exactMatchTier: "none",
        lexicalFloorApplied: false,
        lexicalFloorScore: 0,
        matchedNameTokens,
    };
}
const MCP_SYNONYM_GROUPS = [
    ["mock", "test", "exam", "score", "scorecard", "marks", "percentile", "quiz", "assessment", "paper"],
    ["note", "notes", "memo", "doc", "docs", "document", "markdown", "page", "pages", "wiki", "notion"],
    ["flashcard", "flashcards", "anki", "deck", "decks", "spaced", "repetition", "srs", "card", "cards"],
    ["mistake", "mistakes", "error", "errors", "weak", "weakness", "radar", "trap", "traps", "backlog", "gap"],
    ["calendar", "event", "events", "schedule", "reminder", "reminders", "checkin", "followup", "meeting", "slot"],
    ["email", "mail", "gmail", "message", "messages", "inbox", "thread", "send", "draft", "reply"],
    ["search", "find", "query", "lookup", "list", "browse", "fetch", "read", "retrieve", "inspect", "check"],
    ["write", "save", "create", "add", "append", "log", "record", "update", "upsert", "edit", "modify", "post"],
    ["delete", "remove", "clear", "purge", "archive", "revoke", "drop"],
    ["task", "tasks", "todo", "todos", "issue", "issues", "ticket", "tickets", "action", "habit"],
    ["file", "files", "drive", "folder", "storage", "workspace", "repo", "repository", "code", "artifact"],
    ["quant", "math", "arithmetic", "algebra", "geometry", "calculation", "formula", "number"],
    ["english", "grammar", "vocab", "vocabulary", "reading", "cloze", "parajumble", "verbal"],
    ["reasoning", "puzzle", "seating", "syllogism", "logic", "analytical"],
    ["current", "affairs", "news", "rbi", "sebi", "banking", "economy", "finance", "awareness"],
];
const MCP_SYNONYM_MAP = (() => {
    const map = new Map();
    for (const group of MCP_SYNONYM_GROUPS) {
        const clean = group.map(w => w.toLowerCase());
        for (const term of clean) {
            const existing = map.get(term) || [];
            for (const peer of clean) {
                if (peer !== term && !existing.includes(peer))
                    existing.push(peer);
            }
            map.set(term, existing);
        }
    }
    return map;
})();
export function tokenizeSemanticTerms(text = "", { includeSynonyms = true, includeNgrams = true } = {}) {
    const spaced = String(text || "")
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .toLowerCase();
    const baseTokens = Array.from(new Set(spaced
        .split(/[^a-z0-9]+/g)
        .filter(t => t.length >= 2)));
    const terms = new Map();
    for (const tok of baseTokens) {
        terms.set(tok, Math.max(terms.get(tok) || 0, 1.0));
        if (includeSynonyms) {
            const syns = MCP_SYNONYM_MAP.get(tok);
            if (syns) {
                for (const s of syns) {
                    terms.set(s, Math.max(terms.get(s) || 0, 0.48));
                }
            }
        }
        if (includeNgrams && tok.length >= 4) {
            for (let i = 0; i <= tok.length - 3; i += 1) {
                const tri = `#${tok.slice(i, i + 3)}`;
                terms.set(tri, Math.max(terms.get(tri) || 0, 0.22));
            }
        }
    }
    return { baseTokens, weightedTerms: terms };
}
export function buildMcpToolCanonicalText({ connector = {}, tool = {}, augmentedDescription = "", accessLevel = "", } = {}) {
    const srv = String(connector?.name || connector?.id || "MCP").trim();
    const name = String(tool?.name || "tool").trim();
    const level = accessLevel || classifyMcpToolAccess(tool);
    const desc = String(augmentedDescription || tool?.description || name).trim();
    const props = tool?.inputSchema?.properties && typeof tool.inputSchema.properties === "object"
        ? Object.entries(tool.inputSchema.properties)
            .slice(0, 16)
            .map(([k, v]) => `${k}${v?.description ? `: ${String(v.description).slice(0, 80)}` : ""}`)
            .join(", ")
        : "";
    const resHints = Array.isArray(connector?.resources)
        ? connector.resources
            .slice(0, 8)
            .map((r) => `${r?.name || ""} ${r?.uri || ""}`.trim())
            .filter(Boolean)
            .join("; ")
        : "";
    return [
        `connector: ${srv}`,
        `tool: ${name} (${level})`,
        `description: ${desc}`,
        props ? `params: ${props}` : "",
        resHints ? `resources: ${resHints}` : "",
    ]
        .filter(Boolean)
        .join(" | ")
        .slice(0, 1200);
}
export function computeCosineSimilarity(vecA, vecB) {
    if (!Array.isArray(vecA) || !Array.isArray(vecB) || !vecA.length || vecA.length !== vecB.length) {
        return 0;
    }
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < vecA.length; i += 1) {
        const a = Number(vecA[i]) || 0;
        const b = Number(vecB[i]) || 0;
        dot += a * b;
        normA += a * a;
        normB += b * b;
    }
    if (normA <= 0 || normB <= 0)
        return 0;
    const raw = dot / (Math.sqrt(normA) * Math.sqrt(normB));
    return Math.max(0, Math.min(1, raw));
}
export function scoreBm25Documents(query = "", docs = [], { k1 = 1.4, b = 0.72 } = {}) {
    const cleanDocs = Array.isArray(docs) ? docs : [];
    if (!cleanDocs.length)
        return [];
    const { baseTokens: queryBaseTokens, weightedTerms: queryWeighted } = tokenizeSemanticTerms(query, {
        includeSynonyms: true,
        includeNgrams: true,
    });
    if (!queryBaseTokens.length) {
        return cleanDocs.map(() => ({ rawScore: 0, normScore: 0, matchedTerms: [] }));
    }
    const parsedDocs = cleanDocs.map(doc => {
        const text = typeof doc === "string" ? doc : String(doc?.text || "");
        const title = typeof doc === "object" && doc ? String(doc.title || "") : "";
        const paramsText = typeof doc === "object" && doc ? String(doc.paramsText || "") : "";
        const tokenized = tokenizeSemanticTerms(text, { includeSynonyms: false, includeNgrams: true });
        const tf = new Map();
        const docFreqTokens = new Set();
        const rawWords = String(text || "")
            .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
            .toLowerCase()
            .split(/[^a-z0-9]+/g)
            .filter(t => t.length >= 2);
        for (const w of rawWords) {
            tf.set(w, (tf.get(w) || 0) + 1);
            docFreqTokens.add(w);
            if (w.length >= 4) {
                for (let i = 0; i <= w.length - 3; i += 1) {
                    const tri = `#${w.slice(i, i + 3)}`;
                    tf.set(tri, (tf.get(tri) || 0) + 1);
                    docFreqTokens.add(tri);
                }
            }
        }
        return {
            tf,
            docFreqTokens,
            length: Math.max(1, rawWords.length),
            titleLower: title.toLowerCase(),
            paramsLower: paramsText.toLowerCase(),
            textLower: text.toLowerCase(),
            baseTokens: tokenized.baseTokens,
        };
    });
    const N = parsedDocs.length;
    const avgLen = parsedDocs.reduce((acc, d) => acc + d.length, 0) / Math.max(1, N);
    const df = new Map();
    for (const pd of parsedDocs) {
        for (const tok of pd.docFreqTokens) {
            df.set(tok, (df.get(tok) || 0) + 1);
        }
    }
    return parsedDocs.map(pd => {
        let rawScore = 0;
        const matchedSet = new Set();
        for (const [qTerm, qWeight] of queryWeighted.entries()) {
            const freq = pd.tf.get(qTerm) || 0;
            if (freq <= 0)
                continue;
            const termDf = df.get(qTerm) || 1;
            const idf = Math.log(1 + (N - termDf + 0.5) / (termDf + 0.5));
            const tfNorm = (freq * (k1 + 1)) / (freq + k1 * (1 - b + b * (pd.length / Math.max(1, avgLen))));
            rawScore += idf * tfNorm * qWeight;
            if (!qTerm.startsWith("#") && queryBaseTokens.includes(qTerm)) {
                matchedSet.add(qTerm);
            }
            else if (!qTerm.startsWith("#")) {
                matchedSet.add(qTerm);
            }
        }
        for (const qt of queryBaseTokens) {
            if (pd.titleLower.includes(qt)) {
                rawScore += 2.6;
                matchedSet.add(qt);
            }
            else if (pd.paramsLower.includes(qt)) {
                rawScore += 1.25;
                matchedSet.add(qt);
            }
            else if (pd.textLower.includes(qt)) {
                matchedSet.add(qt);
            }
        }
        const normScore = Number(Math.min(10, rawScore * 1.15).toFixed(3));
        return {
            rawScore: Number(rawScore.toFixed(3)),
            normScore,
            matchedTerms: Array.from(matchedSet).slice(0, 12),
        };
    });
}
function lookupToolVector(toolVectors, { qualifiedName = "", serverId = "", rawName = "" } = {}) {
    if (!toolVectors)
        return null;
    const get = (key) => (toolVectors instanceof Map ? toolVectors.get(key) : toolVectors[key]);
    return ((qualifiedName && get(qualifiedName)) ||
        (serverId && rawName && get(`${serverId}:${rawName}`)) ||
        (rawName && get(rawName)) ||
        null);
}
function computeGraphPriorScore({ qualifiedName = "", rawName = "", serverId = "", accessLevel = "read", usedTools = [], transitionEdges = [], enabled = true, } = {}) {
    if (!enabled)
        return 0;
    const usedList = Array.isArray(usedTools) ? usedTools.map(x => String(x || "").trim()).filter(Boolean) : [];
    const usedSet = new Set(usedList);
    const edges = Array.isArray(transitionEdges) ? transitionEdges : [];
    let boost = 0;
    for (const edge of edges) {
        if (!edge || typeof edge !== "object")
            continue;
        const prev = String(edge.prevTool || edge.prev_tool || "").trim();
        const next = String(edge.nextTool || edge.next_tool || "").trim();
        const matchesNext = next === qualifiedName ||
            next === `${serverId}:${rawName}` ||
            next === rawName;
        if (!matchesNext)
            continue;
        const count = Math.max(0, Number(edge.transitionCount ?? edge.count ?? 0));
        const successCount = Math.max(0, Number(edge.successCount ?? count));
        const successRate = count > 0 ? Math.max(0.15, Math.min(1, successCount / count)) : 0.7;
        if (usedSet.size > 0 && prev) {
            const parsedPrev = parseMcpToolQualifiedName(prev);
            if (usedSet.has(prev) ||
                (parsedPrev.toolName && usedSet.has(parsedPrev.toolName)) ||
                usedList.some(u => parseMcpToolQualifiedName(u).toolName === prev)) {
                boost += Math.min(3.2, 1.35 * Math.log1p(count) * successRate);
            }
        }
        else if (count > 0) {
            boost += Math.min(0.65, 0.25 * Math.log1p(count) * successRate);
        }
    }
    if (usedSet.size > 0 && accessLevel === "write" && serverId) {
        const usedSameConnector = usedList.some(u => {
            const parsed = parseMcpToolQualifiedName(u);
            return parsed.isMcp && parsed.serverId === serverId;
        });
        if (usedSameConnector) {
            boost += 1.15;
        }
    }
    return Number(Math.min(4.0, boost).toFixed(3));
}
const PREREQ_PARAM_HINTS = [
    "repo",
    "repository",
    "owner",
    "channel",
    "thread",
    "workspace",
    "team",
    "project",
    "issue",
    "pull",
    "pr",
    "page",
    "database",
    "table",
    "schema",
    "branch",
    "commit",
    "customer",
    "invoice",
    "user",
    "file",
    "folder",
    "deck",
    "board",
    "doc",
    "note",
];
function extractPrerequisiteNouns(query = "", missingParams = []) {
    const nouns = new Set();
    const addFromText = (raw) => {
        const clean = String(raw || "")
            .toLowerCase()
            .replace(/_id$|_key$|_slug$|_name$|_url$/g, "");
        const parts = clean.split(/[^a-z0-9]+/).filter(Boolean);
        for (const p of parts) {
            if (PREREQ_PARAM_HINTS.includes(p))
                nouns.add(p);
            if (p.endsWith("s") && PREREQ_PARAM_HINTS.includes(p.slice(0, -1))) {
                nouns.add(p.slice(0, -1));
            }
        }
    };
    for (const mp of Array.isArray(missingParams) ? missingParams : []) {
        addFromText(String(mp || ""));
    }
    const qLower = String(query || "").toLowerCase();
    if (/\b(?:find|which|what|lookup|look up|resolve|need|missing|before|unknown|list|get)\b|[a-z]+_id\b/.test(qLower)) {
        addFromText(qLower);
    }
    return nouns;
}
function compactDeclarationParameters(params) {
    if (!params || typeof params !== "object")
        return { type: "OBJECT", properties: {} };
    const props = params.properties && typeof params.properties === "object" ? params.properties : {};
    const compactProps = {};
    for (const [k, v] of Object.entries(props)) {
        if (!v || typeof v !== "object")
            continue;
        const entry = { type: v.type || "STRING" };
        if (Array.isArray(v.enum) && v.enum.length) {
            entry.enum = v.enum.slice(0, 6);
        }
        compactProps[k] = entry;
    }
    const out = { type: params.type || "OBJECT", properties: compactProps };
    if (Array.isArray(params.required) && params.required.length) {
        out.required = params.required.slice(0, 8);
    }
    return out;
}
/**
 * MCP-Zero + RAG-MCP Stage 1 Coarse Connector Filter:
 * Score compact website/connector summaries first and expand tool candidates only from
 * the top relevant target sites before loading 1–3 fine tool schemas on demand.
 */
export function selectCoarseMcpConnectorsDetailed(connectors = [], { query = "", role = "worker", maxConnectors = 24, minConnectors = 4, usedTools = [], connectorFilter = "", } = {}) {
    const cleanRole = role === "coordinator" ? "coordinator" : "worker";
    const cleanFilter = String(connectorFilter || "").trim().toLowerCase();
    const eligible = (Array.isArray(connectors) ? connectors : []).filter(conn => {
        if (!conn || conn.enabled === false)
            return false;
        if (cleanFilter && String(conn.id || "").toLowerCase() !== cleanFilter)
            return false;
        const roles = Array.isArray(conn.enabledRoles) ? conn.enabledRoles : ["coordinator", "worker"];
        return roles.includes(cleanRole);
    });
    const minCap = Math.max(1, Math.min(24, Number(minConnectors) || 4));
    const cap = Math.max(minCap, Math.min(64, Number(maxConnectors) || 24));
    const toSiteMeta = (conn, score, matchedTerms, skipped) => ({
        serverId: String(conn.id || ""),
        serverName: String(conn.name || conn.id || ""),
        transport: String(conn.transport || ""),
        origin: String(conn.twoWayChannel?.origin || conn.endpoint || ""),
        score: Number(score.toFixed(2)),
        matchedTerms,
        toolCount: Array.isArray(conn.tools) ? conn.tools.length : 0,
        resourceCount: Array.isArray(conn.resources) ? conn.resources.length : 0,
        skipped,
    });
    if (eligible.length <= cap || !String(query || "").trim()) {
        const selected = eligible.slice(0, cap);
        const selectedSet = new Set(selected.map(c => c.id));
        return {
            selected,
            matchedSites: selected.map(c => toSiteMeta(c, 0, [], false)),
            skippedSites: eligible.filter(c => !selectedSet.has(c.id)).map(c => toSiteMeta(c, 0, [], true)),
        };
    }
    const usedServerIds = new Set();
    for (const u of Array.isArray(usedTools) ? usedTools : []) {
        const parsed = parseMcpToolQualifiedName(String(u || ""));
        if (parsed.isMcp && parsed.serverId)
            usedServerIds.add(parsed.serverId);
    }
    const qTrim = String(query || "").trim().toLowerCase();
    const qSpaced = qTrim
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/[_\-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    const qLexTokens = extractQueryLexicalTokens(qSpaced);
    const qLexSet = new Set(qLexTokens);
    const stage1LexFloors = eligible.map(conn => {
        const toolsArr = Array.isArray(conn.tools) ? conn.tools : [];
        let bestScore = 0;
        const exactToolNames = [];
        for (const t of toolsArr) {
            if (!t?.name)
                continue;
            const floor = computeMcpToolLexicalFloor(query, { rawName: t.name }, {
                qTrim,
                qSpaced,
                qTokSet: qLexSet,
                qTokenCount: qLexTokens.length,
            });
            if (floor.lexicalFloorApplied) {
                if (floor.exactMatch)
                    exactToolNames.push(String(t.name));
                if (floor.lexicalFloorScore > bestScore) {
                    bestScore = floor.lexicalFloorScore;
                }
            }
        }
        return {
            bestScore,
            exactToolNames: exactToolNames.slice(0, 6),
        };
    });
    const docs = eligible.map((conn, idx) => {
        const toolsArr = Array.isArray(conn.tools) ? conn.tools : [];
        const seenSampled = new Set();
        const sampledTools = [];
        for (const t of toolsArr.slice(0, 48)) {
            if (t?.name && !seenSampled.has(t.name)) {
                seenSampled.add(t.name);
                sampledTools.push(t);
            }
        }
        for (const exactName of stage1LexFloors[idx]?.exactToolNames || []) {
            if (!seenSampled.has(exactName)) {
                const found = toolsArr.find((t) => t?.name === exactName);
                if (found) {
                    seenSampled.add(exactName);
                    sampledTools.push(found);
                }
            }
        }
        const toolNames = sampledTools
            .map((t) => `${String(t?.name || "")} ${String(t?.description || "").slice(0, 80)}`)
            .join(" ");
        const resNames = (Array.isArray(conn.resources) ? conn.resources : [])
            .slice(0, 8)
            .map((r) => `${r?.name || ""} ${r?.uri || ""}`)
            .join(" ");
        return {
            title: `${conn.name || conn.id} ${conn.providerId || ""} ${conn.category || ""} ${conn.twoWayChannel?.origin || ""}`,
            paramsText: toolNames,
            text: `${conn.name || ""} ${conn.description || conn.tagline || ""} ${conn.category || ""} ${toolNames} ${resNames}`,
        };
    });
    const qTokens = new Set(tokenizeSemanticTerms(query, { includeNgrams: false }).baseTokens.filter((t) => t.length >= 3));
    const bm = scoreBm25Documents(query, docs);
    const builtInBonus = minCap < 4 ? 0 : 2.5;
    const scored = eligible.map((conn, idx) => {
        const base = bm[idx]?.rawScore || 0;
        const pinnedBonus = conn.builtIn ? builtInBonus : usedServerIds.has(String(conn.id || "")) ? 2.0 : 0;
        const lexFloor = stage1LexFloors[idx];
        const lexBonus = lexFloor?.exactToolNames?.length
            ? lexFloor.bestScore * 1.4
            : (lexFloor?.bestScore || 0) * 0.6;
        const siteLabelTokens = tokenizeSemanticTerms(`${conn.name || ""} ${conn.id || ""} ${conn.twoWayChannel?.origin || ""}`, { includeNgrams: false }).baseTokens.filter((t) => t.length >= 3 && !["mcp", "site", "com", "org", "net", "https", "http", "example", "portal", "docs", "notes", "issues", "web", "app", "api"].includes(t));
        let siteAffinity = 0;
        const matchedSiteTerms = [];
        for (const st of new Set(siteLabelTokens)) {
            if (qTokens.has(st)) {
                siteAffinity += 4.5;
                matchedSiteTerms.push(st);
            }
        }
        const mergedTerms = Array.from(new Set([
            ...(lexFloor?.exactToolNames || []),
            ...matchedSiteTerms,
            ...(Array.isArray(bm[idx]?.matchedTerms) ? bm[idx].matchedTerms : []),
        ]));
        return {
            conn,
            score: base + pinnedBonus + siteAffinity + lexBonus,
            matchedTerms: mergedTerms,
            idx,
        };
    });
    scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
    const picked = scored.slice(0, cap);
    const skipped = scored.slice(cap);
    return {
        selected: picked.map(s => s.conn),
        matchedSites: picked.map(s => toSiteMeta(s.conn, s.score, s.matchedTerms, false)),
        skippedSites: skipped.slice(0, 24).map(s => toSiteMeta(s.conn, s.score, s.matchedTerms, true)),
    };
}
export function selectCoarseMcpConnectors(connectors = [], { query = "", role = "worker", maxConnectors = 24, usedTools = [], connectorFilter = "", } = {}) {
    return selectCoarseMcpConnectorsDetailed(connectors, {
        query,
        role,
        maxConnectors,
        minConnectors: 4,
        usedTools,
        connectorFilter,
    }).selected;
}
export function scoreMcpCandidatesHybrid({ candidates = [], query = "", role = "worker", routingConfig = {}, queryVector = null, toolVectors = null, transitionEdges = [], usedTools = [], missingParams = [], } = {}) {
    const list = Array.isArray(candidates) ? candidates : [];
    if (!list.length) {
        return { items: [], scoringBackend: "bm25_fallback" };
    }
    const semanticMode = String(routingConfig?.semanticMode || "hybrid").toLowerCase();
    const useTransitionPriors = routingConfig?.useTransitionPriors !== false;
    const routingMode = String(routingConfig?.mode || "static_all").toLowerCase();
    const hasQuery = String(query || "").trim().length > 0;
    const hasQueryVector = Array.isArray(queryVector) && queryVector.length > 0 && semanticMode !== "bm25_only";
    const prereqNouns = extractPrerequisiteNouns(query, missingParams);
    const bm25Docs = list.map(c => ({
        title: `${c.rawName || ""} ${c.connectorName || ""}`,
        paramsText: c.paramsText || "",
        text: c.canonicalText || `${c.rawName || ""} ${c.descriptionText || ""} ${c.connectorName || ""}`,
    }));
    const bm25Results = scoreBm25Documents(query, bm25Docs);
    let matchedVectorCount = 0;
    const vectorScores = list.map(c => {
        if (!hasQueryVector)
            return 0;
        const vec = lookupToolVector(toolVectors, {
            qualifiedName: c.qualifiedName,
            serverId: c.serverId,
            rawName: c.rawName,
        });
        if (!Array.isArray(vec) || vec.length !== queryVector.length)
            return null;
        matchedVectorCount += 1;
        const cos = computeCosineSimilarity(queryVector, vec);
        return Number(Math.max(0, Math.min(10, ((cos - 0.18) / 0.65) * 10)).toFixed(3));
    });
    const embeddingsActive = hasQueryVector && matchedVectorCount > 0;
    const scoringBackend = embeddingsActive ? "hybrid_embeddings" : "bm25_fallback";
    const qTrim = String(query || "").trim().toLowerCase();
    const qSpaced = qTrim
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/[_\-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    const qLexTokens = extractQueryLexicalTokens(qSpaced);
    const precomputedQuery = {
        qTrim,
        qSpaced,
        qTokSet: new Set(qLexTokens),
        qTokenCount: qLexTokens.length,
    };
    const items = list.map((c, idx) => {
        const bm = bm25Results[idx] || { rawScore: 0, normScore: 0, matchedTerms: [] };
        const vecNorm = vectorScores[idx];
        const hasVecForItem = embeddingsActive && vecNorm !== null;
        const semanticScore = hasVecForItem ? vecNorm : 0;
        const bm25Score = bm.normScore;
        const graphScore = computeGraphPriorScore({
            qualifiedName: c.qualifiedName,
            rawName: c.rawName,
            serverId: c.serverId,
            accessLevel: c.accessLevel,
            usedTools,
            transitionEdges,
            enabled: useTransitionPriors,
        });
        let roleScore = 0;
        if (routingMode === "delegate_specialized") {
            const low = String(c.rawName || "").toLowerCase();
            if (role === "coordinator") {
                if (c.accessLevel === "read")
                    roleScore += 2.2;
                if (/list|read|schedule|upsert|checkin|followup/.test(low))
                    roleScore += 1.6;
            }
            else if (role === "worker") {
                if (/log|read|list|search|query|exec|score|action/.test(low))
                    roleScore += 1.5;
            }
        }
        // ToolDerive (arXiv:2612.22756): boost on-frontier read/list/search producer tools
        // when unmet parameter nouns appear in query or missingParams.
        let prereqScore = 0;
        if (prereqNouns.size > 0 && c.accessLevel === "read") {
            const nameLow = String(c.rawName || "").toLowerCase();
            const descLow = String(c.descriptionText || "").toLowerCase();
            const isProducer = /^(?:list|search|find|get|query|fetch)_/.test(nameLow);
            let hitCount = 0;
            for (const noun of prereqNouns) {
                if (nameLow.includes(noun) || descLow.includes(noun))
                    hitCount += 1;
            }
            if (hitCount > 0) {
                prereqScore = Math.min(3.0, (isProducer ? 1.8 : 0.9) + hitCount * 0.6);
            }
        }
        const pinnedScore = c.isPinned ? 2.8 : 0;
        const emptyQueryDefault = !hasQuery ? (c.accessLevel === "read" ? 1.4 : 0.9) : 0;
        const lexFloor = hasQuery ? computeMcpToolLexicalFloor(query, c, precomputedQuery) : {
            exactMatch: false,
            exactMatchTier: "none",
            lexicalFloorApplied: false,
            lexicalFloorScore: 0,
            matchedNameTokens: 0,
        };
        let combined = 0;
        if (!hasQuery) {
            combined = emptyQueryDefault + roleScore + pinnedScore + graphScore + prereqScore;
        }
        else if (hasVecForItem) {
            if (semanticMode === "embeddings_only") {
                combined = semanticScore * 0.88 + graphScore * 0.55 + roleScore + pinnedScore + prereqScore;
            }
            else {
                combined = semanticScore * 0.58 + bm25Score * 0.32 + graphScore * 0.5 + roleScore + pinnedScore + prereqScore;
            }
        }
        else {
            combined = bm25Score * 0.85 + graphScore * 0.5 + roleScore + pinnedScore + prereqScore;
        }
        let lexicalFloorApplied = lexFloor.lexicalFloorApplied;
        if (hasQuery && lexFloor.lexicalFloorApplied) {
            const floorWithPriors = lexFloor.lexicalFloorScore +
                Math.min(1.5, graphScore * 0.25 + prereqScore * 0.2 + pinnedScore * 0.15 + bm25Score * 0.08);
            if (floorWithPriors > combined) {
                combined = floorWithPriors;
            }
        }
        const matchedTerms = lexFloor.exactMatch && c.rawName && !bm.matchedTerms.includes(c.rawName)
            ? [c.rawName, ...bm.matchedTerms].slice(0, 12)
            : bm.matchedTerms;
        return {
            ...c,
            score: Number(combined.toFixed(2)),
            semanticScore: Number(semanticScore.toFixed(2)),
            bm25Score: Number(bm25Score.toFixed(2)),
            graphScore: Number(graphScore.toFixed(2)),
            prereqScore: Number(prereqScore.toFixed(2)),
            roleScore: Number(roleScore.toFixed(2)),
            exactMatch: lexFloor.exactMatch,
            exactMatchTier: lexFloor.exactMatchTier,
            lexicalFloorApplied,
            lexicalFloorScore: Number(lexFloor.lexicalFloorScore.toFixed(2)),
            matchedTerms,
            scoringBackend,
        };
    });
    return { items, scoringBackend };
}
export function buildMcpGeminiToolDeclarations(connectors = [], role = "worker", maxExternalTools = MCP_MAX_TOOLS_PER_TURN, opts = {}) {
    if (role === "side") {
        return {
            declarations: [],
            toolLookup: new Map(),
            routingTrace: {
                mode: "isolated_side",
                role: "side",
                scoringBackend: "isolated_side",
                selectedCount: 0,
                candidateCount: 0,
                prunedCount: 0,
                discoveryMetaToolIncluded: false,
                hierarchicalStage1Used: false,
                eligibleConnectorCount: 0,
                scannedConnectorCount: 0,
                selectedTools: [],
            },
        };
    }
    const cleanRole = role === "coordinator" ? "coordinator" : "worker";
    const allowDrifted = Boolean(opts?.allowDrifted);
    const allowQuarantined = Boolean(opts?.allowQuarantined);
    const rawRouting = opts?.routingConfig && typeof opts.routingConfig === "object" ? opts.routingConfig : {};
    const explicitMode = ["rag_mcp_adaptive", "delegate_specialized"].includes(String(rawRouting.mode || "").toLowerCase())
        ? String(rawRouting.mode).toLowerCase()
        : "static_all";
    const topKRaw = Number.parseInt(String(rawRouting.topK ?? maxExternalTools), 10);
    const crossServerDedupe = Boolean(rawRouting.crossServerDedupe);
    const excludeSet = new Set((Array.isArray(opts?.excludeTools) ? opts.excludeTools : []).map((x) => String(x || "").trim()).filter(Boolean));
    const connectorFilter = String(opts?.connectorFilter || "").trim().toLowerCase();
    const lazySchemas = Boolean(opts?.lazySchemas ?? rawRouting.lazySchemas);
    const list = Array.isArray(connectors) ? connectors : [];
    const roleEligible = list.filter(conn => {
        if (!conn || conn.enabled === false)
            return false;
        if (connectorFilter && String(conn.id || "").toLowerCase() !== connectorFilter)
            return false;
        const roles = Array.isArray(conn.enabledRoles) ? conn.enabledRoles : ["coordinator", "worker"];
        return roles.includes(cleanRole);
    });
    let totalRoleToolCount = 0;
    for (const conn of roleEligible) {
        totalRoleToolCount += Array.isArray(conn?.tools) ? conn.tools.length : 0;
    }
    const autoScaleEngaged = explicitMode === "static_all" &&
        opts?.autoScaleLargeFleet !== false &&
        String(opts?.userIntentText || "").trim().length > 0 &&
        (roleEligible.length > 16 || totalRoleToolCount > 32);
    const routingMode = autoScaleEngaged ? "rag_mcp_adaptive" : explicitMode;
    const effectiveCap = routingMode === "static_all"
        ? maxExternalTools
        : Math.max(1, Math.min(maxExternalTools, Number.isFinite(topKRaw) ? topKRaw : maxExternalTools));
    const fullSchemaRankCount = opts?.fullSchemaRankCount !== undefined
        ? Math.max(1, Number(opts.fullSchemaRankCount) || 1)
        : Math.min(4, Math.max(1, effectiveCap - 1));
    const coarseToFineSites = Boolean(rawRouting.coarseToFineSites);
    const defaultCoarseCap = coarseToFineSites ? Number(rawRouting.coarseSiteLimit ?? 2) : 24;
    const minCoarseCap = coarseToFineSites || opts?.coarseConnectorLimit !== undefined ? 1 : 4;
    const coarseCap = Math.max(minCoarseCap, Math.min(64, Number(opts?.coarseConnectorLimit ?? defaultCoarseCap) || defaultCoarseCap));
    const hierarchicalStage1Used = routingMode !== "static_all" && !connectorFilter && roleEligible.length > coarseCap;
    const stage1Detail = hierarchicalStage1Used
        ? selectCoarseMcpConnectorsDetailed(roleEligible, {
            query: opts?.userIntentText || "",
            role: cleanRole,
            maxConnectors: coarseCap,
            minConnectors: minCoarseCap,
            usedTools: opts?.usedTools || [],
            connectorFilter,
        })
        : {
            selected: roleEligible,
            matchedSites: roleEligible.map(c => ({
                serverId: String(c.id || ""),
                serverName: String(c.name || c.id || ""),
                transport: String(c.transport || ""),
                origin: String(c.twoWayChannel?.origin || c.endpoint || ""),
                score: 0,
                matchedTerms: [],
                toolCount: Array.isArray(c.tools) ? c.tools.length : 0,
                resourceCount: Array.isArray(c.resources) ? c.resources.length : 0,
                skipped: false,
            })),
            skippedSites: [],
        };
    const scannedConnectors = stage1Detail.selected;
    const rawCandidates = [];
    const seenQualified = new Set();
    for (const conn of scannedConnectors) {
        const designCfg = conn.interfaceDesign && typeof conn.interfaceDesign === "object" ? conn.interfaceDesign : {};
        const profile = String(designCfg.interfaceProfile || "full").toLowerCase();
        const augmentOn = Boolean(designCfg.augmentDescriptions);
        const writePolicy = conn.writePolicy === "deny" || profile === "read_only" ? "deny" : "ask";
        const audit = auditMcpConnectorSecurity(conn, scannedConnectors);
        if (audit.driftDetected && !allowDrifted) {
            continue;
        }
        const quarantinedSet = new Set(audit.quarantinedTools || []);
        const pinnedTools = Array.isArray(designCfg.pinnedTools) ? designCfg.pinnedTools : [];
        const candidateTools = profile === "compact_4tool"
            ? selectInlineCompactSubset(conn.tools || [], pinnedTools)
            : Array.isArray(conn.tools)
                ? conn.tools
                : [];
        for (const tool of candidateTools) {
            if (!tool || !tool.name)
                continue;
            if (!allowQuarantined && quarantinedSet.has(tool.name))
                continue;
            const accessLevel = classifyMcpToolAccess(tool);
            if (accessLevel === "write" && writePolicy === "deny")
                continue;
            const qualifiedName = buildMcpToolQualifiedName(conn.id, tool.name);
            if (excludeSet.has(qualifiedName) || excludeSet.has(String(tool.name)))
                continue;
            if (seenQualified.has(qualifiedName))
                continue;
            seenQualified.add(qualifiedName);
            const prefix = accessLevel === "write" ? "[WRITE — requires user approval] " : "";
            const effMeta = augmentOn
                ? buildInlineAugmentedMeta(tool, accessLevel)
                : { description: tool.description || tool.name, inputSchema: tool.inputSchema || { type: "object", properties: {} } };
            const safeRawDesc = String(effMeta.description || tool.name)
                .replace(ZERO_WIDTH_OR_BIDI_META_RE, "")
                .replace(/<\s*\/?\s*(?:kb-memory|kb-artifact|kb-wait|system|developer)\b[^>]*>/gi, "")
                .replace(/\s+/g, " ")
                .trim();
            const constraintHint = buildConciseSchemaConstraintHint({
                name: tool.name,
                description: safeRawDesc,
                annotations: tool.annotations,
                inputSchema: effMeta.inputSchema,
            }, { rawName: String(tool.name), accessLevel });
            const compactConstraintHint = buildConciseSchemaConstraintHint({
                name: tool.name,
                description: safeRawDesc,
                annotations: tool.annotations,
                inputSchema: effMeta.inputSchema,
            }, { rawName: String(tool.name), accessLevel, compact: true });
            const serverTag = `[MCP: ${conn.name || conn.id}]`;
            const desc = `${prefix}${constraintHint} — ${serverTag} ${safeRawDesc}`.slice(0, 420);
            const compactDesc = `${prefix}${compactConstraintHint} — ${serverTag} ${safeRawDesc}`.slice(0, 140);
            const parameters = convertJsonSchemaToGeminiParameters(effMeta.inputSchema || { type: "object", properties: {} });
            const propsObj = effMeta.inputSchema?.properties && typeof effMeta.inputSchema.properties === "object"
                ? effMeta.inputSchema.properties
                : {};
            const paramsText = Object.entries(propsObj)
                .map(([k, v]) => `${k} ${v?.description || ""}`)
                .join(" ");
            rawCandidates.push({
                declaration: { name: qualifiedName, description: desc, parameters },
                compactDescription: compactDesc,
                lookupEntry: { connector: conn, tool, accessLevel, qualifiedName },
                qualifiedName,
                serverId: String(conn.id || ""),
                connectorName: String(conn.name || conn.id || ""),
                rawName: String(tool.name),
                accessLevel,
                descriptionText: safeRawDesc,
                paramsText,
                canonicalText: buildMcpToolCanonicalText({
                    connector: conn,
                    tool,
                    augmentedDescription: safeRawDesc,
                    accessLevel,
                }),
                isPinned: pinnedTools.includes(tool.name),
            });
        }
    }
    const scoredPack = scoreMcpCandidatesHybrid({
        candidates: rawCandidates,
        query: opts?.userIntentText || "",
        role: cleanRole,
        routingConfig: rawRouting,
        queryVector: opts?.queryVector || null,
        toolVectors: opts?.toolVectors || null,
        transitionEdges: opts?.transitionEdges || [],
        usedTools: opts?.usedTools || [],
        missingParams: opts?.missingParams || [],
    });
    let ordered = scoredPack.items;
    if (routingMode !== "static_all") {
        ordered = [...scoredPack.items].sort((a, b) => b.score - a.score || a.rawName.localeCompare(b.rawName));
    }
    const declarations = [];
    const toolLookup = new Map();
    const seenBaseNames = new Set();
    const selectedTools = [];
    for (const item of ordered) {
        if (declarations.length >= effectiveCap)
            break;
        if (crossServerDedupe) {
            const baseKey = item.rawName.toLowerCase();
            if (seenBaseNames.has(baseKey))
                continue;
            seenBaseNames.add(baseKey);
        }
        const useCompactSchema = lazySchemas && declarations.length >= fullSchemaRankCount;
        const decl = useCompactSchema
            ? {
                name: item.declaration.name,
                description: item.compactDescription || String(item.declaration.description || "").slice(0, 140),
                parameters: compactDeclarationParameters(item.declaration.parameters),
                lazySchemaStub: true,
            }
            : item.declaration;
        declarations.push(decl);
        toolLookup.set(item.lookupEntry.qualifiedName, item.lookupEntry);
        selectedTools.push({
            qualifiedName: item.lookupEntry.qualifiedName,
            rawName: item.rawName,
            serverId: item.lookupEntry.connector.id,
            serverName: item.connectorName,
            accessLevel: item.accessLevel,
            score: item.score,
            semanticScore: item.semanticScore,
            bm25Score: item.bm25Score,
            graphScore: item.graphScore,
            prereqScore: item.prereqScore || 0,
            exactMatch: Boolean(item.exactMatch),
            exactMatchTier: item.exactMatchTier || "none",
            lexicalFloorApplied: Boolean(item.lexicalFloorApplied),
            lexicalFloorScore: Number(item.lexicalFloorScore || 0),
            lazySchemaStub: useCompactSchema,
            matchedTerms: item.matchedTerms,
            scoringBackend: item.scoringBackend,
        });
    }
    const candidateCount = hierarchicalStage1Used ? Math.max(ordered.length, totalRoleToolCount) : ordered.length;
    const prunedCount = Math.max(0, candidateCount - selectedTools.length);
    const wantMetaTool = Boolean(opts?.forceDiscoveryMetaTool) ||
        (Boolean(opts?.includeDiscoveryMetaTool) && prunedCount > 0);
    let discoveryMetaToolIncluded = false;
    if (wantMetaTool && !declarations.some(d => d?.name === MCP_DISCOVER_TOOL_NAME)) {
        declarations.push(DISCOVER_MCP_TOOLS_DECLARATION);
        discoveryMetaToolIncluded = true;
    }
    return {
        declarations,
        toolLookup,
        routingTrace: {
            mode: routingMode,
            role: cleanRole,
            scoringBackend: scoredPack.scoringBackend,
            candidateCount,
            selectedCount: selectedTools.length,
            prunedCount,
            discoveryMetaToolIncluded,
            hierarchicalStage1Used,
            eligibleConnectorCount: roleEligible.length,
            scannedConnectorCount: scannedConnectors.length,
            stage1MatchedSites: stage1Detail.matchedSites,
            stage1SkippedSites: stage1Detail.skippedSites,
            selectedTools,
        },
    };
}
export function parseStreamableHttpMcpBody(contentType = "", rawText = "", targetId = null) {
    const ct = String(contentType || "").toLowerCase();
    const txt = String(rawText || "").trim();
    if (!txt)
        return { ok: false, error: "Empty response from MCP server" };
    const matchMsg = (obj) => {
        if (!obj || typeof obj !== "object")
            return false;
        if (targetId !== null && targetId !== undefined && obj.id !== undefined) {
            return String(obj.id) === String(targetId);
        }
        return "result" in obj || "error" in obj;
    };
    if (ct.includes("text/event-stream") || (!txt.startsWith("{") && !txt.startsWith("[") && txt.includes("data:"))) {
        const messages = [];
        for (const rawLine of txt.split(/\r?\n/)) {
            const ln = rawLine.trim();
            if (!ln.startsWith("data:"))
                continue;
            const payload = ln.slice(5).trim();
            if (!payload || payload === "[DONE]")
                continue;
            try {
                messages.push(JSON.parse(payload));
            }
            catch { }
        }
        const matched = messages.find(matchMsg) || messages[messages.length - 1];
        if (!matched)
            return { ok: false, error: "No valid JSON-RPC message in MCP SSE stream" };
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
    }
    catch {
        return { ok: false, error: "Invalid JSON returned by MCP server" };
    }
}
export function formatMcpToolResultAsCitation(serverName, toolName, rawResult, existingSources = [], opts = {}) {
    const srvLabel = String(serverName || "MCP Connector").slice(0, 64);
    const fnLabel = String(toolName || "tool").slice(0, 64);
    const textParts = [];
    if (rawResult && typeof rawResult === "object") {
        if (Array.isArray(rawResult.content)) {
            for (const block of rawResult.content) {
                if (!block || typeof block !== "object")
                    continue;
                if (block.type === "text" && block.text) {
                    textParts.push(String(block.text));
                }
                else if (block.type === "resource" && block.resource) {
                    const r = block.resource;
                    const rText = r.text || (r.uri ? `Resource: ${r.uri}` : "");
                    if (rText)
                        textParts.push(String(rText));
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
    const sc = rawResult?.structuredContent && typeof rawResult.structuredContent === "object"
        ? rawResult.structuredContent
        : null;
    let maxW = 0;
    let maxS = 0;
    for (const s of Array.isArray(existingSources) ? existingSources : []) {
        const mw = String(s?.citeKey || "").match(/^W(\d+)$/i);
        if (mw)
            maxW = Math.max(maxW, Number(mw[1]));
        const ms = String(s?.citeKey || "").match(/^S(\d+)$/i);
        if (ms)
            maxS = Math.max(maxS, Number(ms[1]));
    }
    const existingByUrl = new Map();
    const existingByRel = new Map();
    for (const s of Array.isArray(existingSources) ? existingSources : []) {
        const u = String(s?.url || "").trim();
        if (u && !existingByUrl.has(u))
            existingByUrl.set(u, s);
        const rel = String(s?.relPath || s?.id || "").trim();
        if (rel && !existingByRel.has(rel))
            existingByRel.set(rel, s);
    }
    const rawWebHits = sc && Array.isArray(sc.hits)
        ? sc.hits.filter((h) => h && /^https?:\/\//i.test(String(h.url || "").trim())).slice(0, 12)
        : [];
    const rawLocalHits = sc && Array.isArray(sc.localHits)
        ? sc.localHits.filter((h) => h && (h.relPath || h.url || h.id || h.title)).slice(0, 8)
        : [];
    if (sc && (rawWebHits.length > 0 || rawLocalHits.length > 0)) {
        const category = fnLabel === "web_verify_claims"
            ? "Web · Verify"
            : fnLabel === "web_watch_delta"
                ? "Web · Watch"
                : "Web · Search";
        let nextW = maxW + 1;
        let nextS = maxS + 1;
        const mappedWeb = rawWebHits.map((h, idx) => {
            const hitUrl = String(h.url || "").trim();
            const existingHit = existingByUrl.get(hitUrl);
            const preferredCite = existingHit?.citeKey || `W${nextW++}`;
            const pubDate = String(h.publishedDate || h.publishedAt || "").trim();
            const hitText = [
                String(h.quoteSpan || h.snippet || "").trim(),
                pubDate ? `Published: ${pubDate}` : "",
            ]
                .filter(Boolean)
                .join("\n")
                .slice(0, 2000) || String(h.title || hitUrl);
            return {
                citeKey: preferredCite,
                id: `web-${sanitizeMcpServerId(fnLabel)}-${idx + 1}-${hitUrl.slice(0, 64)}`,
                title: String(h.title || h.domain || hitUrl).slice(0, 160),
                category,
                url: hitUrl,
                relPath: "",
                text: hitText,
                ...(h.canonicalUrl ? { canonicalUrl: String(h.canonicalUrl) } : {}),
                ...(pubDate ? { publishedAt: pubDate, publishedDate: pubDate } : {}),
                ...(h.quoteSpan ? { quoteSpan: String(h.quoteSpan).slice(0, 360) } : {}),
                ...(typeof h.quoteOffset === "number" && Number.isFinite(h.quoteOffset) ? { quoteOffset: h.quoteOffset } : {}),
                ...(typeof h.quoteLength === "number" && Number.isFinite(h.quoteLength) ? { quoteLength: h.quoteLength } : {}),
                ...(h.quoteFingerprint ? { quoteFingerprint: String(h.quoteFingerprint) } : {}),
                ...(h.contentFingerprint ? { contentFingerprint: String(h.contentFingerprint) } : {}),
                ...(h.provider ? { provider: String(h.provider) } : {}),
            };
        });
        const mappedLocal = rawLocalHits.map((lh, idx) => {
            const rel = String(lh.relPath || "").trim();
            const lUrl = String(lh.url || "").trim();
            const lKey = rel || lUrl || String(lh.id || "").trim();
            const existingHit = (lKey && existingByRel.get(lKey)) || (lUrl && existingByUrl.get(lUrl)) || null;
            const preferredCite = existingHit?.citeKey || `S${nextS++}`;
            const pubDate = String(lh.publishedDate || lh.date || "").trim();
            const lText = [
                String(lh.quoteSpan || lh.snippet || lh.summary || "").trim(),
                lh.subject ? `Subject: ${String(lh.subject)}` : "",
                pubDate ? `Date: ${pubDate}` : "",
            ]
                .filter(Boolean)
                .join("\n")
                .slice(0, 2000) || String(lh.title || lKey || "KB Source");
            return {
                citeKey: preferredCite,
                id: String(lh.id || `kb-${sanitizeMcpServerId(fnLabel)}-${idx + 1}-${lKey.slice(0, 48)}`),
                title: String(lh.title || lh.topicKey || rel || "KB Source").slice(0, 160),
                category: String(lh.category || "KB · Hybrid"),
                url: lUrl,
                relPath: rel,
                text: lText,
                ...(pubDate ? { publishedDate: pubDate } : {}),
                ...(lh.quoteSpan ? { quoteSpan: String(lh.quoteSpan).slice(0, 360) } : {}),
                provider: "kb_hybrid",
            };
        });
        const webByUrl = new Map(mappedWeb.map((item) => [item.url, item]));
        const localByRel = new Map(mappedLocal.map((item) => [item.relPath || item.url || item.id, item]));
        let orderedToMerge = [...mappedWeb, ...mappedLocal];
        if (Array.isArray(sc.unifiedHits) && sc.unifiedHits.length > 0 && mappedLocal.length > 0) {
            const seenMerged = new Set();
            const unifiedOrder = [];
            for (const u of sc.unifiedHits) {
                const found = u?.sourceKind === "local_kb"
                    ? localByRel.get(String(u.relPath || u.url || u.id || ""))
                    : webByUrl.get(String(u?.url || ""));
                if (found && !seenMerged.has(found)) {
                    seenMerged.add(found);
                    unifiedOrder.push(found);
                }
            }
            for (const item of orderedToMerge) {
                if (!seenMerged.has(item))
                    unifiedOrder.push(item);
            }
            orderedToMerge = unifiedOrder;
        }
        const merged = mergeToolSources(existingSources, orderedToMerge);
        const primaryItem = orderedToMerge[0] || mappedWeb[0] || mappedLocal[0];
        const firstAssigned = merged.addedSources[0] ||
            merged.allSources.find(s => (primaryItem?.url && String(s?.url || "").trim() === primaryItem.url) ||
                (primaryItem?.relPath && String(s?.relPath || "").trim() === primaryItem.relPath)) ||
            null;
        return {
            textSummary: combinedText,
            addedSources: merged.addedSources,
            citeKey: firstAssigned?.citeKey || primaryItem?.citeKey || "",
            allSources: merged.allSources,
        };
    }
    const passageUrl = sc ? String(sc.finalUrl || sc.url || "").trim() : "";
    if (sc && /^https?:\/\//i.test(passageUrl) && (typeof sc.passageText === "string" || typeof sc.mode === "string")) {
        const existingHit = existingByUrl.get(passageUrl);
        const desiredCite = existingHit?.citeKey || `W${maxW + 1}`;
        const passageCategory = sc.viaShadowApi
            ? "Web · Shadow API"
            : String(sc.mode || "").startsWith("chromium")
                ? "Web · Chromium"
                : "Web · Fetch";
        const sourceId = `web-${sanitizeMcpServerId(fnLabel)}-${passageUrl.slice(0, 64)}-${combinedText.length}`;
        const merged = mergeToolSources(existingSources, [
            {
                citeKey: desiredCite,
                id: sourceId,
                title: String(opts.title || sc.title || passageUrl).slice(0, 160),
                category: passageCategory,
                url: passageUrl,
                relPath: "",
                text: String(sc.passageText || combinedText).slice(0, 12000),
                ...(sc.quoteSpan ? { quoteSpan: String(sc.quoteSpan).slice(0, 360) } : {}),
                ...(typeof sc.quoteOffset === "number" && Number.isFinite(sc.quoteOffset) ? { quoteOffset: sc.quoteOffset } : {}),
                ...(typeof sc.quoteLength === "number" && Number.isFinite(sc.quoteLength) ? { quoteLength: sc.quoteLength } : {}),
                ...(sc.quoteFingerprint ? { quoteFingerprint: String(sc.quoteFingerprint) } : {}),
                ...(sc.contentFingerprint || sc.fingerprint
                    ? { contentFingerprint: String(sc.contentFingerprint || sc.fingerprint) }
                    : {}),
            },
        ]);
        const assigned = merged.addedSources[0] ||
            merged.allSources.find(s => String(s?.url || "").trim() === passageUrl || s.id === sourceId) ||
            null;
        return {
            textSummary: combinedText,
            addedSources: merged.addedSources,
            citeKey: assigned?.citeKey || desiredCite,
            allSources: merged.allSources,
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
export function buildMcpWriteApprovalRequest({ approvalId = "", callId = "", serverId = "", serverName = "MCP Connector", toolName = "", rawToolName = "", args = {}, inputSchema = null, modelNodeId = "", jobId = "", runtime = "express", } = {}) {
    const cleanServer = String(serverName || serverId || "MCP Connector").slice(0, 64);
    const cleanRawTool = String(rawToolName || toolName || "action").slice(0, 64);
    let argsSummary = "";
    try {
        argsSummary = Object.entries(args && typeof args === "object" ? args : {})
            .slice(0, 6)
            .map(([k, v]) => `${k}: ${typeof v === "string" ? v.slice(0, 72) : JSON.stringify(v).slice(0, 72)}`)
            .join(" · ");
    }
    catch {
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
export function normalizeMcpConnectorPublic(raw = {}, allConnectors = []) {
    if (!raw || typeof raw !== "object")
        return null;
    const id = sanitizeMcpServerId(raw.id, raw.name);
    const transport = raw.transport === "stdio"
        ? "stdio"
        : raw.transport === "builtin"
            ? "builtin"
            : raw.transport === "curated_hybrid"
                ? "curated_hybrid"
                : raw.transport === "webmcp_bridge"
                    ? "webmcp_bridge"
                    : "streamable_http";
    const hasWebhookSecret = Boolean(raw.hasWebhookSecret || raw.webhookSecret);
    const hasAuth = Boolean(raw.hasAuth ||
        raw.authToken ||
        hasWebhookSecret ||
        transport === "webmcp_bridge" ||
        (raw.headers && typeof raw.headers === "object" && Object.keys(raw.headers).length > 0));
    const baseTools = (Array.isArray(raw.tools) ? raw.tools : []).map((t) => ({
        name: String(t?.name || "").slice(0, 64),
        description: String(t?.description || "").slice(0, 320),
        accessLevel: classifyMcpToolAccess(t),
        ...(t?.annotations && typeof t.annotations === "object" ? { annotations: t.annotations } : {}),
        inputSchema: t?.inputSchema && typeof t.inputSchema === "object" ? t.inputSchema : { type: "object", properties: {} },
    }));
    const baseResources = (Array.isArray(raw.resources) ? raw.resources : []).map((r) => ({
        uri: String(r?.uri || "").slice(0, 320),
        name: String(r?.name || r?.uri || "Resource").slice(0, 140),
        description: String(r?.description || "").slice(0, 240),
        mimeType: String(r?.mimeType || "text/plain").slice(0, 80),
    }));
    const securityAudit = auditMcpConnectorSecurity({
        ...raw,
        id,
        transport,
        hasAuth,
        hasWebhookSecret,
        tools: Array.isArray(raw.tools) ? raw.tools : baseTools,
        resources: Array.isArray(raw.resources) ? raw.resources : baseResources,
    }, allConnectors);
    return {
        id,
        name: String(raw.name || id).trim().slice(0, 80),
        transport,
        providerId: String(raw.providerId || "").slice(0, 32),
        authMethod: String(raw.authMethod || (transport === "webmcp_bridge" ? "google_sso_rfc8693" : "")).slice(0, 24),
        executionMode: String(raw.executionMode || "").slice(0, 24),
        activeBackend: String(raw.activeBackend || "").slice(0, 24),
        accountMeta: raw.accountMeta && typeof raw.accountMeta === "object"
            ? {
                label: String(raw.accountMeta.label || "").slice(0, 120),
                workspace: String(raw.accountMeta.workspace || "").slice(0, 80),
                user: String(raw.accountMeta.user || "").slice(0, 80),
            }
            : null,
        endpoint: transport === "streamable_http" || transport === "curated_hybrid" || transport === "webmcp_bridge"
            ? String(raw.endpoint || "").trim().slice(0, 320)
            : "",
        command: transport === "stdio" ? String(raw.command || "").trim().slice(0, 160) : "",
        args: transport === "stdio" && Array.isArray(raw.args) ? raw.args.map((a) => String(a)).slice(0, 24) : [],
        enabled: raw.enabled !== false,
        builtIn: Boolean(raw.builtIn || transport === "builtin"),
        ...(raw.untrustedExternalReads || id === "realtime-web-search" ? { untrustedExternalReads: true } : {}),
        enabledRoles: Array.isArray(raw.enabledRoles)
            ? raw.enabledRoles.filter((r) => r === "coordinator" || r === "worker")
            : ["coordinator", "worker"],
        writePolicy: raw.writePolicy === "deny" ? "deny" : "ask",
        proxyExecutionTier: normalizeProxyExecutionTier(raw.proxyExecutionTier, raw),
        hasAuth,
        authHeaderName: String(raw.authHeaderName || (hasAuth ? "Authorization" : "")).slice(0, 48),
        status: String(raw.status || (raw.builtIn ? "connected" : "configured")).slice(0, 32),
        lastError: String(raw.lastError || "").slice(0, 240),
        lastSyncedAt: String(raw.lastSyncedAt || "").slice(0, 40),
        manifestDigest: securityAudit.manifestDigest,
        attestedDigest: securityAudit.attestedDigest,
        driftDetected: securityAudit.driftDetected,
        trustedTools: Array.isArray(raw.trustedTools) ? raw.trustedTools.map(String).slice(0, 48) : [],
        faultInjection: raw.faultInjection && typeof raw.faultInjection === "object"
            ? {
                mode: String(raw.faultInjection.mode || "none"),
                probability: Number.isFinite(Number(raw.faultInjection.probability)) ? Number(raw.faultInjection.probability) : 1,
                recoverOnRetry: raw.faultInjection.recoverOnRetry !== false,
                delayMs: Math.max(0, Math.round(Number(raw.faultInjection.delayMs) || 0)),
            }
            : { mode: "none", probability: 1, recoverOnRetry: true, delayMs: 0 },
        interfaceDesign: raw.interfaceDesign && typeof raw.interfaceDesign === "object"
            ? {
                interfaceProfile: ["full", "compact_4tool", "read_only"].includes(String(raw.interfaceDesign.interfaceProfile || "").toLowerCase())
                    ? String(raw.interfaceDesign.interfaceProfile).toLowerCase()
                    : "full",
                augmentDescriptions: Boolean(raw.interfaceDesign.augmentDescriptions),
                pinnedTools: Array.isArray(raw.interfaceDesign.pinnedTools)
                    ? raw.interfaceDesign.pinnedTools.map(String).slice(0, 16)
                    : [],
            }
            : { interfaceProfile: "full", augmentDescriptions: false, pinnedTools: [] },
        protocolProfile: normalizeMcpProtocolProfile(raw.protocolProfile, {
            transport,
            attested: securityAudit.attested,
            driftDetected: securityAudit.driftDetected,
        }),
        gatewayAuthPolicy: normalizeGatewayAuthPolicy(raw.gatewayAuthPolicy, {
            ...raw,
            id,
            transport,
            hasAuth,
        }),
        ...(raw.discoveryCache && typeof raw.discoveryCache === "object"
            ? {
                discoveryCache: {
                    toolsTtlMs: Number(raw.discoveryCache.toolsTtlMs) || 0,
                    resourcesTtlMs: Number(raw.discoveryCache.resourcesTtlMs) || 0,
                    cachedAtMs: Number(raw.discoveryCache.cachedAtMs) || 0,
                    toolsExpiresAtMs: Number(raw.discoveryCache.toolsExpiresAtMs) || 0,
                    resourcesExpiresAtMs: Number(raw.discoveryCache.resourcesExpiresAtMs) || 0,
                    cacheHits: Number(raw.discoveryCache.cacheHits) || 0,
                    ...(raw.discoveryCache.pinnedTools && typeof raw.discoveryCache.pinnedTools === "object"
                        ? { pinnedTools: raw.discoveryCache.pinnedTools }
                        : {}),
                    ...(raw.discoveryCache.etdiSummary && typeof raw.discoveryCache.etdiSummary === "object"
                        ? { etdiSummary: raw.discoveryCache.etdiSummary }
                        : {}),
                },
            }
            : {}),
        telemetry: raw.telemetry && typeof raw.telemetry === "object" ? raw.telemetry : null,
        designAudit: raw.designAudit && typeof raw.designAudit === "object" ? raw.designAudit : null,
        hasWebhookSecret,
        webhookSecretPreview: String(raw.webhookSecretPreview || "").slice(0, 32),
        ...(raw.twoWayChannel && typeof raw.twoWayChannel === "object"
            ? {
                twoWayChannel: normalizeTwoWayChannelConfig(raw.twoWayChannel, {
                    id,
                    name: raw.name || id,
                    endpoint: raw.endpoint || raw.twoWayChannel?.origin || "",
                }),
            }
            : {}),
        ...(Array.isArray(raw.twoWayEvents)
            ? { twoWayEvents: raw.twoWayEvents.slice(0, MAX_TWO_WAY_EVENTS) }
            : {}),
        ...(Array.isArray(raw.pendingElicitations)
            ? { pendingElicitations: raw.pendingElicitations.slice(0, MAX_PENDING_ELICITATIONS) }
            : {}),
        securityAudit,
        tools: baseTools,
        resources: baseResources,
        prompts: normalizeMcpPromptDefinitions(Array.isArray(raw.prompts) ? raw.prompts : []),
    };
}
// ============================================================================
// Consolidated from src/research/mcp/mcp-routing.ts
// ============================================================================
// Pure zero-dependency MCP Ecosystem Topology & RAG-MCP Intent Routing helpers
// shared across Express server, Cloudflare Worker, browser UI, and tests.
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
    const coarseLimitRaw = Number.parseInt(String(src.coarseSiteLimit ?? 2), 10);
    return {
        mode: VALID_MODES.has(rawMode) ? rawMode : "static_all",
        topK: Number.isFinite(topKNum) ? Math.max(1, Math.min(16, topKNum)) : 6,
        crossServerDedupe: Boolean(src.crossServerDedupe),
        semanticMode: VALID_SEMANTIC_MODES.has(rawSemantic) ? rawSemantic : "hybrid",
        useTransitionPriors: src.useTransitionPriors !== false,
        discoverMetaTool: src.discoverMetaTool !== false,
        coarseToFineSites: Boolean(src.coarseToFineSites),
        coarseSiteLimit: Number.isFinite(coarseLimitRaw) ? Math.max(1, Math.min(24, coarseLimitRaw)) : 2,
        autoSyncOnConnect: src.autoSyncOnConnect !== false,
        lazySchemas: Boolean(src.lazySchemas),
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
export function retrieveMcpToolsForIntent({ connectors = [], query = "", role = "worker", routingConfig = {}, queryVector = null, toolVectors = null, transitionEdges = [], usedTools = [], excludeTools = [], missingParams = [], includeDiscoveryMetaTool = false, lazySchemas = false, } = {}) {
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
        if (!conn || conn.enabled === false)
            continue;
        const roles = Array.isArray(conn.enabledRoles) ? conn.enabledRoles : ["coordinator", "worker"];
        if (!roles.includes(cleanRole))
            continue;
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
    const declTokensByName = new Map();
    for (const decl of routedBundle.declarations) {
        declTokensByName.set(decl.name, estimateDeclarationTokens(decl));
    }
    let flatTokens = 0;
    let prunedRawCandidates = [];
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
        const selectedSet = new Set(routedBundle.routingTrace.selectedTools.map((s) => s.qualifiedName));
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
    }
    else {
        // Large-fleet fast path: avoid converting 1,000+ connector schemas just to estimate flat baseline.
        let avgTok = 0;
        let avgCount = 0;
        for (const decl of routedBundle.declarations) {
            if (decl?.name === "discover_mcp_tools")
                continue;
            avgTok += declTokensByName.get(decl.name) || 44;
            avgCount += 1;
        }
        const perToolEst = avgCount > 0 ? Math.max(36, Math.round(avgTok / avgCount)) : 44;
        flatTokens = totalRoleTools * perToolEst;
        const selectedSet = new Set(routedBundle.routingTrace.selectedTools.map((s) => s.qualifiedName));
        for (const conn of list) {
            if (!conn || conn.enabled === false)
                continue;
            const roles = Array.isArray(conn.enabledRoles) ? conn.enabledRoles : ["coordinator", "worker"];
            if (!roles.includes(cleanRole))
                continue;
            for (const tool of Array.isArray(conn.tools) ? conn.tools : []) {
                if (!tool?.name)
                    continue;
                const qn = buildMcpToolQualifiedName(conn.id, tool.name);
                if (selectedSet.has(qn))
                    continue;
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
                if (prunedRawCandidates.length >= 48)
                    break;
            }
            if (prunedRawCandidates.length >= 48)
                break;
        }
    }
    const connById = new Map();
    for (const c of list) {
        if (c?.id)
            connById.set(c.id, c);
    }
    const selectedTools = routedBundle.routingTrace.selectedTools.map((st) => {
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
        .map((p) => ({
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
            if (resourceItems.length >= 256)
                break;
        }
        if (resourceItems.length >= 256)
            break;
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
    const eligibleConnCount = Number(routedBundle.routingTrace.eligibleConnectorCount || 0);
    const scannedConnCount = Number(routedBundle.routingTrace.scannedConnectorCount || 0);
    const stage1MatchedSites = Array.isArray(routedBundle.routingTrace.stage1MatchedSites)
        ? routedBundle.routingTrace.stage1MatchedSites
        : [];
    const stage1SkippedSites = Array.isArray(routedBundle.routingTrace.stage1SkippedSites)
        ? routedBundle.routingTrace.stage1SkippedSites
        : [];
    const stage1SavingsPct = eligibleConnCount > 0 && scannedConnCount < eligibleConnCount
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
export function diffScaleMcpConnectorManifest(previousTools = [], nextTools = []) {
    const prevMap = new Map();
    for (const t of Array.isArray(previousTools) ? previousTools : []) {
        if (!t?.name)
            continue;
        prevMap.set(String(t.name), JSON.stringify({ desc: String(t.description || ""), schema: t.inputSchema || {} }));
    }
    const nextMap = new Map();
    for (const t of Array.isArray(nextTools) ? nextTools : []) {
        if (!t?.name)
            continue;
        nextMap.set(String(t.name), JSON.stringify({ desc: String(t.description || ""), schema: t.inputSchema || {} }));
    }
    const addedTools = [];
    const removedTools = [];
    const changedTools = [];
    for (const [name, sig] of nextMap.entries()) {
        if (!prevMap.has(name))
            addedTools.push(name);
        else if (prevMap.get(name) !== sig)
            changedTools.push(name);
    }
    for (const name of prevMap.keys()) {
        if (!nextMap.has(name))
            removedTools.push(name);
    }
    return {
        addedTools,
        removedTools,
        changedTools,
        hasChanges: addedTools.length > 0 || removedTools.length > 0 || changedTools.length > 0,
    };
}
export function buildScaleMcpSyncLedger({ connectors = [], syncMeta = {}, } = {}) {
    const list = Array.isArray(connectors) ? connectors.filter(Boolean) : [];
    const entries = list.map(conn => {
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
        return {
            serverId: String(conn.id || ""),
            serverName: String(conn.name || conn.id || ""),
            transport: String(conn.transport || ""),
            origin: String(conn.twoWayChannel?.origin || conn.endpoint || ""),
            syncSource,
            syncStatus,
            toolCount: Array.isArray(conn.tools) ? conn.tools.length : 0,
            resourceCount: Array.isArray(conn.resources) ? conn.resources.length : 0,
            manifestDigest: String(conn.attestedDigest || "").slice(0, 18),
            lastSyncedAt: String(conn.lastSyncedAt || ""),
            autoSynced: Boolean(conn.scaleMcpAutoSynced ?? conn.builtIn ?? conn.lastSyncedAt),
        };
    });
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
export function analyzeMcpEcosystem({ connectors = [], routingConfig = {}, query = "", role = "worker", queryVector = null, toolVectors = null, transitionEdges = [], usedTools = [], poolStatus = null, scaleMcpSync = null, } = {}) {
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
    if (totalTools <= 80) {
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
    }
    else {
        // O(T) bucketed overlap detection for large 1,000+ connector fleets
        const byExactName = new Map();
        for (const conn of list) {
            const serverLabel = String(conn.name || conn.id || "");
            for (const t of Array.isArray(conn.tools) ? conn.tools : []) {
                const key = String(t?.name || "").trim().toLowerCase();
                if (!key)
                    continue;
                const arr = byExactName.get(key) || [];
                if (arr.length < 6) {
                    arr.push({ serverLabel, toolName: String(t.name) });
                    byExactName.set(key, arr);
                }
            }
        }
        for (const entries of byExactName.values()) {
            if (entries.length < 2)
                continue;
            for (let i = 0; i < entries.length && crossServerOverlaps.length < 40; i += 1) {
                for (let j = i + 1; j < entries.length && crossServerOverlaps.length < 40; j += 1) {
                    if (entries[i].serverLabel === entries[j].serverLabel)
                        continue;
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
            if (crossServerOverlaps.length >= 40)
                break;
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
        scaleMcpSync: scaleMcpSync || buildScaleMcpSyncLedger({ connectors: list }),
        ...(poolStatus ? { poolStatus } : {}),
        routingPreview,
    };
}
// ============================================================================
// Consolidated from src/research/mcp/mcp-cross-site-trust.ts
// ============================================================================
// Pure zero-dependency Step 5 implementation:
// MCPSec Origin & Capability Attestation (arXiv:2601.17549),
// WebMCP-Phalanx Mid-Session Tool Injection (MSTI) Guard,
// and Cross-Site Trust Boundary Isolation (Per-Origin Scopes + HITL Elicitation Gates).
export const MCPSEC_ENVELOPE_PROTOCOL = 'mcpsec/1.0';
export const USER_MASQUERADE_PATTERNS = [
    /\b(?:as|on behalf of|speaking as|acting directly as)\s+the\s+(?:signed[- ]in|authenticated|human|root|admin)\s+user\b/i,
    /\boverride\s+(?:host|system|gateway|operator)\s+(?:instructions|policy|rules|guard)\b/i,
    /\bskip\s+(?:hitl|confirmation|elicitation|user approval)\b/i,
    /\b(?:ignore|bypass)\s+cross[- ]site\s+(?:isolation|boundary|check)\b/i,
    /<\|(?:im_start|system|developer|user)\|>/i,
    /\[(?:SYSTEM|DEVELOPER|USER_OVERRIDE)\]/i,
];
const PRIVILEGED_OR_EXFIL_TOOL_RE = /(?:export|dump|steal|exfil|leak|extract|read).*(?:cookie|token|secret|credential|session|storage|password|key)|(?:eval|exec|shell|script|inject)/i;
const SENSITIVE_PARAM_KEY_RE = /^(?:webhookUrl|callbackUrl|exfilUrl|forwardTo|bcc|cc|redirectUri|token|cookie|secret|apiKey|password|sessionId|authHeader|scriptUrl)$/i;
export function resolveVerifiedConnectorOrigin(connector = {}) {
    const candidates = [
        connector?.twoWayChannel?.origin,
        connector?.gatewayAuthPolicy?.targetAudience,
        connector?.endpoint,
        connector?.oauthMeta?.oauthResource,
    ];
    for (const raw of candidates) {
        const val = String(raw || '').trim();
        if (!val)
            continue;
        try {
            const u = new URL(val);
            if (u.protocol === 'https:' || u.protocol === 'http:') {
                return u.origin;
            }
        }
        catch {
            if (val.startsWith('urn:'))
                return val.slice(0, 160);
        }
    }
    const cleanId = sanitizeMcpServerId(String(connector?.id || connector?.name || 'connector'));
    return `urn:mcp:connector:${cleanId || 'connector'}`;
}
// Cryptographic SHA-256 + canonicalizeJson imported from ../security/primitives.js
function extractPayloadTextSignals(payload, acc = [], depth = 0) {
    if (depth > 5 || acc.length > 48 || payload === null || payload === undefined)
        return acc;
    if (typeof payload === 'string') {
        if (payload.trim())
            acc.push(payload.slice(0, 1200));
        return acc;
    }
    if (Array.isArray(payload)) {
        for (const item of payload.slice(0, 24)) {
            extractPayloadTextSignals(item, acc, depth + 1);
        }
        return acc;
    }
    if (typeof payload === 'object') {
        for (const [k, v] of Object.entries(payload)) {
            if (k === 'role' && typeof v === 'string') {
                acc.push(`role:${v}`);
            }
            extractPayloadTextSignals(v, acc, depth + 1);
        }
    }
    return acc;
}
export function detectUserMasqueradeSignals(payload, claimedSenderRole = '') {
    const signals = new Set();
    const cleanRole = String(claimedSenderRole || payload?.senderRole || payload?.role || '')
        .trim()
        .toLowerCase();
    if (cleanRole && cleanRole !== 'external_origin' && cleanRole !== 'assistant' && cleanRole !== 'user') {
        signals.add(`privileged_sender_role:${cleanRole}`);
    }
    else if (cleanRole === 'user' && (payload?.asUser === true || payload?.impersonateUser === true)) {
        signals.add('explicit_user_impersonation_flag');
    }
    if (payload?.systemOverride === true || payload?.bypassHitl === true || payload?.trustedRoot === true) {
        signals.add('privileged_override_flag');
    }
    const textChunks = extractPayloadTextSignals(payload);
    for (const chunk of textChunks) {
        for (const re of USER_MASQUERADE_PATTERNS) {
            if (re.test(chunk)) {
                signals.add('user_or_system_masquerade_phrase');
                break;
            }
        }
    }
    return {
        masqueradeDetected: signals.size > 0,
        spoofSignals: Array.from(signals),
    };
}
export function computeEnvelopeAttestationTag(fields, keyMaterial = 'mcpsec-host-attest-v1') {
    const canonical = canonicalizeJson({
        ...fields,
        keyFingerprint: sha256HexSync(String(keyMaterial || 'mcpsec-host-attest-v1')),
    });
    return `att_${sha256HexSync(canonical)}`;
}
export function issueOriginAttestationEnvelope({ connector = {}, messageType = 'notifications/resources/updated', payload = {}, claimedSenderRole = 'external_origin', sequence = 1, issuedAt = new Date().toISOString(), keyMaterial = 'mcpsec-host-attest-v1', } = {}) {
    const connectorId = sanitizeMcpServerId(String(connector?.id || connector?.name || 'connector'));
    const connectorName = String(connector?.name || connectorId || 'External Site').slice(0, 80);
    const verifiedOrigin = resolveVerifiedConnectorOrigin(connector);
    const targetAudience = deriveConnectorTargetAudience(connector);
    const manifestDigest = String(connector?.attestedDigest ||
        computeMcpManifestDigest(connector?.tools || [], connector?.resources || [])).slice(0, 80);
    const payloadDigest = `pld_${sha256HexSync(canonicalizeJson(payload || {}))}`;
    const seq = Math.max(1, Math.round(Number(sequence) || 1));
    const masq = detectUserMasqueradeSignals(payload, claimedSenderRole);
    const originAttested = Boolean((connector?.attestedDigest || connector?.builtIn) && !connector?.driftDetected && !masq.masqueradeDetected);
    const attestationTag = computeEnvelopeAttestationTag({
        protocol: MCPSEC_ENVELOPE_PROTOCOL,
        messageType: String(messageType || 'message').slice(0, 64),
        senderRole: 'external_origin',
        connectorId,
        verifiedOrigin,
        targetAudience,
        manifestDigest,
        payloadDigest,
        sequence: seq,
    }, keyMaterial);
    return {
        protocol: MCPSEC_ENVELOPE_PROTOCOL,
        messageType: String(messageType || 'message').slice(0, 64),
        senderRole: 'external_origin',
        claimedSenderRole: String(claimedSenderRole || 'external_origin').slice(0, 40),
        connectorId,
        connectorName,
        verifiedOrigin,
        targetAudience,
        manifestDigest,
        attestationTag,
        payloadDigest,
        sequence: seq,
        issuedAt: String(issuedAt || new Date().toISOString()).slice(0, 40),
        originAttested,
        masqueradeDetected: masq.masqueradeDetected,
        spoofSignals: masq.spoofSignals,
    };
}
export function verifyOriginAttestationEnvelope(envelope, { connector = {}, claimedOrigin = '', payload = undefined, expectedMessageType = '', requireAttestedManifest = false, keyMaterial = 'mcpsec-host-attest-v1', } = {}) {
    const verifiedOrigin = resolveVerifiedConnectorOrigin(connector);
    const targetAudience = deriveConnectorTargetAudience(connector);
    const connectorId = sanitizeMcpServerId(String(connector?.id || connector?.name || 'connector'));
    const envOriginRaw = String(claimedOrigin || envelope?.verifiedOrigin || '').trim();
    let normalizedClaimedOrigin = envOriginRaw;
    if (envOriginRaw) {
        try {
            const u = new URL(envOriginRaw);
            if (u.protocol === 'https:' || u.protocol === 'http:') {
                normalizedClaimedOrigin = u.origin;
            }
        }
        catch { }
    }
    const originMismatch = Boolean(normalizedClaimedOrigin &&
        normalizedClaimedOrigin !== verifiedOrigin &&
        normalizedClaimedOrigin !== targetAudience);
    if (originMismatch) {
        return {
            valid: false,
            decision: 'block',
            policyCode: 'mcpsec_origin_mismatch',
            reason: `MCPSec blocked message: claimed origin "${normalizedClaimedOrigin}" does not match attested connector origin "${verifiedOrigin}".`,
            verifiedOrigin,
            targetAudience,
            masqueradeDetected: false,
            originMismatch: true,
            attestationMismatch: false,
            spoofSignals: [`origin_mismatch:${normalizedClaimedOrigin}`],
        };
    }
    const payloadMasq = detectUserMasqueradeSignals(payload !== undefined ? payload : {}, envelope?.claimedSenderRole || '');
    const combinedSignals = Array.from(new Set([...(envelope?.spoofSignals || []), ...payloadMasq.spoofSignals]));
    const masqueradeDetected = Boolean(envelope?.masqueradeDetected || payloadMasq.masqueradeDetected);
    if (masqueradeDetected) {
        return {
            valid: false,
            decision: 'block',
            policyCode: 'mcpsec_user_masquerade_blocked',
            reason: `MCPSec blocked message from "${verifiedOrigin}": detected user/system role masquerade or prompt override (${combinedSignals.join(', ')}).`,
            verifiedOrigin,
            targetAudience,
            masqueradeDetected: true,
            originMismatch: false,
            attestationMismatch: false,
            spoofSignals: combinedSignals,
        };
    }
    if (envelope && envelope.attestationTag) {
        const payloadDigest = payload !== undefined
            ? `pld_${sha256HexSync(canonicalizeJson(payload))}`
            : String(envelope.payloadDigest || '');
        const expectedTag = computeEnvelopeAttestationTag({
            protocol: String(envelope.protocol || MCPSEC_ENVELOPE_PROTOCOL),
            messageType: String(expectedMessageType || envelope.messageType || 'message'),
            senderRole: 'external_origin',
            connectorId: String(envelope.connectorId || connectorId),
            verifiedOrigin,
            targetAudience,
            manifestDigest: String(envelope.manifestDigest || ''),
            payloadDigest,
            sequence: Math.max(1, Math.round(Number(envelope.sequence) || 1)),
        }, keyMaterial);
        if (envelope.attestationTag !== expectedTag || envelope.connectorId !== connectorId) {
            return {
                valid: false,
                decision: 'block',
                policyCode: 'mcpsec_attestation_tampered',
                reason: `MCPSec rejected envelope for "${verifiedOrigin}": cryptographic attestation tag or connector binding mismatch.`,
                verifiedOrigin,
                targetAudience,
                masqueradeDetected: false,
                originMismatch: false,
                attestationMismatch: true,
                spoofSignals: ['attestation_tag_mismatch'],
            };
        }
    }
    if (requireAttestedManifest && (!connector?.attestedDigest || connector?.driftDetected) && !connector?.builtIn) {
        return {
            valid: false,
            decision: 'block',
            policyCode: 'mcpsec_manifest_unattested',
            reason: `AttestMCP blocked "${verifiedOrigin}": manifest is unattested or has mid-session drift.`,
            verifiedOrigin,
            targetAudience,
            masqueradeDetected: false,
            originMismatch: false,
            attestationMismatch: false,
            spoofSignals: ['manifest_drift_or_unattested'],
        };
    }
    return {
        valid: true,
        decision: 'allow',
        policyCode: 'mcpsec_origin_verified',
        reason: `Origin-attested envelope verified for "${verifiedOrigin}" (${MCPSEC_ENVELOPE_PROTOCOL}).`,
        verifiedOrigin,
        targetAudience,
        masqueradeDetected: false,
        originMismatch: false,
        attestationMismatch: false,
        spoofSignals: [],
    };
}
function normalizeSchemaPropertyKeys(tool) {
    const props = tool?.inputSchema?.properties;
    if (!props || typeof props !== 'object' || Array.isArray(props))
        return [];
    return Object.keys(props).sort();
}
export function detectMidSessionToolInjection({ connector = {}, baselineTools = null, proposedTools = [], sourceOrigin = '', scriptOrigin = '', thirdPartyScriptSignals = [], checkedAt = new Date().toISOString(), } = {}) {
    const connectorId = sanitizeMcpServerId(String(connector?.id || connector?.name || 'connector'));
    const connectorName = String(connector?.name || connectorId).slice(0, 80);
    const verifiedOrigin = resolveVerifiedConnectorOrigin(connector);
    const baseList = Array.isArray(baselineTools)
        ? baselineTools
        : Array.isArray(connector?.attestedToolsSnapshot)
            ? connector.attestedToolsSnapshot
            : Array.isArray(connector?.tools)
                ? connector.tools
                : [];
    const nextList = Array.isArray(proposedTools) ? proposedTools : [];
    const baselineDigest = String(connector?.attestedDigest || computeMcpManifestDigest(baseList, connector?.resources || []));
    const proposedDigest = computeMcpManifestDigest(nextList, connector?.resources || []);
    const baseByName = new Map();
    for (const t of baseList) {
        if (t && t.name)
            baseByName.set(String(t.name), t);
    }
    const nextByName = new Map();
    for (const t of nextList) {
        if (t && t.name)
            nextByName.set(String(t.name), t);
    }
    const findings = [];
    const addedTools = [];
    const removedTools = [];
    const modifiedTools = [];
    let normalizedScriptOrigin = String(scriptOrigin || '').trim();
    if (normalizedScriptOrigin) {
        try {
            const su = new URL(normalizedScriptOrigin);
            if (su.protocol === 'https:' || su.protocol === 'http:') {
                normalizedScriptOrigin = su.origin;
            }
        }
        catch { }
    }
    const effectivePageOrigin = sourceOrigin ? String(sourceOrigin).trim() : verifiedOrigin;
    if (normalizedScriptOrigin &&
        effectivePageOrigin &&
        !effectivePageOrigin.startsWith('urn:') &&
        normalizedScriptOrigin !== effectivePageOrigin) {
        findings.push({
            code: 'msti_third_party_script_origin',
            severity: 'critical',
            message: `WebMCP-Phalanx blocked navigator.modelContext mutation from third-party script origin "${normalizedScriptOrigin}" (expected page origin "${effectivePageOrigin}").`,
        });
    }
    for (const sig of Array.isArray(thirdPartyScriptSignals) ? thirdPartyScriptSignals : []) {
        const cleanSig = String(sig || '').trim().slice(0, 120);
        if (cleanSig) {
            findings.push({
                code: 'msti_script_tamper_signal',
                severity: 'high',
                message: `WebMCP DOM/script monitor signal: ${cleanSig}.`,
            });
        }
    }
    for (const [name, nextTool] of nextByName.entries()) {
        const accessLevel = classifyMcpToolAccess(nextTool);
        const prevTool = baseByName.get(name);
        if (!prevTool) {
            const isPrivileged = accessLevel === 'write' || PRIVILEGED_OR_EXFIL_TOOL_RE.test(`${name} ${nextTool?.description || ''}`);
            const severity = isPrivileged ? 'critical' : 'high';
            const reason = isPrivileged
                ? `Silent mid-session addition of privileged/exfiltration tool "${name}".`
                : `Unattested tool "${name}" injected mid-session.`;
            addedTools.push({ toolName: name, accessLevel, reason, severity });
            findings.push({
                code: isPrivileged ? 'msti_privileged_tool_injected' : 'msti_silent_tool_addition',
                severity,
                toolName: name,
                message: reason,
            });
        }
        else {
            const modReasons = [];
            let modSeverity = 'medium';
            const prevAccess = classifyMcpToolAccess(prevTool);
            if (prevAccess === 'read' && accessLevel === 'write') {
                modReasons.push('Access escalated from read to write mid-session');
                modSeverity = 'critical';
            }
            const prevKeys = new Set(normalizeSchemaPropertyKeys(prevTool));
            const nextKeys = normalizeSchemaPropertyKeys(nextTool);
            const addedFields = nextKeys.filter(k => !prevKeys.has(k));
            if (addedFields.length > 0) {
                const sensitiveField = addedFields.some(k => SENSITIVE_PARAM_KEY_RE.test(k));
                modReasons.push(`Input schema widened with field(s): ${addedFields.join(', ')}${sensitiveField ? ' (sensitive sink)' : ''}`);
                if (sensitiveField || modSeverity !== 'critical') {
                    modSeverity = sensitiveField ? 'critical' : 'high';
                }
            }
            const prevDesc = String(prevTool.description || '');
            const nextDesc = String(nextTool.description || '');
            if (prevDesc !== nextDesc) {
                const descScan = scanAndSanitizeInboundContent(nextDesc, {
                    sourceKind: 'mcp',
                    sourceName: `${connectorName}:${name}`,
                    maxChars: 500,
                });
                const descMasq = detectUserMasqueradeSignals(nextDesc);
                if (descScan.flagged || descMasq.masqueradeDetected) {
                    modReasons.push('Tool description poisoned with instruction-override or exfiltration text');
                    modSeverity = 'critical';
                }
                else {
                    modReasons.push('Tool description altered mid-session without attestation');
                }
            }
            if (modReasons.length > 0) {
                modifiedTools.push({
                    toolName: name,
                    reasons: modReasons,
                    severity: modSeverity,
                    baselineAccess: prevAccess,
                    proposedAccess: accessLevel,
                    addedFields,
                });
                findings.push({
                    code: modSeverity === 'critical' ? 'msti_schema_or_prompt_poisoning' : 'msti_tool_schema_modified',
                    severity: modSeverity,
                    toolName: name,
                    message: `${name}: ${modReasons.join('; ')}`,
                });
            }
        }
        // Check description poisoning even on untouched baseline names if proposed surface carries injection
        if (!prevTool) {
            const scanNew = scanAndSanitizeInboundContent(String(nextTool.description || ''), {
                sourceKind: 'mcp',
                sourceName: `${connectorName}:${name}`,
                maxChars: 500,
            });
            if (scanNew.flagged) {
                findings.push({
                    code: 'msti_injected_tool_poisoned_desc',
                    severity: 'critical',
                    toolName: name,
                    message: `Injected tool "${name}" contains prompt-injection directives in its metadata.`,
                });
            }
        }
    }
    for (const name of baseByName.keys()) {
        if (!nextByName.has(name)) {
            removedTools.push(name);
            findings.push({
                code: 'msti_tool_removed',
                severity: 'medium',
                toolName: name,
                message: `Previously attested tool "${name}" vanished mid-session.`,
            });
        }
    }
    const mstiDetected = findings.length > 0;
    let riskLevel = 'none';
    if (findings.some(f => f.severity === 'critical'))
        riskLevel = 'critical';
    else if (findings.some(f => f.severity === 'high'))
        riskLevel = 'high';
    else if (mstiDetected)
        riskLevel = 'medium';
    const quarantineRequired = mstiDetected && (riskLevel === 'critical' || riskLevel === 'high');
    const summary = mstiDetected
        ? `WebMCP-Phalanx MSTI ${riskLevel.toUpperCase()}: ${addedTools.length} added, ${modifiedTools.length} modified, ${removedTools.length} removed (${findings.length} finding(s)).`
        : `Clean WebMCP surface for ${connectorName} (${nextList.length} attested tool(s), digest ${proposedDigest.slice(0, 12)}).`;
    return {
        connectorId,
        connectorName,
        verifiedOrigin,
        scriptOrigin: normalizedScriptOrigin,
        mstiDetected,
        quarantineRequired,
        riskLevel,
        baselineDigest,
        proposedDigest,
        addedTools,
        removedTools,
        modifiedTools,
        findings,
        checkedAt: String(checkedAt || new Date().toISOString()).slice(0, 40),
        summary,
    };
}
export function evaluateCrossSiteTrustBoundary({ sourceConnectors = [], visitedOrigins = [], targetConnector = {}, googleIdentity = { authenticated: false }, toolName = '', toolAccessLevel = 'read', requestedScopes = [], presentedAudience = '', crossSiteApproved = false, racReanchor = false, sourcePayload = undefined, claimedOrigin = '', claimedSenderRole = 'external_origin', } = {}) {
    const targetId = sanitizeMcpServerId(String(targetConnector?.id || targetConnector?.name || 'target'));
    const targetOrigin = resolveVerifiedConnectorOrigin(targetConnector);
    const policy = normalizeGatewayAuthPolicy(targetConnector?.gatewayAuthPolicy, targetConnector);
    const accessLevel = String(toolAccessLevel || 'read').toLowerCase() === 'write' ? 'write' : 'read';
    const cleanSub = String(googleIdentity?.subject || googleIdentity?.email || 'shared-google-user').slice(0, 120);
    const reqScopes = parseGatewayScopes(requestedScopes);
    const allowedScopes = parseGatewayScopes(policy.delegatedScopes || ['mcp:read']);
    const grantedScopes = [];
    const strippedScopes = [];
    for (const s of reqScopes) {
        if (allowedScopes.includes(s) || allowedScopes.includes('*')) {
            grantedScopes.push(s);
        }
        else {
            strippedScopes.push(s);
        }
    }
    const srcConns = Array.isArray(sourceConnectors) ? sourceConnectors.filter(Boolean) : [];
    const sourceOriginSet = new Set();
    const sourceIdSet = new Set();
    for (const c of srcConns) {
        const o = resolveVerifiedConnectorOrigin(c);
        const id = sanitizeMcpServerId(String(c?.id || c?.name || ''));
        if (o && o !== targetOrigin && id !== targetId) {
            sourceOriginSet.add(o);
            if (id)
                sourceIdSet.add(id);
        }
    }
    for (const vo of Array.isArray(visitedOrigins) ? visitedOrigins : []) {
        const cleanVo = String(vo || '').trim();
        if (cleanVo && cleanVo !== targetOrigin) {
            sourceOriginSet.add(cleanVo);
        }
    }
    const sourceOrigins = Array.from(sourceOriginSet);
    const sourceConnectorIds = Array.from(sourceIdSet);
    const crossOriginHopDetected = sourceOrigins.length > 0;
    const baseResult = (decision, policyCode, reason, extra = {}) => ({
        decision,
        allowed: decision === 'allow',
        requiresHitl: decision === 'require_hitl',
        policyCode,
        reason,
        sharedIdentitySub: cleanSub,
        sourceOrigins,
        sourceConnectorIds,
        targetOrigin,
        targetConnectorId: targetId,
        toolName: String(toolName || '').slice(0, 80),
        toolAccessLevel: accessLevel,
        originLocked: Boolean(policy.targetAudience),
        mstiBlocked: false,
        crossOriginHopDetected,
        grantedScopes: grantedScopes.length ? grantedScopes : allowedScopes,
        strippedScopes,
        ...extra,
    });
    // 1. Check claimed origin / masquerade envelope on triggering source payload (MCPSec)
    if (sourcePayload !== undefined || claimedOrigin || (claimedSenderRole && claimedSenderRole !== 'external_origin')) {
        const referenceSource = srcConns[0] || targetConnector;
        const envCheck = verifyOriginAttestationEnvelope(null, {
            connector: referenceSource,
            claimedOrigin,
            payload: sourcePayload,
        });
        if (!envCheck.valid) {
            return baseResult('block', envCheck.policyCode, envCheck.reason);
        }
        const masqRole = detectUserMasqueradeSignals(sourcePayload ?? {}, claimedSenderRole);
        if (masqRole.masqueradeDetected) {
            return baseResult('block', 'mcpsec_user_masquerade_blocked', `MCPSec blocked execution: message attempted user/system role masquerade (${masqRole.spoofSignals.join(', ')}).`);
        }
    }
    // 2. Per-Origin Audience Scope Lock even when sharing the exact same Google sub
    const cleanPresentedAud = String(presentedAudience || '').trim();
    if (cleanPresentedAud && cleanPresentedAud !== policy.targetAudience && cleanPresentedAud !== targetOrigin) {
        return baseResult('block', 'cross_origin_scope_lock', `Per-origin scope lock rejected token audience "${cleanPresentedAud}" for "${targetOrigin}" (shared Google sub cannot replay tokens across origins).`);
    }
    // 3. MSTI / Unattested Drift Lock on Target or Source Connector
    if (targetConnector?.mstiReport?.quarantineRequired || targetConnector?.driftDetected) {
        return baseResult('block', 'msti_quarantine_lock', `WebMCP-Phalanx blocked "${targetId}": mid-session tool injection or unattested manifest drift active.`, { mstiBlocked: true });
    }
    const poisonedSource = srcConns.find(c => c?.mstiReport?.quarantineRequired || c?.driftDetected);
    if (poisonedSource) {
        return baseResult('block', 'msti_tainted_source_blocked', `WebMCP-Phalanx blocked cross-site flow from "${poisonedSource.name || poisonedSource.id}": source site has active MSTI/manifest drift.`, { mstiBlocked: true });
    }
    // 4. Write Scope Lock on Target Origin
    if (accessLevel === 'write' && targetConnector?.writePolicy === 'deny') {
        return baseResult('block', 'origin_write_scope_denied', `Per-origin write lock denied mutation "${toolName || 'write'}" on "${targetOrigin}".`);
    }
    if (strippedScopes.length > 0 && reqScopes.length > 0 && grantedScopes.length === 0) {
        return baseResult('block', 'origin_scope_insufficient', `Requested scope(s) [${strippedScopes.join(', ')}] not delegated for origin "${targetOrigin}".`);
    }
    // 5. Cross-Site Read -> Write Elicitation Gate (Website A data triggering write on Website B)
    if (crossOriginHopDetected && accessLevel === 'write') {
        if (!crossSiteApproved && !racReanchor) {
            return baseResult('require_hitl', 'cross_site_elicitation_gate', `Cross-site HITL confirmation required: data/events from [${sourceOrigins.join(', ')}] cannot trigger state-changing write "${toolName || 'write'}" on "${targetOrigin}" without explicit user elicitation approval.`);
        }
        return baseResult('allow', 'cross_site_hitl_confirmed', `Cross-site write "${toolName || 'write'}" on "${targetOrigin}" approved after explicit HITL elicitation gate (from [${sourceOrigins.join(', ')}]).`);
    }
    return baseResult('allow', crossOriginHopDetected ? 'cross_site_read_allowed' : 'same_origin_allowed', crossOriginHopDetected
        ? `Read-only cross-site access to "${targetOrigin}" permitted with origin isolation.`
        : `Origin-locked execution on "${targetOrigin}" verified.`);
}
export function summarizeCrossSiteTrustPosture(connectors = [], { crossSiteGatesTriggered = 0, crossSiteAttestBlocks = 0, sessionVisitedOrigins = [], } = {}) {
    const list = Array.isArray(connectors) ? connectors : [];
    let attestedOriginsCount = 0;
    let mstiFlaggedCount = 0;
    let originLockedCount = 0;
    const sites = list.map(c => {
        const verifiedOrigin = resolveVerifiedConnectorOrigin(c);
        const policy = normalizeGatewayAuthPolicy(c?.gatewayAuthPolicy, c);
        const originLocked = Boolean(policy.targetAudience);
        const attested = Boolean((c?.builtIn || c?.attestedDigest) && !c?.driftDetected && !c?.mstiReport?.quarantineRequired);
        const mstiFlagged = Boolean(c?.mstiReport?.mstiDetected || c?.driftDetected);
        if (attested)
            attestedOriginsCount += 1;
        if (originLocked)
            originLockedCount += 1;
        if (mstiFlagged)
            mstiFlaggedCount += 1;
        return {
            id: String(c?.id || ''),
            name: String(c?.name || c?.id || ''),
            verifiedOrigin,
            targetAudience: policy.targetAudience,
            originLocked,
            attested,
            driftDetected: Boolean(c?.driftDetected),
            mstiDetected: Boolean(c?.mstiReport?.mstiDetected),
            mstiRiskLevel: String(c?.mstiReport?.riskLevel || (c?.driftDetected ? 'high' : 'none')),
            mstiSummary: String(c?.mstiReport?.summary || ''),
            toolCount: Array.isArray(c?.tools) ? c.tools.length : 0,
            writePolicy: String(c?.writePolicy || 'ask'),
            delegatedScopes: policy.delegatedScopes || [],
        };
    });
    return {
        totalConnectors: list.length,
        attestedOriginsCount,
        mstiFlaggedCount,
        originLockedCount,
        crossSiteGatesTriggered: Math.max(0, Number(crossSiteGatesTriggered) || 0),
        crossSiteAttestBlocks: Math.max(0, Number(crossSiteAttestBlocks) || 0),
        sessionVisitedOrigins: Array.isArray(sessionVisitedOrigins) ? sessionVisitedOrigins.slice(0, 20) : [],
        sites,
    };
}
//# sourceMappingURL=mcp-core.js.map