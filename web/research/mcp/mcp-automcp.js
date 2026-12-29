// AutoMCP: Zero-Complexity Outbound MCP Server & Prompt Derivation from Express Routes & OpenAPI Specs (Step 2)
// Inspired by arXiv:2507.16044 (From REST to MCP: AutoMCP, Mastouri et al.).
// Derives pruned/repaired MCP tools, REST dispatch bindings, OpenAPI 3.1 JSON specs,
// and standard MCP `prompts/list` / `prompts/get` templates directly from existing REST routes or OpenAPI 3.x docs.
import { validateRemoteOAuthUrl } from "./mcp-directory.js";
export const INTERNAL_PRUNE_FIELD_PATTERNS = [
    /^(?:workspace_?id|tenant_?id|org_?id|project_?id)$/i,
    /^(?:actor_?user_?id|user_?id|requester_?id)$/i,
    /^(?:auth_?token|access_?token|refresh_?token|id_?token|bearer_?token|token)$/i,
    /^(?:api_?key|apikey|client_?secret|secret|password|passcode|pin|otp)$/i,
    /^(?:csrf_?token|csrf|xsrf|cookie|cookies|authorization|headers|raw_?body|signature|hmac)$/i,
    /^(?:session_?id|session_?secret|firebase_?token)$/i,
];
export const DEFAULT_EXCLUDED_EXPRESS_PREFIXES = [
    "/api/mcp/auto",
    "/api/mcp/openapi.json",
    "/api/mcp/proxy",
    "/api/mcp/stream",
    "/api/edge-relay",
    "/api/auth",
    "/api/deploy",
    "/healthz",
];
// Declarative route metadata paired with runtime Express `_router.stack` introspection.
// Notice internal/auth keys (e.g. `workspaceId`, `actorUserId`, `authToken`, `csrf`) are declared
// in raw REST schemas where applicable so AutoMCP demonstrates real parameter pruning & schema repair.
export const EXPRESS_AUTOMCP_ROUTE_DESCRIPTORS = [
    {
        method: "GET",
        path: "/api/domain-packs",
        toolName: "list_domain_packs",
        description: "List available domain configuration packs and the active workspace pack.",
        tags: ["domain-packs"],
        readOnlyHint: true,
        inputSchema: {
            properties: {
                workspaceId: { type: "string", description: "Injected by tenant auth middleware" },
            },
        },
    },
    {
        method: "POST",
        path: "/api/domain-packs/active",
        toolName: "set_active_domain_pack",
        description: "Switch the active domain configuration pack for the workspace.",
        tags: ["domain-packs"],
        readOnlyHint: false,
        inputSchema: {
            properties: {
                workspaceId: { type: "string" },
                packId: { description: "Domain pack ID to activate" },
            },
            required: ["packId", "workspaceId"],
        },
    },
    {
        method: "PUT",
        path: "/api/domain-packs/:id",
        toolName: "upsert_domain_pack",
        description: "Create or update a workspace domain pack by ID.",
        tags: ["domain-packs"],
        readOnlyHint: false,
        idempotentHint: true,
        inputSchema: {
            properties: {
                id: { type: "string", description: "Domain pack ID" },
                name: { type: "string", description: "Human-readable pack name" },
                subjects: { type: "array", description: "Subject list in pack" },
                authToken: { type: "string" },
            },
            required: ["id"],
        },
    },
    {
        method: "POST",
        path: "/api/project/search",
        toolName: "search_project_kb",
        description: "Run hybrid semantic + lexical search across indexed knowledge base packs and optionally include weak radar clusters.",
        tags: ["search", "kb"],
        readOnlyHint: true,
        inputSchema: {
            properties: {
                workspaceId: { type: "string" },
                query: { type: "string", description: "Search query or question text" },
                topicKey: { type: "string", description: "Optional topic slug filter" },
                subject: { type: "string", description: "Optional subject category filter" },
                topK: { type: "int", description: "Maximum number of ranked results (1-12)" },
                includeRadar: { type: "boolean", description: "Include weak-spot radar summary" },
            },
            required: ["query"],
        },
    },
    {
        method: "POST",
        path: "/api/project/pack",
        toolName: "read_project_pack",
        description: "Read a full indexed knowledge pack section or topic mastery breakdown.",
        tags: ["search", "kb"],
        readOnlyHint: true,
        inputSchema: {
            properties: {
                mode: { type: "string", enum: ["pack", "mastery"], description: "Read pack content or topic mastery" },
                urlOrDocId: { type: "string", description: "Document ID or canonical URL when mode=pack" },
                topicKey: { type: "string", description: "Topic slug when mode=mastery" },
                query: { type: "string", description: "Optional section focus query" },
                maxChars: { type: "int", description: "Max characters to return" },
            },
        },
    },
    {
        method: "POST",
        path: "/api/project/grep",
        toolName: "grep_project_corpus",
        description: "Run literal, numeric, or regex grep search across knowledge packs.",
        tags: ["search", "kb"],
        readOnlyHint: true,
        inputSchema: {
            properties: {
                pattern: { type: "string", description: "Literal text, number, or regex pattern" },
                mode: { type: "string", enum: ["literal", "numeric", "regex"], description: "Match mode" },
                subject: { type: "string", description: "Optional subject filter" },
                maxMatches: { type: "int", description: "Max matches per request" },
            },
            required: ["pattern"],
        },
    },
    {
        method: "GET",
        path: "/api/sandbox/files",
        toolName: "list_sandbox_files",
        description: "List files inside the isolated workspace coding sandbox.",
        tags: ["sandbox"],
        readOnlyHint: true,
        inputSchema: {
            properties: {
                workspaceId: { type: "string" },
                dirPath: { type: "string", description: "Optional directory relative to workspace root" },
            },
        },
    },
    {
        method: "GET",
        path: "/api/sandbox/file",
        toolName: "read_sandbox_file",
        description: "Read the contents of a file inside the workspace coding sandbox.",
        tags: ["sandbox"],
        readOnlyHint: true,
        inputSchema: {
            properties: {
                workspaceId: { type: "string" },
                path: { type: "string", description: "Relative file path in sandbox" },
                maxChars: { type: "int", description: "Maximum characters to read" },
            },
            required: ["path", "workspaceId"],
        },
    },
    {
        method: "GET",
        path: "/api/mcp/connectors",
        toolName: "list_mcp_connectors",
        description: "List active MCP connectors, execution tiers, routing config, and async task states.",
        tags: ["mcp"],
        readOnlyHint: true,
        inputSchema: {
            properties: {
                workspaceId: { type: "string" },
            },
        },
    },
    {
        method: "GET",
        path: "/api/mcp/ecosystem",
        toolName: "get_mcp_ecosystem_report",
        description: "Inspect RAG-MCP routing topology, ScaleMCP sync ledger, and semantic token savings.",
        tags: ["mcp"],
        readOnlyHint: true,
        inputSchema: {
            properties: {
                workspaceId: { type: "string" },
                query: { type: "string", description: "Optional routing intent preview query" },
                role: { type: "string", enum: ["worker", "coordinator"], description: "Target agent role" },
            },
        },
    },
    {
        method: "GET",
        path: "/api/mcp/design/audit",
        toolName: "audit_mcp_tool_design",
        description: "Audit MCP connector tool descriptions, schema richness, and prompt token footprint.",
        tags: ["mcp"],
        readOnlyHint: true,
        inputSchema: {
            properties: {
                serverId: { type: "string", description: "Optional connector ID to isolate audit" },
            },
        },
    },
];
function isInternalPrunableField(key = "") {
    const clean = String(key || "").trim();
    if (!clean)
        return true;
    return INTERNAL_PRUNE_FIELD_PATTERNS.some(re => re.test(clean));
}
function normalizeJsonSchemaType(rawType, spec = {}) {
    const direct = Array.isArray(rawType)
        ? rawType.find((t) => t && t !== "null") || "string"
        : String(rawType || "").trim().toLowerCase();
    if (direct === "int" || direct === "int32" || direct === "int64" || direct === "integer")
        return "integer";
    if (direct === "float" || direct === "double" || direct === "number" || direct === "decimal")
        return "number";
    if (direct === "bool" || direct === "boolean")
        return "boolean";
    if (direct === "object" || (!direct && spec.properties && typeof spec.properties === "object"))
        return "object";
    if (direct === "array" || (!direct && spec.items && typeof spec.items === "object"))
        return "array";
    if (direct === "string")
        return "string";
    return "string";
}
function humanizeFieldDescription(key = "", type = "string") {
    const clean = String(key || "param")
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/[_-]+/g, " ")
        .trim();
    return `${clean} (${type})`;
}
export function extractPathParamsFromTemplate(pathTemplate = "") {
    const out = [];
    const seen = new Set();
    const s = String(pathTemplate || "");
    for (const m of s.matchAll(/(?::([a-zA-Z_][a-zA-Z0-9_]*))|(?:\{([a-zA-Z_][a-zA-Z0-9_]*)\})/g)) {
        const name = String(m[1] || m[2] || "").trim();
        if (!name || seen.has(name))
            continue;
        seen.add(name);
        out.push(name);
    }
    return out;
}
export function pruneAndRepairJsonSchema(rawSchema = {}, { pathParams = [], pruneInternalFields = true, strictAdditionalProperties = false, depth = 0, } = {}) {
    const prunedFields = [];
    const repairedFields = [];
    let repairedCount = 0;
    if (!rawSchema || typeof rawSchema !== "object" || depth > 5) {
        return {
            schema: { type: "object", properties: {}, ...(strictAdditionalProperties ? { additionalProperties: false } : {}) },
            prunedFields,
            repairedFields: ["root:initialized_empty_object"],
            repairedCount: 1,
        };
    }
    let src = rawSchema;
    if (Array.isArray(src.anyOf) && src.anyOf.length) {
        src = src.anyOf.find((x) => x && x.type !== "null") || src.anyOf[0];
        repairedCount += 1;
        repairedFields.push("root:unwrapped_anyOf");
    }
    else if (Array.isArray(src.oneOf) && src.oneOf.length) {
        src = src.oneOf.find((x) => x && x.type !== "null") || src.oneOf[0];
        repairedCount += 1;
        repairedFields.push("root:unwrapped_oneOf");
    }
    if (src.type !== "object") {
        repairedCount += 1;
        repairedFields.push("root:normalized_type_object");
    }
    const rawProps = src.properties && typeof src.properties === "object" && !Array.isArray(src.properties) ? src.properties : {};
    const properties = {};
    const repairPropNode = (key, node, curDepth) => {
        let cur = node && typeof node === "object" && !Array.isArray(node) ? { ...node } : {};
        if (Array.isArray(cur.anyOf) && cur.anyOf.length) {
            cur = { ...cur, ...(cur.anyOf.find((x) => x && x.type !== "null") || cur.anyOf[0]) };
            delete cur.anyOf;
            repairedCount += 1;
            repairedFields.push(`${key}:unwrapped_anyOf`);
        }
        else if (Array.isArray(cur.oneOf) && cur.oneOf.length) {
            cur = { ...cur, ...(cur.oneOf.find((x) => x && x.type !== "null") || cur.oneOf[0]) };
            delete cur.oneOf;
            repairedCount += 1;
            repairedFields.push(`${key}:unwrapped_oneOf`);
        }
        if ("nullable" in cur) {
            delete cur.nullable;
            repairedCount += 1;
            repairedFields.push(`${key}:stripped_nullable`);
        }
        const normType = normalizeJsonSchemaType(cur.type, cur);
        if (cur.type !== normType) {
            repairedCount += 1;
            repairedFields.push(`${key}:type=${normType}`);
        }
        const outProp = { type: normType };
        if (typeof cur.description === "string" && cur.description.trim()) {
            outProp.description = cur.description.trim().slice(0, 260);
        }
        else {
            outProp.description = humanizeFieldDescription(key, normType);
            repairedCount += 1;
            repairedFields.push(`${key}:added_description`);
        }
        if (Array.isArray(cur.enum) && cur.enum.length) {
            outProp.enum = cur.enum.slice(0, 32);
        }
        if (cur.default !== undefined && cur.default !== null && typeof cur.default !== "function") {
            outProp.default = cur.default;
        }
        if (cur.format && typeof cur.format === "string") {
            outProp.format = cur.format.slice(0, 40);
        }
        if (normType === "object" && curDepth < 4 && cur.properties && typeof cur.properties === "object") {
            const nested = pruneAndRepairJsonSchema(cur, {
                pruneInternalFields,
                strictAdditionalProperties,
                depth: curDepth + 1,
            });
            outProp.properties = nested.schema.properties;
            if (Array.isArray(nested.schema.required) && nested.schema.required.length) {
                outProp.required = nested.schema.required;
            }
            prunedFields.push(...nested.prunedFields.map(f => `${key}.${f}`));
            repairedFields.push(...nested.repairedFields.map(f => `${key}.${f}`));
            repairedCount += nested.repairedCount;
        }
        else if (normType === "array") {
            const itemSpec = cur.items && typeof cur.items === "object" ? cur.items : { type: "string" };
            if (!cur.items) {
                repairedCount += 1;
                repairedFields.push(`${key}:added_array_items`);
            }
            outProp.items = repairPropNode(`${key}[]`, itemSpec, curDepth + 1);
        }
        return outProp;
    };
    const pathParamSet = new Set(pathParams.map(p => String(p || "").trim()).filter(Boolean));
    const rawReqSet = new Set((Array.isArray(src.required) ? src.required : []).map((r) => String(r || "").trim()).filter(Boolean));
    const prioritizedEntries = Object.entries(rawProps).sort(([aKey], [bKey]) => {
        const aRank = pathParamSet.has(aKey) ? 0 : rawReqSet.has(aKey) ? 1 : 2;
        const bRank = pathParamSet.has(bKey) ? 0 : rawReqSet.has(bKey) ? 1 : 2;
        return aRank - bRank;
    });
    for (const [rawKey, val] of prioritizedEntries.slice(0, 40)) {
        const key = String(rawKey || "").trim();
        if (!key)
            continue;
        if (pruneInternalFields && isInternalPrunableField(key) && !pathParamSet.has(key)) {
            prunedFields.push(key);
            continue;
        }
        properties[key] = repairPropNode(key, val, depth);
    }
    if (prioritizedEntries.length > 40) {
        for (const [rawKey] of prioritizedEntries.slice(40)) {
            const key = String(rawKey || "").trim();
            if (key)
                prunedFields.push(`${key}:truncated_limit_40`);
        }
        repairedFields.push(`properties:truncated_${prioritizedEntries.length - 40}_above_40`);
    }
    for (const pName of pathParams) {
        if (!pName)
            continue;
        if (!properties[pName]) {
            const existingRaw = Object.prototype.hasOwnProperty.call(rawProps, pName) ? rawProps[pName] : null;
            properties[pName] = existingRaw
                ? repairPropNode(pName, existingRaw, depth)
                : {
                    type: "string",
                    description: `URL path parameter ${pName}`,
                };
            if (!existingRaw) {
                repairedCount += 1;
                repairedFields.push(`${pName}:inferred_path_param`);
            }
        }
    }
    const reqSet = new Set();
    const rawReq = Array.isArray(src.required) ? src.required : [];
    for (const r of rawReq) {
        const rk = String(r || "").trim();
        if (!rk)
            continue;
        if (pruneInternalFields && isInternalPrunableField(rk) && !pathParamSet.has(rk)) {
            if (!prunedFields.includes(rk))
                prunedFields.push(rk);
            continue;
        }
        if (rk in properties)
            reqSet.add(rk);
    }
    for (const pName of pathParams) {
        if (pName in properties)
            reqSet.add(pName);
    }
    const required = Array.from(reqSet);
    const schema = {
        type: "object",
        properties,
        ...(required.length ? { required } : {}),
        ...(strictAdditionalProperties ? { additionalProperties: false } : {}),
    };
    return {
        schema,
        prunedFields: Array.from(new Set(prunedFields)),
        repairedFields: Array.from(new Set(repairedFields)),
        repairedCount,
    };
}
export function sanitizeAutoMcpToolName(method = "GET", pathTemplate = "/", explicitName = "") {
    const cleanExplicit = String(explicitName || "")
        .trim()
        .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 64);
    if (cleanExplicit)
        return cleanExplicit;
    const cleanMethod = String(method || "GET").trim().toLowerCase();
    const verb = cleanMethod === "get"
        ? "get"
        : cleanMethod === "post"
            ? "post"
            : cleanMethod === "put"
                ? "put"
                : cleanMethod === "patch"
                    ? "patch"
                    : "delete";
    const segments = String(pathTemplate || "/")
        .split("/")
        .map(s => s.trim())
        .filter(Boolean)
        .filter((s, idx) => !(idx === 0 && (s === "api" || s === "v1" || s === "v2")))
        .map(s => {
        if (s.startsWith(":"))
            return `by_${s.slice(1)}`;
        if (s.startsWith("{") && s.endsWith("}"))
            return `by_${s.slice(1, -1)}`;
        return s;
    });
    const base = `${verb}_${segments.join("_") || "root"}`
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, "_")
        .replace(/_+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 64);
    return base || `${verb}_endpoint`;
}
export function normalizeExpressRoutePath(rawPath = "") {
    const clean = String(rawPath || "").trim();
    if (!clean)
        return "/";
    return clean.startsWith("/") ? clean : `/${clean}`;
}
function shouldExcludeRoutePath(routePath, excludePrefixes) {
    const p = normalizeExpressRoutePath(routePath).toLowerCase();
    if (!p.startsWith("/api/"))
        return true;
    if (p.includes("*"))
        return true;
    return excludePrefixes.some(prefix => {
        const cleanPre = prefix.toLowerCase();
        return p === cleanPre || p.startsWith(`${cleanPre}/`);
    });
}
function expressRegexSourceToPrefix(regexSource = "") {
    if (!regexSource || regexSource === "^\\/?$" || regexSource === "^\\/?(?=\\/|$)")
        return "";
    return String(regexSource)
        .replace(/^\^/, "")
        .replace(/\\\//g, "/")
        .replace(/\(\?:\\\/\)\?\(\?=\\\/\|\$\)$/, "")
        .replace(/\(\?=\\\/\|\$\)$/, "")
        .replace(/\\\/\?\$$/, "")
        .replace(/\$$/, "");
}
export function introspectExpressAppRoutes(app, { excludePrefixes = DEFAULT_EXCLUDED_EXPRESS_PREFIXES, descriptors = EXPRESS_AUTOMCP_ROUTE_DESCRIPTORS, } = {}) {
    const descByKey = new Map();
    for (const d of Array.isArray(descriptors) ? descriptors : []) {
        const m = String(d.method || "GET").toUpperCase();
        const p = normalizeExpressRoutePath(d.path);
        descByKey.set(`${m} ${p}`, { ...d, method: m, path: p });
    }
    const discovered = new Map();
    const validMethods = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
    const walkStack = (stack, prefix = "") => {
        if (!Array.isArray(stack))
            return;
        for (const layer of stack) {
            if (!layer)
                continue;
            if (layer.route && layer.route.path) {
                const rawPaths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
                const routeMethods = layer.route.methods && typeof layer.route.methods === "object" ? layer.route.methods : {};
                for (const rp of rawPaths) {
                    if (typeof rp !== "string")
                        continue;
                    const fullPath = normalizeExpressRoutePath(`${prefix}${rp === "/" ? "" : rp}`);
                    if (shouldExcludeRoutePath(fullPath, excludePrefixes))
                        continue;
                    for (const [mKey, enabled] of Object.entries(routeMethods)) {
                        if (!enabled)
                            continue;
                        const method = String(mKey || "").toUpperCase();
                        if (!validMethods.has(method))
                            continue;
                        const mapKey = `${method} ${fullPath}`;
                        const known = descByKey.get(mapKey);
                        if (known) {
                            discovered.set(mapKey, known);
                        }
                        else {
                            const pathParams = extractPathParamsFromTemplate(fullPath);
                            const isRead = method === "GET";
                            discovered.set(mapKey, {
                                method,
                                path: fullPath,
                                description: `${method} ${fullPath} Express REST endpoint`,
                                readOnlyHint: isRead,
                                destructiveHint: method === "DELETE",
                                idempotentHint: method === "GET" || method === "PUT" || method === "DELETE",
                                inputSchema: {
                                    type: "object",
                                    properties: Object.fromEntries(pathParams.map(p => [p, { type: "string", description: `URL parameter ${p}` }])),
                                    ...(pathParams.length ? { required: pathParams } : {}),
                                },
                            });
                        }
                    }
                }
            }
            else if (layer.name === "router" && Array.isArray(layer.handle?.stack)) {
                const subPrefix = expressRegexSourceToPrefix(layer.regexp?.source || "");
                walkStack(layer.handle.stack, `${prefix}${subPrefix}`);
            }
        }
    };
    const stack = app?._router?.stack || app?.router?.stack || [];
    walkStack(stack, "");
    // If app has no runtime stack (e.g. static metadata preview), fall back to descriptors matching prefixes
    if (discovered.size === 0) {
        for (const [k, d] of descByKey.entries()) {
            if (!shouldExcludeRoutePath(d.path, excludePrefixes)) {
                discovered.set(k, d);
            }
        }
    }
    // Prioritize rich described routes first, then alphabetical by path
    return Array.from(discovered.values()).sort((a, b) => {
        const aRich = descByKey.has(`${a.method} ${a.path}`) ? 0 : 1;
        const bRich = descByKey.has(`${b.method} ${b.path}`) ? 0 : 1;
        if (aRich !== bRich)
            return aRich - bRich;
        return `${a.path}:${a.method}`.localeCompare(`${b.path}:${b.method}`);
    });
}
export function deriveMcpToolsFromExpressRoutes(routes = [], { maxTools = 48, strictAdditionalProperties = false, } = {}) {
    const usedNames = new Set();
    const tools = [];
    const routeBindings = [];
    let prunedFieldCount = 0;
    let repairedSchemaCount = 0;
    let readToolCount = 0;
    let writeToolCount = 0;
    const safeMaxTools = Number.isFinite(Number(maxTools)) ? Math.max(0, Math.floor(Number(maxTools))) : 48;
    for (const r of (Array.isArray(routes) ? routes : []).slice(0, safeMaxTools)) {
        const method = String(r.method || "GET").toUpperCase();
        const pathTemplate = normalizeExpressRoutePath(r.path);
        const baseName = sanitizeAutoMcpToolName(method, pathTemplate, r.toolName || "");
        let toolName = baseName;
        let suffix = 2;
        while (usedNames.has(toolName)) {
            toolName = `${baseName.slice(0, 58)}_${suffix}`;
            suffix += 1;
        }
        usedNames.add(toolName);
        const pathParams = extractPathParamsFromTemplate(pathTemplate);
        const repaired = pruneAndRepairJsonSchema(r.inputSchema || { type: "object", properties: {} }, {
            pathParams,
            pruneInternalFields: true,
            strictAdditionalProperties,
        });
        prunedFieldCount += repaired.prunedFields.length;
        if (repaired.repairedCount > 0)
            repairedSchemaCount += 1;
        const readOnly = r.readOnlyHint !== undefined ? Boolean(r.readOnlyHint) : method === "GET";
        const destructive = r.destructiveHint !== undefined ? Boolean(r.destructiveHint) : method === "DELETE";
        const idempotent = r.idempotentHint !== undefined ? Boolean(r.idempotentHint) : method === "GET" || method === "PUT" || method === "DELETE";
        if (readOnly)
            readToolCount += 1;
        else
            writeToolCount += 1;
        const propKeys = Object.keys(repaired.schema.properties || {});
        const nonPathKeys = propKeys.filter(k => !pathParams.includes(k));
        const queryParams = method === "GET" || method === "DELETE" ? nonPathKeys : [];
        const bodyParams = method === "POST" || method === "PUT" || method === "PATCH" ? nonPathKeys : [];
        const binding = {
            toolName,
            method,
            pathTemplate,
            pathParams,
            queryParams,
            bodyParams,
            prunedFields: repaired.prunedFields,
            repairedCount: repaired.repairedCount,
            source: "express",
        };
        tools.push({
            name: toolName,
            description: String(r.description || `${method} ${pathTemplate}`).slice(0, 280),
            annotations: {
                readOnlyHint: readOnly,
                destructiveHint: destructive,
                idempotentHint: idempotent,
            },
            inputSchema: repaired.schema,
            _automcp: binding,
        });
        routeBindings.push(binding);
    }
    return {
        tools,
        routeBindings,
        stats: {
            routeCount: Array.isArray(routes) ? routes.length : 0,
            toolCount: tools.length,
            prunedFieldCount,
            repairedSchemaCount,
            readToolCount,
            writeToolCount,
        },
    };
}
function resolveOpenApiRef(rootDoc, node, depth = 0, seenRefs = new Set()) {
    if (!node || typeof node !== "object" || depth > 6)
        return node;
    if (typeof node.$ref === "string") {
        const ref = node.$ref.trim();
        if (!ref.startsWith("#/") || seenRefs.has(ref))
            return node;
        const nextSeen = new Set(seenRefs);
        nextSeen.add(ref);
        const parts = ref.slice(2).split("/").map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
        let cur = rootDoc;
        for (const part of parts) {
            if (!cur ||
                typeof cur !== "object" ||
                part === "__proto__" ||
                part === "constructor" ||
                part === "prototype" ||
                !Object.prototype.hasOwnProperty.call(cur, part)) {
                cur = null;
                break;
            }
            cur = cur[part];
        }
        if (!cur || typeof cur !== "object")
            return node;
        return resolveOpenApiRef(rootDoc, cur, depth + 1, nextSeen);
    }
    if (Array.isArray(node)) {
        return node.slice(0, 32).map(x => resolveOpenApiRef(rootDoc, x, depth + 1, seenRefs));
    }
    const out = {};
    for (const [k, v] of Object.entries(node).slice(0, 40)) {
        if (k === "__proto__" || k === "constructor" || k === "prototype")
            continue;
        out[k] = resolveOpenApiRef(rootDoc, v, depth + 1, seenRefs);
    }
    return out;
}
export function deriveMcpToolsFromOpenApiSpec(rawSpec, { maxTools = 40, strictAdditionalProperties = false, } = {}) {
    let doc = rawSpec;
    if (typeof rawSpec === "string") {
        try {
            doc = JSON.parse(rawSpec);
        }
        catch {
            return {
                ok: false,
                error: "Invalid JSON syntax in OpenAPI specification.",
                title: "",
                version: "1.0.0",
                description: "",
                baseUrl: "",
                tools: [],
                routeBindings: [],
                prompts: [],
                stats: { operationCount: 0, toolCount: 0, prunedFieldCount: 0, repairedSchemaCount: 0, promptCount: 0 },
            };
        }
    }
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
        return {
            ok: false,
            error: "OpenAPI spec must be a JSON object.",
            title: "",
            version: "1.0.0",
            description: "",
            baseUrl: "",
            tools: [],
            routeBindings: [],
            prompts: [],
            stats: { operationCount: 0, toolCount: 0, prunedFieldCount: 0, repairedSchemaCount: 0, promptCount: 0 },
        };
    }
    const rawBaseUrl = String(doc.servers?.[0]?.url || "").trim().slice(0, 320);
    if (rawBaseUrl && !/^\/(?!\/)/.test(rawBaseUrl)) {
        const baseCheck = validateRemoteOAuthUrl(rawBaseUrl, { allowLocalhost: false });
        if (!baseCheck.ok) {
            return {
                ok: false,
                error: `Invalid OpenAPI server baseUrl: ${baseCheck.error || "disallowed URL"}`,
                title: String(doc.info?.title || ""),
                version: String(doc.info?.version || "1.0.0"),
                description: String(doc.info?.description || ""),
                baseUrl: "",
                tools: [],
                routeBindings: [],
                prompts: [],
                stats: { operationCount: 0, toolCount: 0, prunedFieldCount: 0, repairedSchemaCount: 0, promptCount: 0 },
            };
        }
    }
    const pathsObj = doc.paths && typeof doc.paths === "object" ? doc.paths : null;
    if (!pathsObj || Object.keys(pathsObj).length === 0) {
        return {
            ok: false,
            error: "OpenAPI spec must contain a non-empty \"paths\" object.",
            title: String(doc.info?.title || ""),
            version: String(doc.info?.version || "1.0.0"),
            description: String(doc.info?.description || ""),
            baseUrl: rawBaseUrl,
            tools: [],
            routeBindings: [],
            prompts: [],
            stats: { operationCount: 0, toolCount: 0, prunedFieldCount: 0, repairedSchemaCount: 0, promptCount: 0 },
        };
    }
    const title = String(doc.info?.title || "OpenAPI Service").trim().slice(0, 80);
    const version = String(doc.info?.version || "1.0.0").trim().slice(0, 32);
    const description = String(doc.info?.description || "").trim().slice(0, 320);
    const baseUrl = rawBaseUrl;
    const usedNames = new Set();
    const tools = [];
    const routeBindings = [];
    let operationCount = 0;
    let prunedFieldCount = 0;
    let repairedSchemaCount = 0;
    const httpMethods = ["GET", "POST", "PUT", "PATCH", "DELETE"];
    for (const [rawPath, rawPathItem] of Object.entries(pathsObj)) {
        if (!rawPathItem || typeof rawPathItem !== "object")
            continue;
        const pathItem = resolveOpenApiRef(doc, rawPathItem);
        const pathLevelParams = Array.isArray(pathItem.parameters) ? pathItem.parameters : [];
        for (const method of httpMethods) {
            const op = pathItem[method.toLowerCase()];
            if (!op || typeof op !== "object")
                continue;
            operationCount += 1;
            if (tools.length >= maxTools)
                continue;
            const resolvedOp = resolveOpenApiRef(doc, op);
            const pathTemplate = normalizeExpressRoutePath(rawPath);
            const opId = String(resolvedOp.operationId || "").trim();
            const baseName = sanitizeAutoMcpToolName(method, pathTemplate, opId);
            let toolName = baseName;
            let suffix = 2;
            while (usedNames.has(toolName)) {
                toolName = `${baseName.slice(0, 58)}_${suffix}`;
                suffix += 1;
            }
            usedNames.add(toolName);
            const rawProps = {};
            const rawRequired = [];
            const pathParams = extractPathParamsFromTemplate(pathTemplate);
            const queryParams = [];
            const bodyParams = [];
            const extraPruned = [];
            const opParams = [...pathLevelParams, ...(Array.isArray(resolvedOp.parameters) ? resolvedOp.parameters : [])];
            for (const pRaw of opParams) {
                const p = resolveOpenApiRef(doc, pRaw);
                if (!p || !p.name)
                    continue;
                const pName = String(p.name).trim();
                const pIn = String(p.in || "query").toLowerCase();
                // AutoMCP prunes transport headers & cookies (auth/tracing noise)
                if (pIn === "header" || pIn === "cookie") {
                    extraPruned.push(pName);
                    continue;
                }
                const pSchema = p.schema && typeof p.schema === "object" ? { ...p.schema } : { type: "string" };
                if (p.description && !pSchema.description)
                    pSchema.description = String(p.description).slice(0, 240);
                rawProps[pName] = pSchema;
                if (p.required || pIn === "path")
                    rawRequired.push(pName);
                if (pIn === "query" && !queryParams.includes(pName))
                    queryParams.push(pName);
            }
            const bodySchemaRaw = resolvedOp.requestBody?.content?.["application/json"]?.schema ||
                resolvedOp.requestBody?.content?.["application/x-www-form-urlencoded"]?.schema ||
                null;
            if (bodySchemaRaw && typeof bodySchemaRaw === "object") {
                const resolvedBody = resolveOpenApiRef(doc, bodySchemaRaw);
                if (resolvedBody?.properties && typeof resolvedBody.properties === "object") {
                    for (const [bk, bv] of Object.entries(resolvedBody.properties)) {
                        if (!rawProps[bk]) {
                            rawProps[bk] = bv;
                            bodyParams.push(bk);
                        }
                    }
                    if (Array.isArray(resolvedBody.required)) {
                        for (const rk of resolvedBody.required)
                            rawRequired.push(String(rk));
                    }
                }
                else if (resolvedBody && typeof resolvedBody === "object" && !rawProps.body) {
                    rawProps.body = resolvedBody;
                    bodyParams.push("body");
                    if (resolvedOp.requestBody?.required === true)
                        rawRequired.push("body");
                }
            }
            const repaired = pruneAndRepairJsonSchema({ type: "object", properties: rawProps, required: rawRequired }, { pathParams, pruneInternalFields: true, strictAdditionalProperties });
            const totalPruned = Array.from(new Set([...extraPruned, ...repaired.prunedFields]));
            prunedFieldCount += totalPruned.length;
            if (repaired.repairedCount > 0)
                repairedSchemaCount += 1;
            const cleanProps = Object.keys(repaired.schema.properties || {});
            const cleanQueryParams = queryParams.filter(q => cleanProps.includes(q));
            const cleanBodyParams = bodyParams.filter(b => cleanProps.includes(b));
            const descText = String(resolvedOp.summary || resolvedOp.description || `${method} ${pathTemplate}`).trim().slice(0, 280);
            const readOnly = method === "GET";
            const destructive = method === "DELETE";
            const binding = {
                toolName,
                method,
                pathTemplate,
                pathParams: pathParams.filter(p => cleanProps.includes(p)),
                queryParams: cleanQueryParams,
                bodyParams: cleanBodyParams,
                prunedFields: totalPruned,
                repairedCount: repaired.repairedCount,
                source: "openapi",
            };
            tools.push({
                name: toolName,
                description: descText,
                annotations: {
                    readOnlyHint: readOnly,
                    destructiveHint: destructive,
                    idempotentHint: method === "GET" || method === "PUT" || method === "DELETE",
                },
                inputSchema: repaired.schema,
                _automcp: binding,
            });
            routeBindings.push(binding);
        }
    }
    const serverSlug = sanitizeAutoMcpToolName("get", title, title) || "openapi_service";
    const prompts = deriveDefaultMcpPrompts({
        serverId: serverSlug,
        serverName: title,
        serverDescription: description,
        tools,
        source: "automcp_openapi",
    });
    return {
        ok: true,
        title,
        version,
        description,
        baseUrl,
        tools,
        routeBindings,
        prompts,
        stats: {
            operationCount,
            toolCount: tools.length,
            prunedFieldCount,
            repairedSchemaCount,
            promptCount: prompts.length,
        },
    };
}
export function normalizeMcpPromptDefinitions(rawPrompts = []) {
    const seen = new Set();
    const out = [];
    for (const p of Array.isArray(rawPrompts) ? rawPrompts.slice(0, 24) : []) {
        if (!p || typeof p !== "object" || !p.name)
            continue;
        const name = String(p.name)
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9._-]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 64);
        if (!name || seen.has(name))
            continue;
        seen.add(name);
        const args = (Array.isArray(p.arguments) ? p.arguments : [])
            .filter((a) => a && a.name)
            .slice(0, 8)
            .map((a) => ({
            name: String(a.name).trim().replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 48),
            description: String(a.description || a.name).trim().slice(0, 180),
            required: Boolean(a.required),
        }))
            .filter((a) => Boolean(a.name));
        out.push({
            name,
            ...(p.title ? { title: String(p.title).trim().slice(0, 80) } : {}),
            description: String(p.description || name).trim().slice(0, 240),
            arguments: args,
            ...(p.template ? { template: String(p.template).slice(0, 1600) } : {}),
            ...(p.source ? { source: p.source } : {}),
            ...(Array.isArray(p.toolHints) ? { toolHints: p.toolHints.map(String).slice(0, 6) } : {}),
        });
    }
    return out;
}
export function deriveDefaultMcpPrompts({ serverId = "", serverName = "", serverDescription = "", tools = [], resources = [], customPrompts = [], source = "automcp_openapi", } = {}) {
    const cleanId = String(serverId || "mcp").trim().toLowerCase();
    const cleanName = String(serverName || cleanId || "MCP Server").trim();
    const normCustom = normalizeMcpPromptDefinitions(customPrompts);
    const existingNames = new Set(normCustom.map(p => p.name));
    const generated = [...normCustom];
    const pushUnique = (prompt) => {
        if (existingNames.has(prompt.name) || generated.length >= 16)
            return;
        existingNames.add(prompt.name);
        generated.push(prompt);
    };
    if (cleanId === "study-actions") {
        pushUnique({
            name: "study-backlog-triage",
            title: "Study Backlog & Weak Radar Triage",
            description: "Inspect tracked weak spots and mock scorecards, then propose focused follow-up study actions.",
            arguments: [{ name: "subject", description: "Optional subject or slot filter", required: false }],
            toolHints: ["list_study_backlog", "read_study_log", "log_study_action"],
            template: "Triage the study backlog using {{serverName}}. First call list_study_backlog (subject={{subject}}) and read_study_log to gather weak topics and recent scores. Summarize top 3 gaps and propose concrete follow-up actions via log_study_action.",
            source: "automcp_builtin",
        });
        pushUnique({
            name: "mock-postmortem",
            title: "Mock Scorecard Postmortem",
            description: "Record and analyze a mock or benchmark score with corrective drill scheduling.",
            arguments: [
                { name: "title", description: "Mock or evaluation title", required: true },
                { name: "section", description: "Target section or category", required: false },
            ],
            toolHints: ["log_mock_scorecard", "schedule_duet_followup"],
            template: "Analyze mock '{{title}}' (section={{section}}) via {{serverName}}. Read prior logs for trend comparison, persist verified breakdown using log_mock_scorecard, and schedule a targeted revision follow-up.",
            source: "automcp_builtin",
        });
    }
    else if (cleanId === "realtime-web-search") {
        pushUnique({
            name: "grounded-fact-check",
            title: "Grounded Web Fact Check",
            description: "Verify a claim against live web search results with [W#] evidence spans and contradiction checks.",
            arguments: [
                { name: "claim", description: "Statement or fact to verify live", required: true },
                { name: "mode", description: "Search depth (fast | balanced | deep)", required: false },
            ],
            toolHints: ["web_search", "web_verify_claim"],
            template: "Fact-check the claim '{{claim}}' using {{serverName}} in mode={{mode}}. Run web_search to collect primary sources, then validate claims with web_verify_claim returning verbatim [W#] citations.",
            source: "automcp_builtin",
        });
        pushUnique({
            name: "multi-source-brief",
            title: "Multi-Source Research Brief",
            description: "Synthesize a structured brief across official references and recent updates.",
            arguments: [
                { name: "topic", description: "Research topic or question", required: true },
                { name: "scope", description: "Scope (web | hybrid | local)", required: false },
            ],
            toolHints: ["web_search", "web_fetch"],
            template: "Produce a concise research brief on '{{topic}}' using scope={{scope}} from {{serverName}}. Gather high-authority references with web_search and inspect key primary pages via web_fetch.",
            source: "automcp_builtin",
        });
    }
    else if (cleanId === "automcp-express" || source === "automcp_express") {
        pushUnique({
            name: "kb-research-workflow",
            title: "KB Hybrid Search & Corpus Audit",
            description: "Auto-derived workflow combining /api/project/search, /api/project/grep, and /api/project/pack.",
            arguments: [
                { name: "topic", description: "Topic or concept to investigate", required: true },
                { name: "focus", description: "Optional exact pattern or constraint to grep", required: false },
            ],
            toolHints: ["search_project_kb", "grep_project_corpus", "read_project_pack"],
            template: "Run a two-stage investigation on '{{topic}}' (focus={{focus}}) via {{serverName}}. First invoke search_project_kb, run grep_project_corpus for exact evidence matches, and inspect top packs with read_project_pack.",
            source: "automcp_express",
        });
        pushUnique({
            name: "domain-pack-review",
            title: "Domain Pack & MCP Topology Review",
            description: "Inspect active domain packs and MCP routing/design posture in one read-only workflow.",
            arguments: [
                { name: "packId", description: "Optional domain pack ID or query focus", required: false },
            ],
            toolHints: ["list_domain_packs", "list_mcp_connectors", "audit_mcp_tool_design"],
            template: "Review workspace configuration for pack '{{packId}}' via {{serverName}}. Call list_domain_packs, list_mcp_connectors, and audit_mcp_tool_design, then highlight schema smells or routing optimizations.",
            source: "automcp_express",
        });
        pushUnique({
            name: "sandbox-file-inspect",
            title: "Sandbox Code Inspection Workflow",
            description: "List and read files in the workspace sandbox without mutating runtime state.",
            arguments: [
                { name: "path", description: "Relative path or directory in sandbox", required: false },
            ],
            toolHints: ["list_sandbox_files", "read_sandbox_file"],
            template: "Inspect workspace sandbox starting at '{{path}}' via {{serverName}}. Enumerate files with list_sandbox_files and examine relevant modules with read_sandbox_file.",
            source: "automcp_express",
        });
    }
    // Generic AutoMCP prompt synthesis from tools/resources for OpenAPI specs & any other connectors
    const cleanTools = (Array.isArray(tools) ? tools : []).filter(t => t && t.name);
    const cleanRes = (Array.isArray(resources) ? resources : []).filter(r => r && r.uri);
    if (generated.length === 0 && (cleanTools.length > 0 || cleanRes.length > 0)) {
        const toolNames = cleanTools.slice(0, 6).map(t => t.name);
        const firstRead = cleanTools.find(t => t?.annotations?.readOnlyHint === true) || cleanTools[0];
        const firstProps = Object.keys(firstRead?.inputSchema?.properties || {});
        const primaryArg = firstProps[0] || "goal";
        const slug = String(cleanId || "service").replace(/[^a-z0-9_-]+/g, "-");
        pushUnique({
            name: `${slug}-workflow`.slice(0, 64),
            title: `${cleanName} Workflow`,
            description: serverDescription ||
                `Auto-generated AutoMCP workflow using ${cleanName} (${cleanTools.length} tool(s)).`,
            arguments: [
                {
                    name: primaryArg,
                    description: firstRead?.inputSchema?.properties?.[primaryArg]?.description || "Primary workflow objective or query",
                    required: Boolean(firstRead?.inputSchema?.required?.includes(primaryArg)),
                },
            ],
            toolHints: toolNames,
            template: `Execute a grounded workflow against {{serverName}} for {{${primaryArg}}}. Available tools: ${toolNames.join(", ")}. Prefer read-only tools before write operations.`,
            source: source || "automcp_openapi",
        });
    }
    // Add one focused tool-guide prompt for top read/primary tool if still under 3 prompts
    if (cleanTools.length > 0 && generated.length < 3) {
        const primaryTool = cleanTools[0];
        const propEntries = Object.entries(primaryTool?.inputSchema?.properties || {}).slice(0, 3);
        const reqSet = new Set(Array.isArray(primaryTool?.inputSchema?.required) ? primaryTool.inputSchema.required : []);
        const guideName = `use-${String(primaryTool.name).replace(/[^a-z0-9_-]+/gi, "-").toLowerCase()}`.slice(0, 64);
        pushUnique({
            name: guideName,
            title: `Guided Call: ${primaryTool.name}`,
            description: String(primaryTool.description || `Run ${primaryTool.name} on ${cleanName}`).slice(0, 220),
            arguments: propEntries.length
                ? propEntries.map(([k, v]) => ({
                    name: k,
                    description: String(v?.description || k).slice(0, 160),
                    required: reqSet.has(k),
                }))
                : [{ name: "input", description: "Input parameter", required: false }],
            toolHints: [primaryTool.name],
            template: `Call ${primaryTool.name} on {{serverName}} using ${propEntries.length ? propEntries.map(([k]) => `${k}={{${k}}}`).join(", ") : "input={{input}}"}. Verify parameters match the schema constraints and summarize the returned payload.`,
            source: source || "automcp_openapi",
        });
    }
    return generated;
}
export function resolveMcpPromptGet({ name = "", arguments: rawArgs = {}, prompts = [], serverName = "MCP Server", } = {}) {
    const cleanName = String(name || "").trim();
    if (!cleanName) {
        return { ok: false, errorCode: -32602, error: "prompts/get requires params.name." };
    }
    const list = Array.isArray(prompts) ? prompts : [];
    const prompt = list.find(p => p && p.name === cleanName);
    if (!prompt) {
        return { ok: false, errorCode: -32602, error: `Prompt "${cleanName}" not found on ${serverName}.` };
    }
    const args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
    const missingReq = [];
    for (const arg of Array.isArray(prompt.arguments) ? prompt.arguments : []) {
        const val = Object.prototype.hasOwnProperty.call(args, arg.name) ? args[arg.name] : undefined;
        if (arg.required && (val === undefined || val === null || String(val).trim() === "")) {
            missingReq.push(arg.name);
        }
    }
    if (missingReq.length > 0) {
        return {
            ok: false,
            errorCode: -32602,
            error: `Missing required prompt argument(s): ${missingReq.join(", ")}.`,
        };
    }
    const baseTpl = String(prompt.template || "").trim() ||
        `Run workflow "${prompt.name}" on {{serverName}}: ${prompt.description}`;
    const escapePromptXml = (val) => val.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const rendered = baseTpl.replace(/\{\{([a-zA-Z0-9_-]+)\}\}/g, (_m, key) => {
        if (key === "serverName")
            return escapePromptXml(String(serverName || "MCP Server").slice(0, 100));
        const val = Object.prototype.hasOwnProperty.call(args, key) ? args[key] : undefined;
        if (val === undefined || val === null || String(val).trim() === "") {
            return "(not specified)";
        }
        return escapePromptXml(String(val).replace(/[\r\n\0]/g, " ").trim().slice(0, 400));
    });
    const allExtraEntries = Object.entries(args)
        .filter(([k, v]) => v !== undefined && v !== null && String(v).trim() !== "" && !baseTpl.includes(`{{${k}}}`));
    const MAX_EXTRA_PROMPT_PARAMS = 32;
    const extraPairs = allExtraEntries
        .slice(0, MAX_EXTRA_PROMPT_PARAMS)
        .map(([k, v]) => `${escapePromptXml(k)}=${escapePromptXml(String(v).replace(/[\r\n\0]/g, " ").trim().slice(0, 200))}`);
    if (allExtraEntries.length > MAX_EXTRA_PROMPT_PARAMS) {
        extraPairs.push(`(+${allExtraEntries.length - MAX_EXTRA_PROMPT_PARAMS} more omitted)`);
    }
    const text = extraPairs.length > 0 ? `${rendered}\n\nParameters: ${extraPairs.join(" | ")}` : rendered;
    return {
        ok: true,
        result: {
            description: prompt.description,
            messages: [
                {
                    role: "user",
                    content: {
                        type: "text",
                        text,
                    },
                },
            ],
            _meta: {
                promptName: prompt.name,
                source: prompt.source || "automcp",
                toolHints: Array.isArray(prompt.toolHints) ? prompt.toolHints : [],
            },
        },
    };
}
export function buildExpressOpenApiSpec(derivedTools = [], { title = "AI-KB Express AutoMCP API", version = "1.0.0", serverUrl = "http://localhost:3000", description = "Auto-generated OpenAPI 3.1 specification synthesized from active Express routes via AutoMCP (arXiv:2507.16044).", } = {}) {
    const cleanServerUrl = String(serverUrl || "").trim();
    if (cleanServerUrl && !/^\/(?!\/)/.test(cleanServerUrl)) {
        const serverCheck = validateRemoteOAuthUrl(cleanServerUrl, { allowLocalhost: true });
        if (!serverCheck.ok) {
            throw new Error(`Invalid OpenAPI serverUrl: ${serverCheck.error || "disallowed URL"}`);
        }
    }
    const paths = {};
    for (const tool of Array.isArray(derivedTools) ? derivedTools : []) {
        const meta = tool?._automcp || null;
        if (!meta || !meta.pathTemplate)
            continue;
        const openApiPath = meta.pathTemplate.replace(/:([a-zA-Z_][a-zA-Z0-9_]*)/g, "{$1}");
        if (!paths[openApiPath])
            paths[openApiPath] = {};
        const schema = tool.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema : { type: "object", properties: {} };
        const props = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
        const reqSet = new Set(Array.isArray(schema.required) ? schema.required : []);
        const parameters = [];
        for (const pName of meta.pathParams || []) {
            const pSpec = props[pName] && typeof props[pName] === "object" ? props[pName] : {};
            const paramSchema = { type: pSpec.type || "string" };
            for (const constraintKey of ["enum", "pattern", "format", "minLength", "maxLength", "minimum", "maximum"]) {
                if (pSpec[constraintKey] !== undefined)
                    paramSchema[constraintKey] = pSpec[constraintKey];
            }
            parameters.push({
                name: pName,
                in: "path",
                required: true,
                schema: paramSchema,
                description: pSpec.description || `Path parameter ${pName}`,
            });
        }
        const methodLower = meta.method.toLowerCase();
        const isQueryOnly = meta.method === "GET";
        const bodyProps = {};
        const bodyReq = [];
        for (const [k, v] of Object.entries(props)) {
            if ((meta.pathParams || []).includes(k))
                continue;
            if (isQueryOnly) {
                parameters.push({
                    name: k,
                    in: "query",
                    required: reqSet.has(k),
                    schema: v,
                    description: v?.description || k,
                });
            }
            else {
                bodyProps[k] = v;
                if (reqSet.has(k))
                    bodyReq.push(k);
            }
        }
        const opObj = {
            operationId: tool.name,
            summary: tool.description || `${meta.method} ${openApiPath}`,
            ...(parameters.length ? { parameters } : {}),
            ...(!isQueryOnly && Object.keys(bodyProps).length
                ? {
                    requestBody: {
                        required: bodyReq.length > 0,
                        content: {
                            "application/json": {
                                schema: {
                                    type: "object",
                                    properties: bodyProps,
                                    ...(bodyReq.length ? { required: bodyReq } : {}),
                                },
                            },
                        },
                    },
                }
                : {}),
            responses: {
                "200": {
                    description: "Successful response",
                    content: {
                        "application/json": {
                            schema: { type: "object" },
                        },
                    },
                },
            },
        };
        paths[openApiPath][methodLower] = opObj;
    }
    return {
        openapi: "3.1.0",
        info: {
            title,
            version,
            description,
        },
        servers: [{ url: serverUrl }],
        paths,
    };
}
//# sourceMappingURL=mcp-automcp.js.map