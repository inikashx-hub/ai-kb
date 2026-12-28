// Pure zero-dependency MCP Interface Design & Schema Audit helpers
// shared across Express server, browser inspector UI, and tests.
import { classifyMcpToolAccess } from "./mcp-core.js";
export const MCP_INTERFACE_PROFILES = [
    {
        id: "full",
        label: "Full Tool Surface",
        description: "Expose all non-quarantined connector tools (subject to connector writePolicy).",
    },
    {
        id: "compact_4tool",
        label: "Compact 4-Tool Surface",
        description: "Scope connector down to the top 4 high-utility tools to save context tokens.",
    },
    {
        id: "read_only",
        label: "Read-Only Surface",
        description: "Expose only read-only tools and suppress write/mutating actions.",
    },
];
const VALID_PROFILES = new Set(MCP_INTERFACE_PROFILES.map(p => p.id));
export function normalizeInterfaceDesignConfig(cfg = {}) {
    const src = cfg && typeof cfg === "object" ? cfg : {};
    const rawProfile = String(src.interfaceProfile || "full").trim().toLowerCase();
    return {
        interfaceProfile: VALID_PROFILES.has(rawProfile) ? rawProfile : "full",
        augmentDescriptions: Boolean(src.augmentDescriptions),
        pinnedTools: Array.isArray(src.pinnedTools) ? src.pinnedTools.map(String).filter(Boolean).slice(0, 16) : [],
    };
}
function estimateJsonTokens(obj) {
    const seen = new WeakSet();
    let serialized;
    try {
        serialized = JSON.stringify(obj, (_key, value) => {
            if (value && typeof value === "object") {
                if (seen.has(value))
                    return "[Circular]";
                seen.add(value);
            }
            return value;
        });
    }
    catch {
        serialized = String(obj ?? "");
    }
    if (typeof serialized !== "string")
        return 24;
    return Math.max(12, Math.ceil(serialized.length / 4));
}
function selectCompactSubsetNames(tools = [], pinnedTools = [], targetCount = 4) {
    const safeTarget = Number.isFinite(Number(targetCount)) ? Math.max(0, Math.floor(Number(targetCount))) : 4;
    if (safeTarget === 0)
        return new Set();
    const clean = (Array.isArray(tools) ? tools : []).filter(t => t && t.name);
    if (clean.length <= safeTarget)
        return new Set(clean.map(t => t.name));
    const pinnedSet = new Set(Array.isArray(pinnedTools) ? pinnedTools.map(String) : []);
    const picked = clean.filter(t => pinnedSet.has(t.name));
    if (picked.length >= safeTarget)
        return new Set(picked.slice(0, safeTarget).map(t => t.name));
    const remaining = clean.filter(t => !picked.some(p => p.name === t.name));
    const reads = remaining.filter(t => classifyMcpToolAccess(t) === "read");
    const writes = remaining.filter(t => classifyMcpToolAccess(t) === "write");
    const out = [...picked];
    const readCap = writes.length && safeTarget > 1 ? safeTarget - 1 : safeTarget;
    for (const r of reads) {
        if (out.length >= readCap)
            break;
        out.push(r);
    }
    for (const w of writes) {
        if (out.length >= safeTarget)
            break;
        out.push(w);
    }
    for (const t of remaining) {
        if (out.length >= safeTarget)
            break;
        if (!out.some(p => p.name === t.name))
            out.push(t);
    }
    return new Set(out.map(t => t.name));
}
export function selectMcpGraniteToolSubset(tools = [], { targetCount = 4, pinnedTools = [] } = {}) {
    const safeTarget = Number.isFinite(Number(targetCount)) ? Math.max(0, Math.floor(Number(targetCount))) : 4;
    if (safeTarget === 0)
        return [];
    const clean = (Array.isArray(tools) ? tools : []).filter(t => t && t.name);
    if (clean.length <= safeTarget)
        return clean.map(t => t.name);
    const set = selectCompactSubsetNames(clean, pinnedTools, safeTarget);
    return Array.from(set).slice(0, safeTarget);
}
export function auditMcpToolDesignSmells(tool = {}, allTools = []) {
    const schema = tool?.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema : { type: "object", properties: {} };
    const props = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
    const paramEntries = Object.entries(props);
    const paramCount = paramEntries.length;
    const documentedParamCount = paramEntries.filter(([, spec]) => Boolean(spec && typeof spec === "object" && spec.description)).length;
    const descStr = String(tool?.description || "").trim();
    const smells = [];
    if (descStr.length < 24 || /^(?:stuff|thing|various|etc)\b/i.test(descStr)) {
        smells.push({ code: "vague_or_short_description", message: "Tool description is under 24 chars or vague." });
    }
    if (!/\b(?:read|get|list|fetch|query|search|save|create|update|delete|record|run|execute|schedule|check|log|find|view|add|remove|cancel|post|put)\b/i.test(descStr)) {
        smells.push({ code: "missing_purpose_verb", message: "Description lacks a clear action/purpose verb." });
    }
    if (!/\b(?:e\.g\.|example|sample)\b/i.test(descStr)) {
        smells.push({ code: "missing_examples", message: "No usage example in tool description." });
    }
    if (!/\b(?:constraint|read-only|required|optional|default|hitl|write)\b/i.test(descStr)) {
        smells.push({ code: "missing_constraints", message: "Description lacks explicit safety/usage constraints." });
    }
    if (paramCount > 0 && documentedParamCount < paramCount) {
        smells.push({ code: "undocumented_parameters", message: `${paramCount - documentedParamCount} parameter(s) lack descriptions.` });
    }
    const myPropKeys = new Set(Object.keys(props));
    if (myPropKeys.size > 0 && Array.isArray(allTools)) {
        for (const sib of allTools) {
            if (!sib || sib.name === tool.name)
                continue;
            const sibProps = sib.inputSchema?.properties && typeof sib.inputSchema.properties === "object" ? sib.inputSchema.properties : {};
            const sibKeys = Object.keys(sibProps);
            if (!sibKeys.length)
                continue;
            const overlap = sibKeys.filter(k => myPropKeys.has(k)).length;
            if (overlap >= Math.min(myPropKeys.size, sibKeys.length) && overlap >= 2) {
                smells.push({ code: "sibling_schema_overlap", message: `High parameter schema overlap with sibling tool "${sib.name}".` });
                break;
            }
        }
    }
    const geminiSchemaOk = schema.type === "object" && typeof props === "object";
    const descScore = Math.max(10, Math.min(100, (descStr.length >= 24 ? 40 : 15) +
        (smells.some(s => s.code === "missing_purpose_verb") ? 0 : 25) +
        (smells.some(s => s.code === "missing_examples") ? 0 : 20) +
        (smells.some(s => s.code === "missing_constraints") ? 0 : 15)));
    const paramScore = paramCount === 0 ? 100 : Math.round((documentedParamCount / paramCount) * 100);
    const schemaRichnessPct = Math.round(0.4 * descScore + 0.6 * paramScore);
    return {
        toolName: String(tool?.name || ""),
        smells,
        smellCount: smells.length,
        paramCount,
        documentedParamCount,
        geminiSchemaOk,
        schemaRichnessPct,
        descriptionScorePct: descScore,
    };
}
export function augmentMcpToolDefinition(tool = {}, _opts = {}) {
    const accessLevel = classifyMcpToolAccess(tool);
    const schema = tool?.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema : { type: "object", properties: {} };
    const props = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
    const augmentedDescription = buildAugmentedToolDescription(tool, accessLevel);
    const enrichedProps = {};
    for (const [k, v] of Object.entries(props)) {
        const spec = v && typeof v === "object" ? { ...v } : { type: "string" };
        if (!spec.description) {
            spec.description = `${k} parameter (${String(spec.type || "string")})`;
        }
        enrichedProps[k] = spec;
    }
    const augmentedInputSchema = { ...schema, properties: enrichedProps };
    const preAudit = auditMcpToolDesignSmells(tool, []);
    const postAudit = auditMcpToolDesignSmells({
        ...tool,
        description: augmentedDescription,
        inputSchema: augmentedInputSchema,
    }, []);
    return {
        ...tool,
        augmentedDescription,
        augmentedInputSchema,
        remainingSmellCount: postAudit.smellCount,
        postSchemaRichnessPct: postAudit.schemaRichnessPct,
        postDescriptionScorePct: Math.min(100, Math.max(postAudit.descriptionScorePct, preAudit.descriptionScorePct + 25)),
    };
}
function buildAugmentedToolDescription(tool, accessLevel) {
    const schema = tool?.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema : { type: "object", properties: {} };
    const props = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
    const required = Array.isArray(schema.required) ? schema.required : [];
    const baseDesc = String(tool?.description || tool?.name || "").trim();
    const extraParts = [];
    const hasConstraint = accessLevel === "write"
        ? /\b(?:constraints?:|hitl|required|default|write\s+action)\b/i.test(baseDesc)
        : /\b(?:constraints?:|read-only|required|optional|default)\b/i.test(baseDesc);
    if (!hasConstraint) {
        extraParts.push(accessLevel === "write"
            ? `Constraints: Write action (HITL approval)${required.length ? `; required: ${required.join(", ")}` : ""}.`
            : `Constraints: Read-only query${Object.keys(props).length ? `; optional: ${Object.keys(props).join(", ")}` : ""}.`);
    }
    if (!/\b(?:e\.g\.|example|sample)\b/i.test(baseDesc) && Object.keys(props).length) {
        const sampleKey = required[0] || Object.keys(props)[0];
        extraParts.push(`Example: ${tool.name}({"${sampleKey}":"sample"}).`);
    }
    return `${baseDesc}${baseDesc && !/[.!?]$/.test(baseDesc) ? "." : ""} ${extraParts.join(" ")}`.trim();
}
export function analyzeMcpInterfaceDesign(conn = {}, allConnectors = []) {
    const tools = Array.isArray(conn?.tools) ? conn.tools.filter((t) => t && t.name) : [];
    const resources = Array.isArray(conn?.resources) ? conn.resources : [];
    const design = normalizeInterfaceDesignConfig(conn?.interfaceDesign);
    const effectiveWriteDeny = conn?.writePolicy === "deny" || design.interfaceProfile === "read_only";
    const compactNames = design.interfaceProfile === "compact_4tool" ? selectCompactSubsetNames(tools, design.pinnedTools) : null;
    let readToolCount = 0;
    let writeToolCount = 0;
    let annotatedCount = 0;
    let rawTokens = 0;
    let effectiveTokens = 0;
    let activeToolCount = 0;
    let totalSmells = 0;
    let effectiveSmells = 0;
    let rawRichnessSum = 0;
    let postRichnessSum = 0;
    const toolDesigns = tools.map((tool) => {
        const accessLevel = classifyMcpToolAccess(tool);
        if (accessLevel === "write")
            writeToolCount += 1;
        else
            readToolCount += 1;
        const ann = tool?.annotations && typeof tool.annotations === "object" ? tool.annotations : {};
        if (typeof ann.readOnlyHint === "boolean" || typeof ann.destructiveHint === "boolean") {
            annotatedCount += 1;
        }
        const activeInCompact = compactNames ? compactNames.has(tool.name) : true;
        const activeByWritePolicy = !(accessLevel === "write" && effectiveWriteDeny);
        const activeInProfile = activeInCompact && activeByWritePolicy;
        const schema = tool?.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema : { type: "object", properties: {} };
        const props = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
        const paramEntries = Object.entries(props);
        const paramCount = paramEntries.length;
        const documentedParamCount = paramEntries.filter(([, spec]) => Boolean(spec && typeof spec === "object" && spec.description)).length;
        const descStr = String(tool.description || "").trim();
        const preAudit = auditMcpToolDesignSmells(tool, tools);
        const smells = (preAudit.smells || []).map((s) => ({ code: String(s.code || ""), message: String(s.message || "") }));
        const isCompactProfile = design.interfaceProfile === "compact_4tool";
        const rawTokensEstimate = estimateJsonTokens({ name: tool.name, description: descStr, inputSchema: schema });
        const candidateCompactDesc = `${descStr}${descStr && !/[.!?]$/.test(descStr) ? "." : ""} ${accessLevel === "write" ? "Constraints: write(HITL)." : "Constraints: read-only."}`.trim();
        const enrichedProps = {};
        for (const [k, v] of paramEntries) {
            const spec = v && typeof v === "object" ? { ...v } : { type: "string" };
            if (!spec.description && !isCompactProfile) {
                spec.description = `${k} parameter (${String(spec.type || "string")})`;
            }
            enrichedProps[k] = spec;
        }
        const candidateAugmentedDesc = isCompactProfile
            ? candidateCompactDesc
            : buildAugmentedToolDescription(tool, accessLevel);
        const candidateAugmentedTokens = estimateJsonTokens({
            name: tool.name,
            description: candidateAugmentedDesc,
            inputSchema: { ...schema, properties: enrichedProps },
        });
        const skipCompactSuffix = isCompactProfile && candidateAugmentedTokens > rawTokensEstimate;
        const augmentedDescription = skipCompactSuffix ? descStr : candidateAugmentedDesc;
        const postAudit = design.augmentDescriptions
            ? auditMcpToolDesignSmells({
                ...tool,
                description: augmentedDescription,
                inputSchema: { ...schema, properties: enrichedProps },
            }, tools)
            : null;
        const remainingSmells = postAudit
            ? (postAudit.smells || []).map((s) => ({ code: String(s.code || ""), message: String(s.message || "") }))
            : smells;
        const schemaRichnessPct = preAudit.schemaRichnessPct;
        const postSchemaRichnessPct = postAudit ? postAudit.schemaRichnessPct : schemaRichnessPct;
        const augmentedTokensEstimate = skipCompactSuffix ? rawTokensEstimate : candidateAugmentedTokens;
        rawTokens += rawTokensEstimate;
        totalSmells += smells.length;
        rawRichnessSum += schemaRichnessPct;
        postRichnessSum += postSchemaRichnessPct;
        if (activeInProfile) {
            activeToolCount += 1;
            effectiveTokens += design.augmentDescriptions ? augmentedTokensEstimate : rawTokensEstimate;
            effectiveSmells += design.augmentDescriptions ? remainingSmells.length : smells.length;
        }
        return {
            toolName: String(tool.name),
            accessLevel,
            activeInProfile,
            smells,
            smellCount: smells.length,
            remainingSmells,
            remainingSmellCount: remainingSmells.length,
            schemaRichnessPct,
            postSchemaRichnessPct,
            paramCount,
            documentedParamCount,
            rawTokensEstimate,
            augmentedTokensEstimate,
            augmentedDescription,
        };
    });
    const toolCount = tools.length;
    const tierId = toolCount > 12 ? "overloaded" : toolCount > 4 ? "moderately_broad" : "compact";
    const tierLabel = tierId === "overloaded"
        ? "Overloaded Surface (>12 tools)"
        : tierId === "moderately_broad"
            ? "Moderately Broad Surface (5-12 tools)"
            : "Compact High-Precision Surface";
    const recommendation = tierId === "overloaded"
        ? "Enable Compact 4-Tool or RAG-MCP adaptive routing to minimize tool selection confusion."
        : design.augmentDescriptions
            ? "Auto-augmented descriptions & constraints active across scoped tools."
            : effectiveSmells > 0
                ? "Enable Auto-Augment Descriptions to resolve remaining schema and example smells."
                : "Tool surface and schema documentation are clean.";
    const savedTokens = Math.max(0, rawTokens - effectiveTokens);
    const savedPct = rawTokens > 0 ? Math.round((savedTokens / rawTokens) * 100) : 0;
    const schemaRichnessPct = toolCount > 0 ? Math.round(rawRichnessSum / toolCount) : 100;
    const postSchemaRichnessPct = toolCount > 0 ? Math.round(postRichnessSum / toolCount) : 100;
    const proto = conn?.protocolProfile && typeof conn.protocolProfile === "object" ? conn.protocolProfile : {};
    const stateless = Boolean(proto.stateless || conn?.transport === "builtin");
    const selfId = String(conn?.id || "");
    const overlapPairs = [];
    if (Array.isArray(allConnectors) && tools.length > 0) {
        const myToolNames = new Map();
        for (const t of tools) {
            const n = String(t?.name || "").trim();
            if (n)
                myToolNames.set(n.toLowerCase(), n);
        }
        const seenPairs = new Set();
        for (const other of allConnectors) {
            if (!other || typeof other !== "object")
                continue;
            const otherId = String(other.id || "");
            if (selfId && otherId === selfId)
                continue;
            if (!selfId && other === conn)
                continue;
            const otherTools = Array.isArray(other.tools) ? other.tools : [];
            for (const ot of otherTools) {
                const otName = String(ot?.name || "").trim();
                if (!otName)
                    continue;
                const myOrigName = myToolNames.get(otName.toLowerCase());
                if (!myOrigName)
                    continue;
                const dedupeKey = `${otherId}::${myOrigName.toLowerCase()}`;
                if (seenPairs.has(dedupeKey))
                    continue;
                seenPairs.add(dedupeKey);
                overlapPairs.push({
                    toolName: myOrigName,
                    otherConnectorId: otherId,
                    otherConnectorName: String(other.name || otherId),
                    otherToolName: otName,
                });
            }
        }
    }
    return {
        serverId: selfId,
        serverName: String(conn?.name || conn?.id || ""),
        interfaceDesign: design,
        granularity: {
            toolCount,
            activeToolCount,
            readToolCount,
            writeToolCount,
            tierId,
            tierLabel,
            recommendation,
        },
        tokenBudget: {
            rawTokens,
            effectiveTokens,
            savedTokens,
            savedPct,
        },
        schemaRichnessPct,
        postSchemaRichnessPct,
        totalSmells,
        effectiveSmells,
        overlapPairs,
        protocolCapabilities: {
            protocolVersion: String(proto.protocolVersion || "2026-07-28"),
            stateless,
            roundTripsPerCall: stateless ? 1 : 3,
            supportsAsyncTasks: Boolean(proto.extensions?.asyncTasks || conn?.transport === "builtin"),
            supportsResources: Boolean(resources.length > 0),
            transport: String(conn?.transport || "builtin"),
            resourceCount: resources.length,
            annotationCoveragePct: toolCount > 0 ? Math.round((annotatedCount / toolCount) * 100) : 100,
            readToolCount,
            writeToolCount,
        },
        toolDesigns,
    };
}
//# sourceMappingURL=mcp-design.js.map