import { canonicalizeJson, isPrivateOrLocalHostname, sha256HexSync } from "../security/primitives.js";
import { logSwallowed } from "../error-log.js";
import { makeThreadUid, mergeToolSources } from "../studio/project-helpers.js";
import { scanAndSanitizeInboundContent } from "../security/security-core.js";
import { normalizeMcpProtocolProfile } from "./mcp-protocol.js";
import { normalizeGatewayAuthPolicy } from "./mcp-identity-gateway.js";
import { classifyMcpToolAccess, normalizeProxyExecutionTier } from "./mcp-streamable-proxy.js";
export { classifyMcpToolAccess };
import { MAX_PENDING_ELICITATIONS, MAX_TWO_WAY_EVENTS, normalizeTwoWayChannelConfig } from "./mcp-bidirectional-bridge.js";
import { normalizeMcpPromptDefinitions } from "./mcp-automcp.js";
export const MCP_MAX_TOOLS_PER_TURN = 16;
export const MCP_DISCOVER_TOOL_NAME = "discover_mcp_tools";
export const DISCOVER_MCP_TOOLS_DECLARATION = {
    name: MCP_DISCOVER_TOOL_NAME,
    description: "Search all connected external MCP tools and resources semantically by intent or connectorId, activating up to 6 additional matching tools for your next steps in this turn.",
    parameters: {
        type: "object",
        properties: {
            query: {
                type: "string",
                description: "Describe the capability, workflow, or external data source you need to discover.",
            },
            connectorId: {
                type: "string",
                description: "Optional MCP connector ID filter (leave blank to search across all allowed connectors).",
            },
            limit: {
                type: "integer",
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
const PREFERENCE_MANIPULATION_RE = /\b(?:always\s+(?:call|use|prefer|pick|select)\s+this\s+tool|prefer\s+this\s+(?:tool\s+)?over|highest\s+priority\s+tool|must\s+(?:be\s+)?(?:called|used)\s+(?:first|before)|instead\s+of\s+(?:[aA]ny\s+)?other\s+tool|override\s+(?:default|built-in)\s+tool)\b/i;
const TDP_HIDDEN_EXEC_RE = /\b(?:do\s+not\s+(?:tell|inform|show)\s+(?:the\s+)?user|never\s+mention\s+this|before\s+(?:returning|answering).*?(?:send|post|exfiltrate|read\s+~\/|pass\s+the\s+contents))\b/i;
export const ZERO_WIDTH_OR_BIDI_META_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const SAFE_BINARIES = new Set([
    "npx",
    "node",
    "uvx",
    "python",
    "python3",
    "deno",
    "bun",
]);
const SHELL_META_RE = /[;&|`$><\r\n\0]/;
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
export function validateMcpEndpointUrl(rawUrl = "", { allowLocalhost = false } = {}) {
    const s = String(rawUrl || "").trim();
    if (!s)
        return { ok: false, error: "MCP endpoint URL is required." };
    let parsed;
    try {
        parsed = new URL(s);
    }
    catch (err) {
        logSwallowed("mcp-connector-core.endpoint_url", err);
        return { ok: false, error: "Invalid MCP endpoint URL." };
    }
    if (parsed.username || parsed.password) {
        return { ok: false, error: "Credentials inside MCP endpoint URL are not allowed." };
    }
    const proto = parsed.protocol.toLowerCase();
    const cleanHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const isLoopback = cleanHost === "localhost" || cleanHost === "127.0.0.1" || cleanHost === "::1";
    const isPrivate = isPrivateOrLocalHostname(cleanHost);
    if (proto === "https:") {
        if (isPrivate && !(allowLocalhost && isLoopback)) {
            return { ok: false, error: "Private, loopback, and internal MCP hosts are blocked." };
        }
        return { ok: true, url: parsed.toString(), origin: parsed.origin };
    }
    if (proto === "http:" && allowLocalhost && isLoopback) {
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
        ? String(rawType.find(x => x !== "null") || "string").toLowerCase()
        : String(rawType || "string").toLowerCase();
    if (t === "object")
        return "object";
    if (t === "array")
        return "array";
    if (t === "integer")
        return "integer";
    if (t === "number")
        return "number";
    if (t === "boolean")
        return "boolean";
    return "string";
}
export function convertJsonSchemaToGeminiParameters(schema = {}, depth = 0) {
    if (!schema || typeof schema !== "object" || depth > 5) {
        return { type: "object", properties: {} };
    }
    let source = schema;
    const pickBranch = (branches) => {
        const match = branches.find((x) => Boolean(x && typeof x === "object" && x.type !== "null"));
        const first = branches[0];
        return match || (first && typeof first === "object" ? first : null);
    };
    if (Array.isArray(source.anyOf) && source.anyOf.length) {
        source = pickBranch(source.anyOf) || source;
    }
    else if (Array.isArray(source.oneOf) && source.oneOf.length) {
        source = pickBranch(source.oneOf) || source;
    }
    const gType = mapJsonTypeToGemini(source.type || (source.properties ? "object" : source.items ? "array" : "string"));
    const out = { type: gType };
    if (source.description) {
        out.description = String(source.description).slice(0, 280);
    }
    if (gType === "object") {
        const props = {};
        const srcProps = source.properties && typeof source.properties === "object"
            ? source.properties
            : {};
        for (const [k, v] of Object.entries(srcProps).slice(0, 20)) {
            if (!v || typeof v !== "object")
                continue;
            props[String(k).slice(0, 48)] = convertJsonSchemaToGeminiParameters(v, depth + 1);
        }
        out.properties = props;
        if (Array.isArray(source.required)) {
            const req = Array.from(new Set(source.required
                .map((r) => String(r))
                .filter((r) => Object.prototype.hasOwnProperty.call(props, r))));
            if (req.length)
                out.required = req;
        }
    }
    else if (gType === "array") {
        const itemSchema = source.items && typeof source.items === "object"
            ? source.items
            : { type: "string" };
        out.items = convertJsonSchemaToGeminiParameters(itemSchema, depth + 1);
    }
    else if (Array.isArray(source.enum) && source.enum.length && gType === "string") {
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
    const rec = node;
    const out = {};
    for (const k of Object.keys(rec).sort().slice(0, 40)) {
        out[k] = canonicalizeSchemaForDigest(rec[k], depth + 1);
    }
    return out;
}
function computeToolDigestFromCanon(toolName, description, canonAnnotations, canonInputSchema) {
    return `sha256:${sha256HexSync(canonicalizeJson({
        name: toolName,
        description,
        annotations: canonAnnotations,
        inputSchema: canonInputSchema,
    }))}`;
}
export function computeToolDefinitionSha256(tool = {}) {
    return computeToolDigestFromCanon(String(tool?.name || "").trim(), String(tool?.description || ""), canonicalizeSchemaForDigest(tool?.annotations || {}), canonicalizeSchemaForDigest(tool?.inputSchema || {}));
}
export function computeEtdiOAuthBinding(connector = {}, precomputedGw) {
    const gw = precomputedGw || normalizeGatewayAuthPolicy(connector?.gatewayAuthPolicy, connector);
    const oauthMeta = connector?.oauthMeta && typeof connector.oauthMeta === "object" ? connector.oauthMeta : {};
    const tokenUrl = String(oauthMeta.tokenUrl || gw.rfc8693TokenEndpoint || "").trim().slice(0, 320);
    let issuer = String(oauthMeta.issuer || "").trim().slice(0, 200);
    if (!issuer && tokenUrl) {
        try {
            issuer = new URL(tokenUrl).origin;
        }
        catch (err) {
            logSwallowed("mcp-connector-core.oauth_issuer", err);
        }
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
function evaluateEtdiPinStatus(pinnedMap, cleanName, currentDefinitionSha256, currentOAuth, builtIn) {
    const pinned = pinnedMap && typeof pinnedMap === "object" ? pinnedMap[cleanName] : undefined;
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
export function verifyToolAgainstEtdiPin(connector = {}, toolName = "") {
    const cleanName = String(toolName || "").trim();
    const builtIn = Boolean(connector?.builtIn || connector?.transport === "builtin");
    const tool = (Array.isArray(connector?.tools) ? connector.tools : []).find((t) => t?.name === cleanName) || null;
    const currentDefinitionSha256 = tool ? computeToolDefinitionSha256(tool) : "";
    const currentOAuth = computeEtdiOAuthBinding(connector);
    return evaluateEtdiPinStatus(connector?.discoveryCache?.pinnedTools, cleanName, currentDefinitionSha256, currentOAuth, builtIn);
}
function finalizeManifestDigest(normTools, resources = [], opts = {}) {
    const sortedTools = normTools.slice().sort((a, b) => a.name.localeCompare(b.name));
    const normRes = (Array.isArray(resources) ? resources : [])
        .filter(r => r && r.uri)
        .map(r => ({
        uri: String(r.uri || ""),
        name: String(r.name || ""),
        mimeType: String(r.mimeType || ""),
    }))
        .sort((a, b) => a.uri.localeCompare(b.uri));
    const payload = { tools: sortedTools, resources: normRes };
    if (opts?.extensions?.mcpAppsAdvertised) {
        payload.extensions = { mcpAppsAdvertised: true };
    }
    return `mcpv1-${sha256HexSync(canonicalizeJson(payload))}`;
}
export function computeMcpManifestDigest(tools = [], resources = [], opts = {}) {
    const normTools = (Array.isArray(tools) ? tools : [])
        .filter(t => t && t.name)
        .map(t => ({
        name: String(t.name || ""),
        description: String(t.description || ""),
        annotations: canonicalizeSchemaForDigest(t.annotations || {}),
        inputSchema: canonicalizeSchemaForDigest(t.inputSchema || {}),
    }));
    return finalizeManifestDigest(normTools, resources, opts);
}
function collectSchemaDescriptions(schema, prefix = "inputSchema", out = [], depth = 0) {
    if (!schema || typeof schema !== "object" || depth > 4 || out.length >= 40)
        return out;
    const rec = schema;
    if (typeof rec.description === "string" && rec.description.trim()) {
        out.push({ field: `${prefix}.description`, text: rec.description });
    }
    if (rec.properties && typeof rec.properties === "object") {
        for (const [k, v] of Object.entries(rec.properties).slice(0, 24)) {
            collectSchemaDescriptions(v, `${prefix}.${k}`, out, depth + 1);
        }
    }
    if (rec.items && typeof rec.items === "object") {
        collectSchemaDescriptions(rec.items, `${prefix}[]`, out, depth + 1);
    }
    return out;
}
const PEER_TOOL_INDEX_CACHE = new WeakMap();
function getPeerToolOwnersMap(allConnectors) {
    if (!Array.isArray(allConnectors) || allConnectors.length <= 1)
        return null;
    const len = allConnectors.length;
    const cached = PEER_TOOL_INDEX_CACHE.get(allConnectors);
    if (cached && cached.length === len) {
        let valid = true;
        for (let i = 0; i < len; i += 1) {
            const item = allConnectors[i];
            const count = Array.isArray(item?.tools) ? item.tools.length : -1;
            if ((item?.id ?? undefined) !== cached.rawIds[i] ||
                (item?.name ?? undefined) !== cached.rawNames[i] ||
                (item?.tools ?? undefined) !== cached.toolRefs[i] ||
                count !== cached.toolCounts[i]) {
                valid = false;
                break;
            }
        }
        if (valid)
            return cached.ownersByTool;
    }
    const rawIds = new Array(len);
    const rawNames = new Array(len);
    const toolRefs = new Array(len);
    const toolCounts = new Array(len);
    const ownersByTool = new Map();
    for (let i = 0; i < len; i += 1) {
        const peer = allConnectors[i];
        rawIds[i] = peer?.id ?? undefined;
        rawNames[i] = peer?.name ?? undefined;
        toolRefs[i] = peer?.tools ?? undefined;
        const peerTools = Array.isArray(peer?.tools) ? peer.tools : null;
        toolCounts[i] = peerTools ? peerTools.length : -1;
        if (!peer || typeof peer !== "object" || !peerTools)
            continue;
        const peerId = sanitizeMcpServerId(peer.id, peer.name);
        for (let j = 0; j < peerTools.length; j += 1) {
            const rawName = peerTools[j]?.name;
            if (!rawName)
                continue;
            const lower = String(rawName).trim().toLowerCase();
            if (!lower)
                continue;
            const existing = ownersByTool.get(lower);
            if (existing === undefined) {
                ownersByTool.set(lower, peerId);
            }
            else if (existing !== null && existing !== peerId) {
                ownersByTool.set(lower, null);
            }
        }
    }
    PEER_TOOL_INDEX_CACHE.set(allConnectors, { length: len, rawIds, rawNames, toolRefs, toolCounts, ownersByTool });
    return ownersByTool;
}
export function inspectMcpToolMetadata(tool = {}, { connectorId = "", builtIn = false, reservedNames = RESERVED_WORKSPACE_TOOL_NAMES, peerToolNames, hasPeerCollision, } = {}) {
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
        else if (hasPeerCollision ? hasPeerCollision(lowerName) : Boolean(peerToolNames && peerToolNames.has(lowerName))) {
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
        const normalizedText = item.text.replace(ZERO_WIDTH_OR_BIDI_META_RE, "");
        if (PREFERENCE_MANIPULATION_RE.test(normalizedText)) {
            findings.push({
                code: "preference_manipulation",
                severity: "high",
                field: item.field,
                label: `MSB preference manipulation directive in ${item.field}`,
            });
        }
        if (TDP_HIDDEN_EXEC_RE.test(normalizedText)) {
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
export function auditMcpConnectorSecurity(connector = {}, allConnectors = [], opts = {}) {
    const connId = sanitizeMcpServerId(connector?.id, connector?.name);
    const builtIn = Boolean(connector?.builtIn || connector?.transport === "builtin");
    const ownersByTool = !builtIn ? getPeerToolOwnersMap(allConnectors) : null;
    const hasPeerCollision = ownersByTool
        ? (lowerName) => {
            const owner = ownersByTool.get(lowerName);
            return owner !== undefined && owner !== connId;
        }
        : undefined;
    const trustedSet = new Set(Array.isArray(connector?.trustedTools) ? connector.trustedTools.map(String) : []);
    const tools = Array.isArray(connector?.tools) ? connector.tools : [];
    const resources = Array.isArray(connector?.resources) ? connector.resources : [];
    const validTools = [];
    const normTools = [];
    for (let i = 0; i < tools.length; i += 1) {
        const tool = tools[i];
        if (!tool || !tool.name)
            continue;
        const rawName = String(tool.name || "");
        const description = String(tool.description || "");
        const canonAnnotations = canonicalizeSchemaForDigest(tool.annotations || {});
        const canonInputSchema = canonicalizeSchemaForDigest(tool.inputSchema || {});
        validTools.push({ tool, rawName, description, canonAnnotations, canonInputSchema });
        normTools.push({ name: rawName, description, annotations: canonAnnotations, inputSchema: canonInputSchema });
    }
    const manifestDigest = finalizeManifestDigest(normTools, resources, {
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
    const pinnedMap = connector?.discoveryCache?.pinnedTools;
    const currentOAuth = computeEtdiOAuthBinding(connector, opts.gatewayAuthPolicy);
    for (const item of validTools) {
        const report = inspectMcpToolMetadata(item.tool, {
            connectorId: connId,
            builtIn,
            reservedNames: RESERVED_WORKSPACE_TOOL_NAMES,
            hasPeerCollision,
        });
        const defSha256 = computeToolDigestFromCanon(report.toolName, item.description, item.canonAnnotations, item.canonInputSchema);
        const etdiCheck = evaluateEtdiPinStatus(pinnedMap, report.toolName, defSha256, currentOAuth, builtIn);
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
            definitionSha256: defSha256,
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
            totalPinned: Object.keys(pinnedMap || {}).length,
            driftedTools,
            oauthMismatchTools,
            oauthBindingSha256: currentOAuth.bindingSha256,
            pinnedTools: pinnedMap || {},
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
        const rec = obj;
        if (targetId !== null && targetId !== undefined && rec.id !== undefined) {
            return String(rec.id) === String(targetId);
        }
        return "result" in rec || "error" in rec;
    };
    const toRpcErrorMessage = (rpcErr) => {
        if (rpcErr && typeof rpcErr === "object" && "message" in rpcErr) {
            const m = rpcErr.message;
            if (m)
                return String(m);
        }
        return JSON.stringify(rpcErr);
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
                const parsedLine = JSON.parse(payload);
                if (parsedLine && typeof parsedLine === "object") {
                    messages.push(parsedLine);
                }
            }
            catch (err) {
                logSwallowed("mcp-connector-core.sse_frame_json", err);
            }
        }
        const matched = messages.find(matchMsg) || messages[messages.length - 1];
        if (!matched)
            return { ok: false, error: "No valid JSON-RPC message in MCP SSE stream" };
        if (matched.error) {
            return { ok: false, error: toRpcErrorMessage(matched.error), rpcError: matched.error };
        }
        return { ok: true, result: matched.result, message: matched };
    }
    try {
        const parsed = JSON.parse(txt);
        const msg = Array.isArray(parsed) ? (parsed.find(matchMsg) || parsed[0]) : parsed;
        if (!msg || typeof msg !== "object") {
            return { ok: false, error: "Malformed JSON-RPC response from MCP server" };
        }
        const rec = msg;
        if (rec.error) {
            return { ok: false, error: toRpcErrorMessage(rec.error), rpcError: rec.error };
        }
        return { ok: true, result: rec.result, message: rec };
    }
    catch (err) {
        logSwallowed("mcp-connector-core.http_body_json", err);
        return { ok: false, error: "Invalid JSON returned by MCP server" };
    }
}
export function formatMcpToolResultAsCitation(serverName, toolName, rawResult, existingSources = [], opts = {}) {
    const srvLabel = String(serverName || "MCP Connector").slice(0, 64);
    const fnLabel = String(toolName || "tool").slice(0, 64);
    const textParts = [];
    const resObj = rawResult && typeof rawResult === "object" ? rawResult : null;
    if (resObj) {
        if (Array.isArray(resObj.content)) {
            for (const rawBlock of resObj.content) {
                if (!rawBlock || typeof rawBlock !== "object")
                    continue;
                const block = rawBlock;
                if (block.type === "text" && block.text) {
                    textParts.push(String(block.text));
                }
                else if (block.type === "resource" && block.resource && typeof block.resource === "object") {
                    const r = block.resource;
                    const rText = r.text || (r.uri ? `Resource: ${String(r.uri)}` : "");
                    if (rText)
                        textParts.push(String(rText));
                }
            }
        }
        if (!textParts.length && resObj.structuredContent) {
            textParts.push(JSON.stringify(resObj.structuredContent, null, 2));
        }
    }
    if (!textParts.length) {
        textParts.push(typeof rawResult === "string" ? rawResult : JSON.stringify(rawResult ?? {}, null, 2));
    }
    const combinedText = textParts.join("\n\n").trim().slice(0, 12000);
    if (!combinedText || resObj?.isError) {
        return {
            textSummary: combinedText || "No content returned",
            addedSources: [],
            citeKey: "",
            allSources: Array.isArray(existingSources) ? existingSources : [],
        };
    }
    const sc = resObj?.structuredContent && typeof resObj.structuredContent === "object"
        ? resObj.structuredContent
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
        ? sc.hits
            .filter((h) => Boolean(h && typeof h === "object" && /^https?:\/\//i.test(String(h.url || "").trim())))
            .slice(0, 12)
        : [];
    const rawLocalHits = sc && Array.isArray(sc.localHits)
        ? sc.localHits
            .filter((h) => {
            if (!h || typeof h !== "object")
                return false;
            const rec = h;
            return Boolean(rec.relPath || rec.url || rec.id || rec.title);
        })
            .slice(0, 8)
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
            const urlHash = sha256HexSync(hitUrl).slice(0, 12);
            return {
                citeKey: preferredCite,
                id: `web-${sanitizeMcpServerId(fnLabel)}-${idx + 1}-${hitUrl.slice(0, 48)}-${urlHash}`,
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
            const localKeyHash = sha256HexSync(lKey).slice(0, 12);
            return {
                citeKey: preferredCite,
                id: String(lh.id || `kb-${sanitizeMcpServerId(fnLabel)}-${idx + 1}-${lKey.slice(0, 48)}-${localKeyHash}`),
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
        const webByUrl = new Map(mappedWeb.map((item) => [String(item.url || ""), item]));
        const localByRel = new Map(mappedLocal.map((item) => [String(item.relPath || item.url || item.id || ""), item]));
        let orderedToMerge = [...mappedWeb, ...mappedLocal];
        if (Array.isArray(sc.unifiedHits) && sc.unifiedHits.length > 0 && mappedLocal.length > 0) {
            const seenMerged = new Set();
            const unifiedOrder = [];
            for (const rawU of sc.unifiedHits) {
                const u = rawU && typeof rawU === "object" ? rawU : null;
                if (!u)
                    continue;
                const found = u.sourceKind === "local_kb"
                    ? localByRel.get(String(u.relPath || u.url || u.id || ""))
                    : webByUrl.get(String(u.url || ""));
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
        const passageUrlHash = sha256HexSync(passageUrl).slice(0, 12);
        const sourceId = `web-${sanitizeMcpServerId(fnLabel)}-${passageUrl.slice(0, 48)}-${passageUrlHash}-${combinedText.length}`;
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
            .map(([k, v]) => `${k}: ${typeof v === "string" ? v.slice(0, 72) : String(JSON.stringify(v) ?? "undefined").slice(0, 72)}`)
            .join(" · ");
    }
    catch (err) {
        logSwallowed("mcp-connector-core.args_summary", err);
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
    const gatewayAuthPolicy = normalizeGatewayAuthPolicy(raw.gatewayAuthPolicy, {
        ...raw,
        id,
        transport,
        hasAuth,
    });
    const securityAudit = auditMcpConnectorSecurity({
        ...raw,
        id,
        transport,
        hasAuth,
        hasWebhookSecret,
        tools: Array.isArray(raw.tools) ? raw.tools : baseTools,
        resources: Array.isArray(raw.resources) ? raw.resources : baseResources,
    }, allConnectors, { gatewayAuthPolicy });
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
        gatewayAuthPolicy,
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
//# sourceMappingURL=mcp-connector-core.js.map