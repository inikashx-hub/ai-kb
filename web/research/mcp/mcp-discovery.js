// Tool discovery hints, lexical floor, BM25/semantic scoring, and Gemini declaration packing.
import { MCP_MAX_TOOLS_PER_TURN, MCP_DISCOVER_TOOL_NAME, DISCOVER_MCP_TOOLS_DECLARATION, ZERO_WIDTH_OR_BIDI_META_RE, buildMcpToolQualifiedName, parseMcpToolQualifiedName, classifyMcpToolAccess, convertJsonSchemaToGeminiParameters, auditMcpConnectorSecurity, } from "./mcp-connector-core.js";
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
    const baseConstraintsLine = `Constraints: ${modeTag}${reqPart}`.replace(/\s+/g, " ").trim();
    if (baseConstraintsLine.length <= maxLen)
        return baseConstraintsLine;
    const trimmed = baseConstraintsLine.slice(0, maxLen).replace(/[|,;:\s]+$/g, "");
    return trimmed || baseConstraintsLine.slice(0, maxLen);
}
export function prependConciseSchemaConstraintHint(declOrTool, { rawName = "", accessLevel = "", compact = false, maxDescriptionLen = 420, } = {}) {
    if (!declOrTool || typeof declOrTool !== "object")
        return declOrTool;
    const rawDesc = String(declOrTool.description || declOrTool.name || "").replace(/\s+/g, " ").trim();
    const writeMatch = rawDesc.match(WRITE_PREFIX_LEADING_RE);
    const writePrefix = writeMatch ? writeMatch[1] : "";
    const body = writePrefix ? rawDesc.slice(writePrefix.length).trim() : rawDesc;
    const hint = buildConciseSchemaConstraintHint(declOrTool, { rawName, accessLevel, compact });
    if (body.startsWith(hint)) {
        return declOrTool;
    }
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
    const isGenericSingleWord = (name) => {
        if (!name || /[_\-.:/]/.test(name))
            return false;
        return /^(?:read|list|get|set|put|post|delete|patch|fetch|find|search|query|data|info|help|open|close|save|load|send|run|exec|sync|edit|view|show|make|copy|move|test|stop|plan|task|note|file|item|page|user|team|repo|code|text|chat|mail|form|link|name|path|type|time|date|logs|diff|ping|push|pull|init|drop|sort|join|keys|head|tail|create|update|remove|cancel|check|start|build|write|clear|reset|count|merge|split|clone|print|parse|apply|store|track|watch|share|grant|index|audit|score|rank|stats|state|event|alert|issue|route|proxy|token|cache|group|order|limit|field|value|entry|table|chart|graph|image|audio|video|media|nodes|edges|tools|items|notes|files|pages|users|tasks|repos|status|profile|history|report|config|account|summary|details|settings|metrics|overview|records|entries|results|members|billing|catalog|support|session|sessions)$/i.test(name);
    };
    if (qTrim === rawNameClean ||
        (qualNameClean && qTrim === qualNameClean) ||
        (!isGenericSingleWord(rawNameClean) && hasBoundaryMatch(qTrim, rawNameClean)) ||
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
    if (!isGenericSingleWord(rawNameClean) && nameSpaced.length >= 4 && qSpaced.includes(nameSpaced)) {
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
    const isSingleDistinctiveToken = nameTokens.length === 1 &&
        nameTokens[0].length >= 4 &&
        matchedNameTokens === 1 &&
        !isGenericSingleWord(nameTokens[0]);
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
        .split(/[^\p{L}\p{M}\p{N}]+/gu)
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
    const len = vecA.length;
    const numsA = new Array(len);
    const numsB = new Array(len);
    let maxA = 0;
    let maxB = 0;
    for (let i = 0; i < len; i += 1) {
        const a = Number(vecA[i]);
        const b = Number(vecB[i]);
        if (!Number.isFinite(a) || !Number.isFinite(b))
            return 0;
        numsA[i] = a;
        numsB[i] = b;
        const absA = Math.abs(a);
        const absB = Math.abs(b);
        if (absA > maxA)
            maxA = absA;
        if (absB > maxB)
            maxB = absB;
    }
    if (maxA === 0 || maxB === 0)
        return 0;
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < len; i += 1) {
        const a = numsA[i] / maxA;
        const b = numsB[i] / maxB;
        dot += a * b;
        normA += a * a;
        normB += b * b;
    }
    if (normA <= 0 || normB <= 0 || !Number.isFinite(dot))
        return 0;
    const raw = dot / (Math.sqrt(normA) * Math.sqrt(normB));
    if (!Number.isFinite(raw))
        return 0;
    return Math.max(-1, Math.min(1, raw));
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
            .split(/[^\p{L}\p{M}\p{N}]+/gu)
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
        }
        const hasTokenBoundary = (haystack, token) => {
            if (!haystack || !token)
                return false;
            if (token.length >= 4)
                return haystack.includes(token);
            const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExpLiteral(token)}(?:$|[^a-z0-9])`);
            return re.test(haystack);
        };
        for (const qt of queryBaseTokens) {
            if (hasTokenBoundary(pd.titleLower, qt)) {
                rawScore += 2.6;
                matchedSet.add(qt);
            }
            else if (hasTokenBoundary(pd.paramsLower, qt)) {
                rawScore += 1.25;
                matchedSet.add(qt);
            }
            else if (hasTokenBoundary(pd.textLower, qt)) {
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
    const rawMax = Number(maxConnectors);
    if (Number.isFinite(rawMax) && rawMax <= 0) {
        return {
            selected: [],
            matchedSites: [],
            skippedSites: eligible.map(c => toSiteMeta(c, 0, [], true)),
        };
    }
    const minCap = Math.max(1, Math.min(24, Number(minConnectors) || 4));
    const cap = Math.max(minCap, Math.min(64, Number.isFinite(rawMax) ? Math.floor(rawMax) : 24));
    if (eligible.length <= cap || !String(query || "").trim()) {
        const selected = eligible.slice(0, cap);
        const selectedSet = new Set(selected);
        return {
            selected,
            matchedSites: selected.map(c => toSiteMeta(c, 0, [], false)),
            skippedSites: eligible.filter(c => !selectedSet.has(c)).map(c => toSiteMeta(c, 0, [], true)),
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
    const safeMaxExternalTools = typeof maxExternalTools === "number" && Number.isFinite(maxExternalTools)
        ? Math.max(0, Math.floor(maxExternalTools))
        : 0;
    const effectiveCap = routingMode === "static_all"
        ? safeMaxExternalTools
        : safeMaxExternalTools <= 0
            ? 0
            : Math.max(1, Math.min(safeMaxExternalTools, Number.isFinite(topKRaw) ? topKRaw : safeMaxExternalTools));
    const fullSchemaRankCount = opts?.fullSchemaRankCount !== undefined
        ? Math.max(1, Number(opts.fullSchemaRankCount) || 1)
        : Math.min(4, Math.max(1, effectiveCap - 1));
    const coarseToFineSites = Boolean(rawRouting.coarseToFineSites);
    const rawCoarseDefault = coarseToFineSites ? Number(rawRouting.coarseSiteLimit ?? 2) : 24;
    const defaultCoarseCap = Number.isFinite(rawCoarseDefault) && rawCoarseDefault > 0 ? Math.floor(rawCoarseDefault) : coarseToFineSites ? 2 : 24;
    const minCoarseCap = coarseToFineSites || opts?.coarseConnectorLimit !== undefined ? 1 : 4;
    const rawCoarseOpt = opts?.coarseConnectorLimit !== undefined ? Number(opts.coarseConnectorLimit) : defaultCoarseCap;
    const resolvedCoarseOpt = Number.isFinite(rawCoarseOpt) && rawCoarseOpt > 0 ? Math.floor(rawCoarseOpt) : defaultCoarseCap;
    const coarseCap = Math.max(minCoarseCap, Math.min(64, resolvedCoarseOpt));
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
            const stripMetaTags = (raw) => {
                let cur = raw;
                const metaTagRe = /<\s*\/?\s*(?:kb-memory|kb-artifact|kb-wait|system|developer)\b[^>]*>/gi;
                for (let pass = 0; pass < 8; pass += 1) {
                    const next = cur.replace(metaTagRe, "");
                    if (next === cur)
                        break;
                    cur = next;
                }
                return cur;
            };
            const safeRawDesc = stripMetaTags(String(effMeta.description || tool.name).replace(ZERO_WIDTH_OR_BIDI_META_RE, ""))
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
//# sourceMappingURL=mcp-discovery.js.map