// HippoRAG 2 (arXiv:2502.14802) Associative Multi-Hop Retrieval via Personalized PageRank (PPR)
// over a bipartite entity–passage graph (connecting RBI policies → banking instruments →
// Basel/PSL rules → Mains descriptive angles) while preserving exact factual lookup precision.
// Pure zero-dependency module (safe across Node, Workers, and Browsers).
const HIPPO_STOPWORDS = new Set([
    "the", "and", "for", "with", "that", "this", "from", "what", "when", "where", "which",
    "who", "why", "how", "into", "over", "under", "about", "after", "before", "between",
    "does", "did", "are", "was", "were", "have", "has", "had", "will", "would", "can",
    "could", "should", "not", "all", "any", "both", "each", "more", "most", "other",
    "some", "such", "only", "also", "than", "then", "too", "very", "just", "explain",
    "describe", "discuss", "list", "show", "give", "tell", "find", "check", "current",
    "latest", "today", "now", "note", "notes", "part", "file", "chat", "study", "unit",
    "question", "questions", "answer", "bank", "banks", "banking", "india", "indian",
    "sbi", "po", "exam", "prelims", "mains", "general", "awareness", "ga",
]);
const EXACT_LOOKUP_RE = /\b(?:current|latest|exact|today'?s?|value\s+of|what\s+is|define|full\s+form|headquarters?|ceo|md|governor|chairman|section\s+\d+[a-z]*|article\s+\d+[a-z]*|limit\s+(?:of|for)|cap\s+(?:on|for)|percentage\s+of|rate\s+of|effective\s+date|launched\s+(?:in|on)|year\s+of)\b/i;
const MULTI_HOP_RE = /\b(?:impact|impacts|affect|affects|effect|effects|transmission|channel|channels|mechanism|ripple|cascade|implication|implications|consequence|consequences|descriptive|essay|letter|precis|compare|contrast|difference\s+between|relationship|interlink|linkage|connect|connected|connecting|how\s+does|how\s+do|why\s+does|why\s+do|through\s+which|leads?\s+to|results?\s+in|balance\s+between|trade[- ]?off|challenges?|measures?|reforms?|evaluate|critically|analyze|analyse)\b/i;
const ACRONYM_OR_CODE_RE = /^(?:[a-z]{2,8}|\d+[a-z]?|[a-z]+-\d+[a-z]?|basel-[ivx\d]+|section-\d+[a-z]*)$/;
/**
 * Curated SBI PO / RBI banking-domain associative entity chains (HippoRAG 2 synonymy/bridge prior):
 * RBI policies → impacted banking instruments → Basel/PSL regulatory rules → Mains descriptive angles.
 */
export const DEFAULT_BANKING_ASSOCIATIVE_CHAINS = {
    rbi: [
        { to: "mpc", w: 0.90, rel: "governs" },
        { to: "monetary-policy", w: 0.90, rel: "sets" },
        { to: "basel-iii", w: 0.72, rel: "enforces" },
        { to: "psl", w: 0.74, rel: "mandates" },
        { to: "pca", w: 0.68, rel: "supervises" },
        { to: "cbdc", w: 0.62, rel: "issues" },
    ],
    mpc: [
        { to: "repo-rate", w: 0.92, rel: "decides" },
        { to: "sdf", w: 0.80, rel: "corridor" },
        { to: "msf", w: 0.80, rel: "corridor" },
        { to: "inflation-targeting", w: 0.86, rel: "mandate" },
        { to: "cpi", w: 0.78, rel: "target_index" },
        { to: "section-45zb", w: 0.70, rel: "statutory" },
    ],
    "monetary-policy": [
        { to: "repo-rate", w: 0.92, rel: "instrument" },
        { to: "crr", w: 0.82, rel: "instrument" },
        { to: "slr", w: 0.82, rel: "instrument" },
        { to: "omo", w: 0.76, rel: "instrument" },
        { to: "monetary-transmission", w: 0.86, rel: "outcome" },
        { to: "inflation-targeting", w: 0.80, rel: "objective" },
    ],
    "repo-rate": [
        { to: "eblr", w: 0.90, rel: "transmits_to" },
        { to: "mclr", w: 0.82, rel: "transmits_to" },
        { to: "sdf", w: 0.84, rel: "laf_corridor" },
        { to: "msf", w: 0.84, rel: "laf_corridor" },
        { to: "nim", w: 0.76, rel: "impacts" },
        { to: "monetary-transmission", w: 0.84, rel: "drives" },
    ],
    repo: [
        { to: "repo-rate", w: 0.95, rel: "alias" },
        { to: "eblr", w: 0.86, rel: "transmits_to" },
        { to: "sdf", w: 0.80, rel: "laf_corridor" },
        { to: "msf", w: 0.80, rel: "laf_corridor" },
    ],
    sdf: [
        { to: "laf", w: 0.88, rel: "floor" },
        { to: "repo-rate", w: 0.84, rel: "corridor" },
        { to: "reverse-repo", w: 0.82, rel: "contrasts_with" },
        { to: "liquidity", w: 0.80, rel: "absorbs" },
    ],
    msf: [
        { to: "laf", w: 0.88, rel: "ceiling" },
        { to: "repo-rate", w: 0.84, rel: "corridor" },
        { to: "slr", w: 0.76, rel: "carve_out" },
        { to: "bank-rate", w: 0.82, rel: "aligned_with" },
    ],
    crr: [
        { to: "ndtl", w: 0.90, rel: "base" },
        { to: "liquidity", w: 0.84, rel: "drains" },
        { to: "nim", w: 0.72, rel: "impacts" },
        { to: "monetary-transmission", w: 0.74, rel: "channel" },
    ],
    slr: [
        { to: "ndtl", w: 0.90, rel: "base" },
        { to: "g-sec", w: 0.86, rel: "held_as" },
        { to: "lcr", w: 0.82, rel: "overlaps_with" },
        { to: "t-bills", w: 0.78, rel: "held_as" },
    ],
    ndtl: [
        { to: "crr", w: 0.88, rel: "determines" },
        { to: "slr", w: 0.88, rel: "determines" },
        { to: "lcr", w: 0.70, rel: "liquidity_link" },
    ],
    eblr: [
        { to: "mclr", w: 0.84, rel: "successor" },
        { to: "nim", w: 0.80, rel: "impacts" },
        { to: "msme-credit", w: 0.76, rel: "prices" },
        { to: "monetary-transmission", w: 0.88, rel: "accelerates" },
    ],
    mclr: [
        { to: "eblr", w: 0.82, rel: "benchmark_shift" },
        { to: "nim", w: 0.78, rel: "impacts" },
        { to: "deposit-rates", w: 0.74, rel: "funding_cost" },
    ],
    nim: [
        { to: "casa", w: 0.80, rel: "funding_mix" },
        { to: "npa", w: 0.76, rel: "eroded_by" },
        { to: "credit-growth", w: 0.74, rel: "driver" },
        { to: "basel-iii", w: 0.64, rel: "capital_return" },
    ],
    "g-sec": [
        { to: "slr", w: 0.84, rel: "eligible" },
        { to: "omo", w: 0.82, rel: "traded_in" },
        { to: "lcr", w: 0.78, rel: "hqla" },
        { to: "yield-curve", w: 0.76, rel: "benchmark" },
    ],
    omo: [
        { to: "g-sec", w: 0.86, rel: "uses" },
        { to: "liquidity", w: 0.86, rel: "manages" },
        { to: "yield-curve", w: 0.72, rel: "signals" },
    ],
    "basel-iii": [
        { to: "crar", w: 0.94, rel: "mandates" },
        { to: "cet1", w: 0.88, rel: "tier1" },
        { to: "lcr", w: 0.86, rel: "liquidity" },
        { to: "nsfr", w: 0.82, rel: "funding" },
        { to: "ccb", w: 0.80, rel: "buffer" },
        { to: "pca", w: 0.76, rel: "trigger" },
        { to: "rwa", w: 0.82, rel: "denominator" },
        { to: "msme-credit", w: 0.68, rel: "risk_weight_effect" },
    ],
    crar: [
        { to: "basel-iii", w: 0.90, rel: "framework" },
        { to: "cet1", w: 0.86, rel: "component" },
        { to: "rwa", w: 0.84, rel: "denominator" },
        { to: "pca", w: 0.80, rel: "threshold" },
        { to: "npa", w: 0.76, rel: "pressure" },
        { to: "provisioning", w: 0.72, rel: "absorbs" },
    ],
    lcr: [
        { to: "slr", w: 0.80, rel: "carve_out" },
        { to: "hqla", w: 0.86, rel: "numerator" },
        { to: "nsfr", w: 0.82, rel: "pair_ratio" },
        { to: "basel-iii", w: 0.84, rel: "framework" },
    ],
    psl: [
        { to: "anbc", w: 0.94, rel: "base" },
        { to: "msme-credit", w: 0.88, rel: "sub_sector" },
        { to: "financial-inclusion", w: 0.88, rel: "descriptive_angle" },
        { to: "pslc", w: 0.80, rel: "trading_tool" },
        { to: "ridf", w: 0.80, rel: "shortfall_penalty" },
        { to: "agriculture", w: 0.78, rel: "sub_sector" },
        { to: "climate-finance", w: 0.68, rel: "renewable_energy" },
        { to: "npa", w: 0.66, rel: "asset_quality" },
    ],
    anbc: [
        { to: "psl", w: 0.92, rel: "denominator" },
        { to: "ceobe", w: 0.84, rel: "alternative" },
    ],
    npa: [
        { to: "provisioning", w: 0.88, rel: "requires" },
        { to: "pcr", w: 0.84, rel: "coverage" },
        { to: "pca", w: 0.82, rel: "trigger" },
        { to: "ibc", w: 0.82, rel: "resolution" },
        { to: "narcl", w: 0.76, rel: "bad_bank" },
        { to: "sarfaesi", w: 0.76, rel: "recovery" },
        { to: "crar", w: 0.74, rel: "erodes" },
        { to: "asset-quality", w: 0.84, rel: "descriptive_angle" },
    ],
    pca: [
        { to: "crar", w: 0.88, rel: "indicator" },
        { to: "npa", w: 0.86, rel: "indicator" },
        { to: "leverage-ratio", w: 0.78, rel: "indicator" },
        { to: "basel-iii", w: 0.72, rel: "framework" },
    ],
    nbfc: [
        { to: "scale-based-regulation", w: 0.88, rel: "framework" },
        { to: "co-lending", w: 0.82, rel: "psl_link" },
        { to: "psl", w: 0.72, rel: "on_lending" },
        { to: "financial-inclusion", w: 0.76, rel: "descriptive_angle" },
        { to: "crar", w: 0.70, rel: "capital_norm" },
    ],
    "monetary-transmission": [
        { to: "eblr", w: 0.86, rel: "channel" },
        { to: "mclr", w: 0.80, rel: "channel" },
        { to: "inflation-targeting", w: 0.82, rel: "goal" },
        { to: "credit-growth", w: 0.78, rel: "macro_effect" },
    ],
    "financial-inclusion": [
        { to: "psl", w: 0.84, rel: "policy_lever" },
        { to: "msme-credit", w: 0.80, rel: "pillar" },
        { to: "upi", w: 0.80, rel: "digital_rail" },
        { to: "cbdc", w: 0.72, rel: "innovation" },
        { to: "pmjdy", w: 0.82, rel: "flagship" },
        { to: "digital-lending", w: 0.74, rel: "extension" },
    ],
    "msme-credit": [
        { to: "psl", w: 0.86, rel: "eligible" },
        { to: "cgtmse", w: 0.82, rel: "guarantee" },
        { to: "treds", w: 0.78, rel: "receivables" },
        { to: "financial-inclusion", w: 0.80, rel: "descriptive_angle" },
    ],
    cbdc: [
        { to: "e-rupee", w: 0.90, rel: "alias" },
        { to: "upi", w: 0.78, rel: "interoperability" },
        { to: "monetary-policy", w: 0.70, rel: "transmission_impact" },
        { to: "financial-inclusion", w: 0.76, rel: "descriptive_angle" },
    ],
    "climate-finance": [
        { to: "green-deposits", w: 0.84, rel: "instrument" },
        { to: "psl", w: 0.74, rel: "renewable_quota" },
        { to: "rbi", w: 0.70, rel: "guidance" },
        { to: "esg", w: 0.76, rel: "framework" },
    ],
    "digital-lending": [
        { to: "fintech", w: 0.82, rel: "ecosystem" },
        { to: "kfs", w: 0.80, rel: "disclosure" },
        { to: "nbfc", w: 0.74, rel: "regulated_entity" },
        { to: "financial-inclusion", w: 0.74, rel: "descriptive_angle" },
    ],
};
function clampFinite(value, fallback = 0) {
    return Number.isFinite(value) ? value : fallback;
}
export function normalizeHippoEntityTerm(raw) {
    const cleaned = String(raw || "")
        .toLowerCase()
        .replace(/[\u2013\u2014_/]+/g, "-")
        .replace(/[^a-z0-9.\-%]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^[.\-%]+|[.\-%]+$/g, "");
    if (!cleaned || cleaned.length < 2 || cleaned.length > 48)
        return "";
    if (HIPPO_STOPWORDS.has(cleaned))
        return "";
    if (/^\d+$/.test(cleaned) && cleaned.length <= 2)
        return "";
    return cleaned;
}
export function canonicalizeTopicPassageId(rawId) {
    const s = String(rawId || "").trim();
    if (!s)
        return "";
    if (s.startsWith("t:") || s.startsWith("g:"))
        return s;
    if (s.startsWith("__general__::"))
        return `g:${s.slice("__general__::".length)}`;
    return `t:${s}`;
}
export function unpackPassageId(pid) {
    if (pid.startsWith("g:"))
        return { rawId: pid.slice(2), isTopic: false, isGeneral: true };
    if (pid.startsWith("t:"))
        return { rawId: pid.slice(2), isTopic: true, isGeneral: false };
    return { rawId: pid, isTopic: true, isGeneral: false };
}
/**
 * Classify whether a query favors exact factual lookup (high restart alpha, conservative hops)
 * or associative multi-hop retrieval (lower restart alpha, entity-chain + 2-3 hop diffusion).
 */
export function classifyHippoQueryMode({ query = "", rawQ = "", intent = "", seedEntities = [], } = {}) {
    const text = `${String(query || "")} ${String(rawQ || "")}`.trim();
    const intentLow = String(intent || "").toLowerCase();
    const isDescriptiveIntent = intentLow.includes("descriptive") ||
        intentLow.includes("synth") ||
        intentLow.includes("essay") ||
        intentLow.includes("multi_hop") ||
        intentLow.includes("mains");
    const hasMultiHopCue = MULTI_HOP_RE.test(text);
    const hasExactCue = EXACT_LOOKUP_RE.test(text);
    const wordCount = text ? text.split(/\s+/).filter(Boolean).length : 0;
    const distinctSeeds = new Set((Array.isArray(seedEntities) ? seedEntities : [])
        .map(s => normalizeHippoEntityTerm(s))
        .filter(Boolean)).size;
    if (isDescriptiveIntent || hasMultiHopCue)
        return "multi_hop";
    if (distinctSeeds >= 3 && !hasExactCue)
        return "multi_hop";
    if (hasExactCue && distinctSeeds <= 2 && wordCount <= 9)
        return "exact_lookup";
    if (wordCount >= 10 && distinctSeeds >= 2)
        return "multi_hop";
    return "exact_lookup";
}
function entitySpecificityWeight(normTerm, source) {
    let base = source === "explicit" ? 1.35 : source === "prompt_prf" ? 1.2 : 0.9;
    if (normTerm.includes("-"))
        base += 0.3;
    if (ACRONYM_OR_CODE_RE.test(normTerm) && normTerm.length <= 6)
        base += 0.25;
    if (DEFAULT_BANKING_ASSOCIATIVE_CHAINS[normTerm])
        base += 0.2;
    return base;
}
/**
 * Unify explicit seedEntities, PromptPRF entities extracted by server-web-search-mcp.mjs,
 * and salient query tokens into weighted personalization seeds.
 */
export function extractSeedEntitiesFromInputs({ seedEntities = [], promptPrfEntities = [], queryTokens = [], rawQ = "", maxSeeds = 16, } = {}) {
    const best = new Map();
    const register = (raw, source, mult = 1.0) => {
        const norm = normalizeHippoEntityTerm(raw);
        if (!norm)
            return;
        const w = entitySpecificityWeight(norm, source) * mult;
        const prev = best.get(norm);
        if (!prev || w > prev.weight) {
            best.set(norm, { term: norm, weight: Number(w.toFixed(4)), source });
        }
        else if (prev.source === "query_token" && source !== "query_token") {
            best.set(norm, { term: norm, weight: Number(Math.max(prev.weight, w).toFixed(4)), source });
        }
        // Also index constituent words of multi-word/hyphenated phrases only when meaningful
        if (norm.includes("-")) {
            const parts = norm.split("-").filter(Boolean);
            if (parts.length === 2 && !/^(basel|section|article)$/.test(parts[0])) {
                for (const p of parts) {
                    if (p.length >= 3 && !HIPPO_STOPWORDS.has(p) && DEFAULT_BANKING_ASSOCIATIVE_CHAINS[p]) {
                        const subW = entitySpecificityWeight(p, source) * mult * 0.72;
                        const prevSub = best.get(p);
                        if (!prevSub || subW > prevSub.weight) {
                            best.set(p, { term: p, weight: Number(subW.toFixed(4)), source });
                        }
                    }
                }
            }
        }
    };
    for (const s of Array.isArray(seedEntities) ? seedEntities : []) {
        register(String(s || ""), "explicit", 1.0);
    }
    for (const p of Array.isArray(promptPrfEntities) ? promptPrfEntities : []) {
        register(String(p || ""), "prompt_prf", 1.0);
    }
    for (const t of Array.isArray(queryTokens) ? queryTokens : []) {
        register(String(t || ""), "query_token", 1.0);
    }
    if (rawQ) {
        const low = String(rawQ).toLowerCase();
        for (const chainKey of Object.keys(DEFAULT_BANKING_ASSOCIATIVE_CHAINS)) {
            const phrase = chainKey.replace(/-/g, " ");
            if (chainKey.includes("-") && (low.includes(chainKey) || low.includes(phrase))) {
                register(chainKey, "query_token", 1.15);
            }
        }
    }
    return Array.from(best.values())
        .sort((a, b) => b.weight - a.weight || a.term.localeCompare(b.term))
        .slice(0, Math.max(1, maxSeeds));
}
/**
 * Merge any pre-built bipartite entity–passage graph (from semantic.py / catalog.json)
 * with runtime signals from entityBridge, loadedShards items, topic keywords, and
 * curated banking associative chains so PPR works both offline and on live MCP shards.
 */
export function buildBipartiteEntityPassageGraph({ existingGraph = null, entityBridge = null, topicGraph = null, loadedShards = [], allTopics = [], generalShards = [], includeDefaultChains = true, maxEntitiesPerPassage = 24, maxPassagesPerEntity = 40, } = {}) {
    const e2p = new Map();
    const p2e = new Map();
    const chains = new Map();
    const addEP = (rawEntity, rawPassage, weight, kind = "mention", docId) => {
        const entity = normalizeHippoEntityTerm(rawEntity);
        const passage = canonicalizeTopicPassageId(rawPassage);
        if (!entity || !passage || !Number.isFinite(weight) || weight <= 0)
            return;
        let pm = e2p.get(entity);
        if (!pm) {
            pm = new Map();
            e2p.set(entity, pm);
        }
        const prevP = pm.get(passage);
        if (!prevP || weight > prevP.w) {
            pm.set(passage, { id: passage, w: Number(weight.toFixed(4)), kind, ...(docId ? { doc_id: docId } : {}) });
        }
        let em = p2e.get(passage);
        if (!em) {
            em = new Map();
            p2e.set(passage, em);
        }
        const prevE = em.get(entity);
        if (!prevE || weight > prevE.w) {
            em.set(entity, { entity, w: Number(weight.toFixed(4)), kind });
        }
    };
    const addChain = (rawFrom, rawTo, weight, rel = "related") => {
        const from = normalizeHippoEntityTerm(rawFrom);
        const to = normalizeHippoEntityTerm(rawTo);
        if (!from || !to || from === to || !Number.isFinite(weight) || weight <= 0)
            return;
        let tm = chains.get(from);
        if (!tm) {
            tm = new Map();
            chains.set(from, tm);
        }
        const prev = tm.get(to);
        if (!prev || weight > prev.w) {
            tm.set(to, { to, w: Number(weight.toFixed(4)), rel });
        }
    };
    const validTopicKeys = new Set();
    for (const t of allTopics) {
        const tk = String(t?.topic_key || "").trim();
        if (tk)
            validTopicKeys.add(tk);
    }
    const validGeneralIds = new Set();
    for (const g of generalShards) {
        const sid = String(g?.shard_id || "").trim();
        if (sid)
            validGeneralIds.add(sid);
    }
    const remapExistingPid = (rawPid) => {
        const pid = canonicalizeTopicPassageId(rawPid);
        if (!pid)
            return "";
        if (pid.startsWith("g:"))
            return pid;
        const tk = pid.slice(2);
        if (tk.startsWith("core/") && validGeneralIds.has("core") && !validTopicKeys.has(tk))
            return "g:core";
        if ((tk.endsWith("/document") || tk.includes("compendium")) && validGeneralIds.has("compendiums") && !validTopicKeys.has(tk)) {
            return "g:compendiums";
        }
        return pid;
    };
    // 1. Seed from pre-built semantic.py / catalog.json bipartite graph if provided
    if (existingGraph && typeof existingGraph === "object") {
        const rawE2P = existingGraph.entity_to_passages || {};
        for (const [ent, edges] of Object.entries(rawE2P)) {
            if (!Array.isArray(edges))
                continue;
            for (const edge of edges) {
                if (edge && edge.id) {
                    const pid = remapExistingPid(edge.id);
                    if (pid)
                        addEP(ent, pid, clampFinite(Number(edge.w || 0.7), 0.7), edge.kind || "graph", edge.doc_id);
                }
            }
        }
        const rawP2E = existingGraph.passage_to_entities || {};
        for (const [rawPid, edges] of Object.entries(rawP2E)) {
            if (!Array.isArray(edges))
                continue;
            const pid = remapExistingPid(rawPid);
            if (!pid)
                continue;
            for (const edge of edges) {
                if (edge && edge.entity)
                    addEP(edge.entity, pid, clampFinite(Number(edge.w || 0.7), 0.7), edge.kind || "graph");
            }
        }
        const rawChains = existingGraph.entity_chains || {};
        for (const [src, edges] of Object.entries(rawChains)) {
            if (!Array.isArray(edges))
                continue;
            for (const edge of edges) {
                if (edge && edge.to)
                    addChain(src, edge.to, clampFinite(Number(edge.w || 0.65), 0.65), edge.rel || "chain");
            }
        }
    }
    // 2. Fold in O(1) entity_bridge pointers
    if (entityBridge && Array.isArray(entityBridge.shards) && entityBridge.entries && typeof entityBridge.entries === "object") {
        const shards = entityBridge.shards;
        for (const [tok, postings] of Object.entries(entityBridge.entries)) {
            if (!Array.isArray(postings))
                continue;
            for (const posting of postings) {
                let shIdx = -1;
                let tier = 1;
                if (typeof posting === "number") {
                    shIdx = posting;
                }
                else if (Array.isArray(posting) && typeof posting[0] === "number") {
                    shIdx = posting[0];
                    tier = Number(posting[1] ?? 1) || 1;
                }
                else if (posting && typeof posting === "object") {
                    const obj = posting;
                    shIdx = typeof obj.shard === "number" ? obj.shard : typeof obj.idx === "number" ? obj.idx : -1;
                    tier = Number(obj.tier ?? 1) || 1;
                }
                const code = shIdx >= 0 && shIdx < shards.length ? shards[shIdx] : "";
                if (!code)
                    continue;
                const w = tier >= 2 ? 0.92 : tier === 1 ? 0.74 : 0.56;
                addEP(tok, code, w, "bridge");
            }
        }
    }
    // 3. Fold in topic & general shard catalog metadata (keywords & title tokens)
    for (const t of allTopics) {
        const tk = String(t?.topic_key || "").trim();
        if (!tk)
            continue;
        const pid = `t:${tk}`;
        for (const kw of t.keywords || [])
            addEP(kw, pid, 0.78, "keyword");
        if (t.title) {
            for (const rawWord of String(t.title).split(/[\s,;:()/&|]+/)) {
                addEP(rawWord, pid, 0.68, "title");
            }
        }
    }
    for (const g of generalShards) {
        const sid = String(g?.shard_id || "").trim();
        if (!sid)
            continue;
        const pid = `g:${sid}`;
        for (const kw of g.keywords || [])
            addEP(kw, pid, 0.74, "keyword");
        if (g.title) {
            for (const rawWord of String(g.title).split(/[\s,;:()/&|]+/)) {
                addEP(rawWord, pid, 0.62, "title");
            }
        }
    }
    const resolveLoadedItemPassageId = (sh, it) => {
        const explicitSid = String(sh?.shard_id || sh?.shardId || it?.shard_id || "").trim();
        if (explicitSid) {
            return explicitSid.startsWith("g:") || explicitSid.startsWith("t:") ? explicitSid : `g:${explicitSid}`;
        }
        if (it.is_kb_pattern)
            return "g:patterns";
        if (it.is_compendium ||
            it.granularity === "chapter" ||
            String(it.doc_id || "").startsWith("kb/")) {
            return "g:compendiums";
        }
        if (it.is_web_evidence ||
            it.delta_layer === "web_verified_delta" ||
            it.delta_layer === "authority_prefetched") {
            return "g:live_web";
        }
        const tk = String(it?.topic_key || "").trim();
        if (tk && (!validTopicKeys.size || validTopicKeys.has(tk))) {
            return `t:${tk}`;
        }
        if (it.kind === "distilled" || it.subject === "distilled")
            return "g:distilled";
        if (it.kind === "core" || it.subject === "core" || it.subject === "core-semantic")
            return "g:core";
        if (validGeneralIds.has("misc"))
            return "g:misc";
        return "";
    };
    // 4. Fold in live loaded shard items (concepts, archetypes, hooks, PromptPRF entities, banking chains)
    for (const sh of loadedShards) {
        for (const it of sh?.items || []) {
            const pid = resolveLoadedItemPassageId(sh, it);
            if (!pid)
                continue;
            for (const c of it.concepts || [])
                addEP(c, pid, 0.92, "concept", it.doc_id);
            for (const h of it.hooks || [])
                addEP(h, pid, 0.85, "hook", it.doc_id);
            for (const a of it.archetypes || [])
                addEP(a, pid, 0.80, "archetype", it.doc_id);
            for (const e of it.prfFeatures?.entities || [])
                addEP(e, pid, 0.95, "prompt_prf", it.doc_id);
            for (const s of it.subtypes || [])
                addEP(s, pid, 0.72, "subtype", it.doc_id);
            for (const sec of it.sections || [])
                addEP(sec, pid, 0.70, "section", it.doc_id);
            for (const k of (it.keywords || []).slice(0, 12))
                addEP(k, pid, 0.65, "keyword", it.doc_id);
            const hay = [
                String(it.title || ""),
                String(it.summary || "").slice(0, 600),
                ...(it.concepts || []),
                ...(it.sections || []).slice(0, 4),
            ]
                .join(" ")
                .toLowerCase();
            if (hay.trim()) {
                for (const chainKey of Object.keys(DEFAULT_BANKING_ASSOCIATIVE_CHAINS)) {
                    if (chainKey.includes("-")) {
                        const phrase = chainKey.replace(/-/g, " ");
                        if (hay.includes(chainKey) || hay.includes(phrase)) {
                            addEP(chainKey, pid, 0.92, "domain_entity", it.doc_id);
                        }
                    }
                    else if (new RegExp(`\\b${chainKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(hay)) {
                        addEP(chainKey, pid, 0.86, "domain_entity", it.doc_id);
                    }
                }
            }
            // Bridge DeltaMem live_web items back to their base syllabus topic node when known
            const baseTk = String(it.base_topic_key || "").trim();
            if (baseTk && pid !== `t:${baseTk}` && (!validTopicKeys.size || validTopicKeys.has(baseTk))) {
                const baseWeight = 0.78 * Math.max(0.5, Math.min(1, Number(it.base_match_score ?? 0.8)));
                const basePid = `t:${baseTk}`;
                for (const e of it.prfFeatures?.entities || [])
                    addEP(e, basePid, baseWeight, "delta_bridge", it.doc_id);
                for (const c of it.concepts || [])
                    addEP(c, basePid, baseWeight * 0.92, "delta_bridge", it.doc_id);
            }
        }
    }
    // 5. Connect topicGraph edges as latent co-mention bridges only when both endpoints have entities (optional)
    if (topicGraph && typeof topicGraph === "object") {
        for (const [srcRaw, edges] of Object.entries(topicGraph)) {
            if (!Array.isArray(edges))
                continue;
            const srcPid = canonicalizeTopicPassageId(srcRaw);
            const srcEnts = p2e.get(srcPid);
            if (!srcEnts || !srcEnts.size)
                continue;
            const topSrc = Array.from(srcEnts.values())
                .sort((a, b) => b.w - a.w)
                .slice(0, 3);
            for (const edge of edges) {
                const sc = Number(edge?.score || 0);
                if (sc < 0.68)
                    continue;
                const tgtRaw = edge?.topic_key ? `t:${edge.topic_key}` : edge?.shard_id ? `g:${edge.shard_id}` : "";
                if (!tgtRaw)
                    continue;
                const tgtEnts = p2e.get(tgtRaw);
                if (!tgtEnts || !tgtEnts.size)
                    continue;
                const topTgt = Array.from(tgtEnts.values())
                    .sort((a, b) => b.w - a.w)
                    .slice(0, 2);
                for (const se of topSrc) {
                    for (const te of topTgt) {
                        if (se.entity !== te.entity) {
                            addChain(se.entity, te.entity, sc * 0.45, "topic_bridge");
                        }
                    }
                }
            }
        }
    }
    // 6. Add curated banking associative chains (both forward and softer reverse edges)
    if (includeDefaultChains) {
        for (const [src, edges] of Object.entries(DEFAULT_BANKING_ASSOCIATIVE_CHAINS)) {
            for (const edge of edges) {
                addChain(src, edge.to, edge.w, edge.rel || "banking_chain");
                addChain(edge.to, src, Number((edge.w * 0.62).toFixed(4)), `${edge.rel || "banking_chain"}_rev`);
            }
        }
    }
    // 7. Trim degree bounds and compute specificity IDF (HippoRAG 2 node-specificity dampening)
    const entityToPassagesOut = {};
    const passageToEntitiesOut = {};
    const allPassageSet = new Set(p2e.keys());
    const totalPassages = Math.max(1, allPassageSet.size);
    const entityIdf = { ...(existingGraph?.entity_idf || {}) };
    let edgeCount = 0;
    for (const [ent, pm] of e2p.entries()) {
        const kept = Array.from(pm.values())
            .sort((a, b) => b.w - a.w || a.id.localeCompare(b.id))
            .slice(0, maxPassagesPerEntity);
        if (!kept.length)
            continue;
        entityToPassagesOut[ent] = kept;
        edgeCount += kept.length;
        if (!(ent in entityIdf)) {
            entityIdf[ent] = Number(Math.log(1 + totalPassages / (1 + kept.length)).toFixed(4));
        }
    }
    for (const [pid, em] of p2e.entries()) {
        const kept = Array.from(em.values())
            .filter(e => Boolean(entityToPassagesOut[e.entity]))
            .sort((a, b) => b.w - a.w || a.entity.localeCompare(b.entity))
            .slice(0, maxEntitiesPerPassage);
        if (kept.length)
            passageToEntitiesOut[pid] = kept;
    }
    const entityChainsOut = {};
    let chainEdgeCount = 0;
    for (const [src, tm] of chains.entries()) {
        const kept = Array.from(tm.values())
            .sort((a, b) => b.w - a.w || a.to.localeCompare(b.to))
            .slice(0, 10);
        if (!kept.length)
            continue;
        entityChainsOut[src] = kept;
        chainEdgeCount += kept.length;
    }
    const entitiesSet = new Set([
        ...Object.keys(entityToPassagesOut),
        ...Object.keys(entityChainsOut),
    ]);
    for (const cList of Object.values(entityChainsOut)) {
        for (const c of cList)
            entitiesSet.add(c.to);
    }
    const entities = Array.from(entitiesSet).sort();
    const passages = Object.keys(passageToEntitiesOut).sort();
    return {
        version: 1,
        entities,
        passages,
        entity_to_passages: entityToPassagesOut,
        passage_to_entities: passageToEntitiesOut,
        entity_chains: entityChainsOut,
        entity_idf: entityIdf,
        stats: {
            entity_count: entities.length,
            passage_count: passages.length,
            edge_count: edgeCount,
            chain_edge_count: chainEdgeCount,
        },
    };
}
/**
 * Deterministic power-iteration Personalized PageRank (HippoRAG 2) over a bipartite
 * entity–passage graph (with optional entity→entity associative chain edges).
 *
 *   p^(t+1) = alpha * s + (1 - alpha) * P^T p^(t)
 *
 * Returns ranked passages with hopDepth, top contributing viaEntities, and probability mass.
 */
export function runHippoRagPpr({ graph, seedEntities = [], seedPassages = [], mode = "multi_hop", alpha, maxIterations = 24, tolerance = 1e-5, topK = 24, chainTransitionShare, entityPassageWeight = 1.0, }) {
    const effAlpha = clampFinite(typeof alpha === "number" ? alpha : mode === "exact_lookup" ? 0.68 : 0.42, 0.45);
    const clampedAlpha = Math.max(0.15, Math.min(0.92, effAlpha));
    const effChainShare = clampFinite(typeof chainTransitionShare === "number" ? chainTransitionShare : mode === "exact_lookup" ? 0.25 : 0.52, 0.4);
    const e2p = graph?.entity_to_passages || {};
    const p2e = graph?.passage_to_entities || {};
    const chains = graph?.entity_chains || {};
    const idfMap = graph?.entity_idf || {};
    // Build unified node index: 0..E-1 = entities, E..E+P-1 = passages
    const entitySet = new Set();
    const passageSet = new Set();
    for (const [e, list] of Object.entries(e2p)) {
        entitySet.add(e);
        for (const edge of list || [])
            passageSet.add(edge.id);
    }
    for (const [p, list] of Object.entries(p2e)) {
        passageSet.add(p);
        for (const edge of list || [])
            entitySet.add(edge.entity);
    }
    for (const [e, list] of Object.entries(chains)) {
        entitySet.add(e);
        for (const edge of list || [])
            entitySet.add(edge.to);
    }
    const normalizedSeedEntities = [];
    for (const se of seedEntities || []) {
        if (typeof se === "string") {
            const term = normalizeHippoEntityTerm(se);
            if (term)
                normalizedSeedEntities.push({ term, weight: entitySpecificityWeight(term, "prompt_prf"), source: "prompt_prf" });
        }
        else if (se && se.term) {
            const term = normalizeHippoEntityTerm(se.term);
            if (term)
                normalizedSeedEntities.push({ term, weight: Math.max(0.05, clampFinite(se.weight, 1)), source: se.source || "explicit" });
        }
    }
    const normalizedSeedPassages = [];
    for (const sp of seedPassages || []) {
        if (typeof sp === "string") {
            const id = canonicalizeTopicPassageId(sp);
            if (id)
                normalizedSeedPassages.push({ id, weight: 0.75 });
        }
        else if (sp && sp.id) {
            const id = canonicalizeTopicPassageId(sp.id);
            if (id)
                normalizedSeedPassages.push({ id, weight: Math.max(0.05, clampFinite(sp.weight ?? 0.75, 0.75)) });
        }
    }
    const activeSeedEntityNames = [];
    const activeSeedPassageIds = [];
    for (const se of normalizedSeedEntities) {
        if (entitySet.has(se.term))
            activeSeedEntityNames.push(se.term);
    }
    for (const sp of normalizedSeedPassages) {
        if (passageSet.has(sp.id))
            activeSeedPassageIds.push(sp.id);
    }
    const entityList = Array.from(entitySet);
    const passageList = Array.from(passageSet);
    const numEntities = entityList.length;
    const numPassages = passageList.length;
    const N = numEntities + numPassages;
    const emptyMeta = {
        active: false,
        mode,
        alpha: Number(clampedAlpha.toFixed(4)),
        iterations: 0,
        converged: true,
        l1Delta: 0,
        seedEntities: Array.from(new Set(activeSeedEntityNames)),
        seedPassages: Array.from(new Set(activeSeedPassageIds)),
        multiHopCount: 0,
        graphEntityCount: numEntities,
        graphPassageCount: numPassages,
        graphEdgeCount: graph?.stats?.edge_count ?? 0,
        topEntitiesByTarget: {},
    };
    if (N === 0 || (!activeSeedEntityNames.length && !activeSeedPassageIds.length)) {
        return { scoresByPassage: {}, rankedPassages: [], entityScores: {}, meta: emptyMeta };
    }
    const nodeIdx = new Map();
    for (let i = 0; i < numEntities; i++)
        nodeIdx.set(`E:${entityList[i]}`, i);
    for (let i = 0; i < numPassages; i++)
        nodeIdx.set(`P:${passageList[i]}`, numEntities + i);
    // Build row-stochastic outgoing adjacency lists
    const outIdx = new Array(N);
    const outProb = new Array(N);
    for (let i = 0; i < numEntities; i++) {
        const ent = entityList[i];
        const pEdges = e2p[ent] || [];
        const cEdges = chains[ent] || [];
        const targets = [];
        const weights = [];
        const hasP = pEdges.length > 0;
        const hasC = cEdges.length > 0;
        const pBudget = hasP ? (hasC ? 1 - effChainShare : 1.0) : 0;
        const cBudget = hasC ? (hasP ? effChainShare : 1.0) : 0;
        if (hasP) {
            let pSum = 0;
            for (const edge of pEdges)
                pSum += Math.max(0.01, clampFinite(edge.w, 0.5)) * entityPassageWeight;
            if (pSum > 0) {
                for (const edge of pEdges) {
                    const j = nodeIdx.get(`P:${edge.id}`);
                    if (j === undefined)
                        continue;
                    const nw = (Math.max(0.01, clampFinite(edge.w, 0.5)) * entityPassageWeight / pSum) * pBudget;
                    targets.push(j);
                    weights.push(nw);
                }
            }
        }
        if (hasC) {
            let cSum = 0;
            for (const edge of cEdges)
                cSum += Math.max(0.01, clampFinite(edge.w, 0.5));
            if (cSum > 0) {
                for (const edge of cEdges) {
                    const j = nodeIdx.get(`E:${edge.to}`);
                    if (j === undefined)
                        continue;
                    const nw = (Math.max(0.01, clampFinite(edge.w, 0.5)) / cSum) * cBudget;
                    targets.push(j);
                    weights.push(nw);
                }
            }
        }
        outIdx[i] = targets;
        outProb[i] = weights;
    }
    for (let i = 0; i < numPassages; i++) {
        const pid = passageList[i];
        const eEdges = p2e[pid] || [];
        const targets = [];
        const weights = [];
        let eSum = 0;
        for (const edge of eEdges) {
            const idf = Math.max(0.25, clampFinite(Number(idfMap[edge.entity] ?? 1), 1));
            eSum += Math.max(0.01, clampFinite(edge.w, 0.5)) * idf;
        }
        if (eSum > 0) {
            for (const edge of eEdges) {
                const j = nodeIdx.get(`E:${edge.entity}`);
                if (j === undefined)
                    continue;
                const idf = Math.max(0.25, clampFinite(Number(idfMap[edge.entity] ?? 1), 1));
                targets.push(j);
                weights.push((Math.max(0.01, clampFinite(edge.w, 0.5)) * idf) / eSum);
            }
        }
        outIdx[numEntities + i] = targets;
        outProb[numEntities + i] = weights;
    }
    // Personalization vector s: entity seeds get primary mass (HippoRAG 2), weighted by specificity IDF
    const s = new Float64Array(N);
    const entSeedWeight = activeSeedPassageIds.length ? (mode === "exact_lookup" ? 0.65 : 0.72) : 1.0;
    const passSeedWeight = activeSeedEntityNames.length ? 1.0 - entSeedWeight : 1.0;
    let rawEntSum = 0;
    const entAccum = new Map();
    for (const se of normalizedSeedEntities) {
        const idx = nodeIdx.get(`E:${se.term}`);
        if (idx === undefined)
            continue;
        const idf = Math.max(0.35, clampFinite(Number(idfMap[se.term] ?? 1.0), 1.0));
        const w = se.weight * idf;
        entAccum.set(idx, Math.max(entAccum.get(idx) || 0, w));
    }
    for (const w of entAccum.values())
        rawEntSum += w;
    if (rawEntSum > 0) {
        for (const [idx, w] of entAccum.entries())
            s[idx] += (w / rawEntSum) * entSeedWeight;
    }
    let rawPassSum = 0;
    const passAccum = new Map();
    for (const sp of normalizedSeedPassages) {
        const idx = nodeIdx.get(`P:${sp.id}`);
        if (idx === undefined)
            continue;
        passAccum.set(idx, Math.max(passAccum.get(idx) || 0, sp.weight));
    }
    for (const w of passAccum.values())
        rawPassSum += w;
    if (rawPassSum > 0) {
        for (const [idx, w] of passAccum.entries())
            s[idx] += (w / rawPassSum) * passSeedWeight;
    }
    let sNorm = 0;
    for (let i = 0; i < N; i++)
        sNorm += s[i];
    if (sNorm <= 0) {
        return { scoresByPassage: {}, rankedPassages: [], entityScores: {}, meta: emptyMeta };
    }
    for (let i = 0; i < N; i++)
        s[i] /= sNorm;
    // Power iteration
    let p = Float64Array.from(s);
    let nextP = new Float64Array(N);
    let iterations = 0;
    let l1Delta = 1;
    let converged = false;
    const maxIter = Math.max(1, Math.min(80, maxIterations));
    for (let iter = 0; iter < maxIter; iter++) {
        iterations = iter + 1;
        nextP.fill(0);
        let danglingMass = 0;
        for (let u = 0; u < N; u++) {
            const pu = p[u];
            if (pu === 0)
                continue;
            const targets = outIdx[u];
            const probs = outProb[u];
            if (!targets || targets.length === 0) {
                danglingMass += pu;
                continue;
            }
            const scaled = (1 - clampedAlpha) * pu;
            for (let k = 0; k < targets.length; k++) {
                nextP[targets[k]] += scaled * probs[k];
            }
        }
        const restartFactor = clampedAlpha + (1 - clampedAlpha) * danglingMass;
        let delta = 0;
        for (let u = 0; u < N; u++) {
            const nv = nextP[u] + restartFactor * s[u];
            delta += Math.abs(nv - p[u]);
            nextP[u] = nv;
        }
        l1Delta = delta;
        const swap = p;
        p = nextP;
        nextP = swap;
        if (delta <= tolerance) {
            converged = true;
            break;
        }
    }
    // BFS shortest hop depth from active seeds for interpretable multi-hop provenance
    const hopDist = new Int16Array(N);
    hopDist.fill(-1);
    const queue = [];
    for (const idx of entAccum.keys()) {
        hopDist[idx] = 0;
        queue.push(idx);
    }
    for (const idx of passAccum.keys()) {
        if (hopDist[idx] === -1) {
            hopDist[idx] = 0;
            queue.push(idx);
        }
    }
    for (let head = 0; head < queue.length; head++) {
        const u = queue[head];
        const du = hopDist[u];
        if (du >= 6)
            continue;
        const targets = outIdx[u];
        for (let k = 0; k < targets.length; k++) {
            const v = targets[k];
            if (hopDist[v] === -1) {
                hopDist[v] = du + 1;
                queue.push(v);
            }
        }
    }
    // Collect entity PPR scores for top-entity attribution
    const entityScores = {};
    for (let i = 0; i < numEntities; i++) {
        if (p[i] > 1e-5) {
            entityScores[entityList[i]] = Number(p[i].toFixed(6));
        }
    }
    const seedEntitySet = new Set(activeSeedEntityNames);
    const scoresByPassage = {};
    const ranked = [];
    const topEntitiesByTarget = {};
    let multiHopCount = 0;
    for (let i = 0; i < numPassages; i++) {
        const pid = passageList[i];
        const score = p[numEntities + i];
        if (score <= 1e-6)
            continue;
        const { rawId, isTopic, isGeneral } = unpackPassageId(pid);
        const eEdges = p2e[pid] || [];
        const viaList = eEdges
            .map(edge => ({
            entity: edge.entity,
            contrib: (p[nodeIdx.get(`E:${edge.entity}`) ?? 0] || 0) * Math.max(0.1, edge.w),
            isSeed: seedEntitySet.has(edge.entity),
        }))
            .sort((a, b) => (b.isSeed ? 1 : 0) - (a.isSeed ? 1 : 0) || b.contrib - a.contrib)
            .slice(0, 3);
        const viaEntities = viaList.map(v => v.entity);
        const depth = hopDist[numEntities + i] >= 0 ? hopDist[numEntities + i] : 0;
        const viaChain = viaEntities.length > 0 && !viaEntities.some(e => seedEntitySet.has(e));
        if (depth >= 2 || viaChain)
            multiHopCount += 1;
        const viaStr = viaEntities.slice(0, 2).join(" → ");
        const reason = viaStr
            ? `PPR ${depth || 1}-hop (${mode === "multi_hop" ? "assoc" : "exact"}) via ${viaStr}`
            : `PPR ${depth || 1}-hop (${mode})`;
        const rec = {
            id: pid,
            rawId,
            isTopic,
            isGeneral,
            pprScore: Number(score.toFixed(6)),
            hopDepth: depth,
            viaEntities,
            viaChain,
            reason,
        };
        scoresByPassage[pid] = rec;
        scoresByPassage[rawId] = rec;
        topEntitiesByTarget[rawId] = viaEntities;
        ranked.push(rec);
    }
    ranked.sort((a, b) => b.pprScore - a.pprScore || a.id.localeCompare(b.id));
    const capped = ranked.slice(0, Math.max(1, topK));
    return {
        scoresByPassage,
        rankedPassages: capped,
        entityScores,
        meta: {
            active: true,
            mode,
            alpha: Number(clampedAlpha.toFixed(4)),
            iterations,
            converged,
            l1Delta: Number(l1Delta.toExponential(3)),
            seedEntities: Array.from(new Set(activeSeedEntityNames)),
            seedPassages: Array.from(new Set(activeSeedPassageIds)),
            multiHopCount,
            graphEntityCount: numEntities,
            graphPassageCount: numPassages,
            graphEdgeCount: graph?.stats?.edge_count ?? 0,
            topEntitiesByTarget,
        },
    };
}
/**
 * Score an individual shard item against HippoRAG 2 PPR entity mass so Stage-2
 * admission and RRF fusion prioritize exact multi-hop target items inside large shards.
 */
export function scoreItemAgainstPprEntities(item, entityScores, maxEntityScore = 0) {
    if (!item || !entityScores || typeof entityScores !== "object") {
        return { score: 0, matchedEntities: [] };
    }
    const entWeights = new Map();
    const register = (raw, mult) => {
        const norm = normalizeHippoEntityTerm(raw);
        if (!norm)
            return;
        const rawMass = Number(entityScores[norm] || 0);
        if (rawMass <= 0)
            return;
        const prev = entWeights.get(norm) || 0;
        const val = rawMass * mult;
        if (val > prev)
            entWeights.set(norm, val);
    };
    for (const e of item.prfFeatures?.entities || [])
        register(e, 1.0);
    for (const c of item.concepts || [])
        register(c, 0.95);
    for (const h of item.hooks || [])
        register(h, 0.85);
    for (const a of item.archetypes || [])
        register(a, 0.8);
    for (const s of item.subtypes || [])
        register(s, 0.72);
    for (const sec of item.sections || [])
        register(sec, 0.72);
    for (const k of (item.keywords || []).slice(0, 14))
        register(k, 0.68);
    if (item.title) {
        for (const tok of String(item.title).split(/[\s,;:()/&|]+/))
            register(tok, 0.75);
    }
    const hay = [
        String(item.title || ""),
        String(item.summary || "").slice(0, 500),
        ...(item.sections || []).slice(0, 4),
    ]
        .join(" ")
        .toLowerCase();
    if (hay.trim()) {
        for (const chainKey of Object.keys(DEFAULT_BANKING_ASSOCIATIVE_CHAINS)) {
            if (!(chainKey in entityScores))
                continue;
            if (chainKey.includes("-")) {
                const phrase = chainKey.replace(/-/g, " ");
                if (hay.includes(chainKey) || hay.includes(phrase))
                    register(chainKey, 0.92);
            }
            else if (new RegExp(`\\b${chainKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(hay)) {
                register(chainKey, 0.86);
            }
        }
    }
    if (!entWeights.size)
        return { score: 0, matchedEntities: [] };
    const ordered = Array.from(entWeights.entries()).sort((a, b) => b[1] - a[1]);
    const topSum = ordered.slice(0, 4).reduce((acc, [, v]) => acc + v, 0);
    let denom = maxEntityScore > 0 ? maxEntityScore : 0;
    if (denom <= 0) {
        for (const val of Object.values(entityScores)) {
            if (Number(val) > denom)
                denom = Number(val);
        }
    }
    const normScore = denom > 0 ? Math.min(1, topSum / (denom * 1.5)) : 0;
    return {
        score: Number(normScore.toFixed(4)),
        matchedEntities: ordered.slice(0, 3).map(([ent]) => ent),
    };
}
//# sourceMappingURL=hipporag-ppr.js.map