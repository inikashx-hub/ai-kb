/**
 * Project 5-layer KB tool declarations, tool trace normalization,
 * and per-role Gemini model & reasoning-depth routing helpers.
 */
import { makeThreadUid } from '../project-helpers.js';
export const KB_TOOL_NAMES = [
    'search_kb_hybrid',
    'grep_kb_corpus',
    'read_topic_mastery',
    'read_pack_section',
    'get_weak_radar_and_clusters',
];
export function getKbToolDeclarations() {
    return [
        {
            name: 'search_kb_hybrid',
            description: 'Search the 5-layer study knowledge base using Hybrid BM25F + MUVERA FDE + MRL-256 Vector Chamfer + Outcome RRF. Returns matching study packs, L1 mastery rollups, L2 digests, examiner pattern sheets, matched questions, and pack URLs.',
            parameters: {
                type: 'object',
                properties: {
                    query: {
                        type: 'string',
                        description: 'Concise search query covering the concept, trap, formula, grammar rule, or GA topic.',
                    },
                    topicKey: {
                        type: 'string',
                        description: 'Optional topic_key (e.g. sbi-po/english/adjectives) to restrict retrieval to a single topic shard.',
                    },
                    subject: {
                        type: 'string',
                        description: 'Optional subject filter (single or comma-separated): all-study, quant, reasoning, english, general-awareness.',
                    },
                    intent: {
                        type: 'string',
                        description: 'Optional retrieval profile: tutor, drill, studio_remediate, studio_problems, studio_verify_ga, or synth_verify.',
                    },
                    outcomeFilter: {
                        type: 'string',
                        description: 'Optional outcome filter: BOTTLENECK, SPEED_DRILL, CRUSHED, or WEAK (matches BOTTLENECK + SPEED_DRILL).',
                    },
                    dateFrom: {
                        type: 'string',
                        description: 'Optional inclusive start date (YYYY-MM-DD) for temporal predicate pushdown.',
                    },
                    dateTo: {
                        type: 'string',
                        description: 'Optional inclusive end date (YYYY-MM-DD) for temporal predicate pushdown.',
                    },
                    recencyDays: {
                        type: 'integer',
                        description: 'Optional rolling lookback window in days (e.g. 7, 30, 90) to restrict results to recent items.',
                    },
                    recencyBoost: {
                        type: 'number',
                        description: 'Optional soft recency decay boost weight (0 to 0.8) favoring newer study dates during ranking.',
                    },
                    exam: {
                        type: 'string',
                        description: 'Optional exam gate (e.g. sbi-po, ibps-po) applied before Stage-1 FDE routing.',
                    },
                    stage: {
                        type: 'string',
                        description: 'Optional exam stage gate (prelims, mains, descriptive, or interview) to prevent curriculum leakage.',
                    },
                    syllabusNodes: {
                        type: 'array',
                        items: { type: 'string' },
                        description: 'Optional canonical syllabus node IDs (e.g. ga-monetary-policy, quant-di-mains) for pre-retrieval bitmask filtering.',
                    },
                    topK: {
                        type: 'integer',
                        description: 'Number of top ranked results to return (1 to 8, default 5).',
                    },
                },
                required: ['query'],
            },
        },
        {
            name: 'grep_kb_corpus',
            description: 'Direct symbolic/exact corpus grep across shard metadata and markdown packs for exact numbers (Rs.20000, 6.15%, 75%), RBI Sections/Circular years, formulas, question numbers (Q#181), or guarded /regex/ patterns. Enforces SeQureDB policy filtering and registers top matching pack snippets as citable [S#] sources.',
            parameters: {
                type: 'object',
                properties: {
                    pattern: {
                        type: 'string',
                        description: 'Exact literal, numeric figure, formula, Section/Circular reference, question anchor (e.g. Q#181), or guarded /regex/ to probe directly.',
                    },
                    mode: {
                        type: 'string',
                        description: 'Match mode: auto (default symbolic + numeric normalization), literal, or regex.',
                    },
                    topicKey: {
                        type: 'string',
                        description: 'Optional topic_key to confine direct grep probing.',
                    },
                    subject: {
                        type: 'string',
                        description: 'Optional subject scope: all-study, quant, reasoning, english, general-awareness.',
                    },
                    outcomeFilter: {
                        type: 'string',
                        description: 'Optional outcome filter: BOTTLENECK, SPEED_DRILL, CRUSHED, or WEAK.',
                    },
                    exam: {
                        type: 'string',
                        description: 'Optional exam gate (e.g. sbi-po, ibps-po) applied during shard/item filtering.',
                    },
                    stage: {
                        type: 'string',
                        description: 'Optional exam stage gate: prelims, mains, descriptive, or interview.',
                    },
                    syllabusNodes: {
                        type: 'array',
                        items: { type: 'string' },
                        description: 'Optional canonical syllabus node IDs for bitmask filtering.',
                    },
                    maxPacks: {
                        type: 'integer',
                        description: 'Maximum markdown packs to scan after zero-network shard probing (1 to 16, default 10).',
                    },
                    maxMatches: {
                        type: 'integer',
                        description: 'Maximum ranked hits to return (1 to 25, default 12).',
                    },
                },
                required: ['pattern'],
            },
        },
        {
            name: 'read_topic_mastery',
            description: 'Load the L1 Topic Mastery rollup markdown for a topicKey (or omit topicKey to list available topics in the KB). Optionally pass query to isolate the highest-signal anchor/sentence sections first. Automatically registers the loaded mastery sheet as a citable [S#] source.',
            parameters: {
                type: 'object',
                properties: {
                    topicKey: {
                        type: 'string',
                        description: 'Topic key such as sbi-po/english/adjectives. Leave empty to list available topics.',
                    },
                    query: {
                        type: 'string',
                        description: 'Optional concept or rule query to extract the highest-signal section when L1 Mastery is large.',
                    },
                },
            },
        },
        {
            name: 'read_pack_section',
            description: 'Fetch a full study pack, distilled card, or semantic cluster markdown file across GitHub Pages / Cloudflare / Backblaze B2 using its url or docId, slice the most relevant Q&A anchor blocks around query, and register it as a citable [S#] source.',
            parameters: {
                type: 'object',
                properties: {
                    urlOrDocId: {
                        type: 'string',
                        description: 'Pack URL, doc_id, or relative path (e.g. _ai_bundles/hot-core.md or full URL returned by search_kb_hybrid).',
                    },
                    query: {
                        type: 'string',
                        description: 'Optional subtopic, question number, or concept to focus the extracted anchor block around.',
                    },
                    maxChars: {
                        type: 'integer',
                        description: 'Maximum characters to extract from the pack (default 4800, max 9000).',
                    },
                },
                required: ['urlOrDocId'],
            },
        },
        {
            name: 'get_weak_radar_and_clusters',
            description: "Read the student's Weak Areas & Mistake Radar (recurring weak topics, recent [TRACK] logs, error breakdown) plus Semantic Clusters across subjects, and register a citable [S#] summary.",
            parameters: {
                type: 'object',
                properties: {
                    subject: {
                        type: 'string',
                        description: 'Optional subject filter such as quant, reasoning, english, or general-awareness.',
                    },
                },
            },
        },
    ];
}
export function normalizeToolCallRecord(rawTc, normalizeInterrupted = false) {
    if (!rawTc || typeof rawTc !== 'object')
        return null;
    const rawStatus = String(rawTc.status || 'done').toLowerCase();
    const status = normalizeInterrupted && rawStatus === 'running'
        ? 'done'
        : ['running', 'done', 'error'].includes(rawStatus)
            ? rawStatus
            : 'done';
    const sanitizeToolArgValue = (val, depth = 0) => {
        if (val === null || val === undefined)
            return val;
        if (typeof val === 'string')
            return val.slice(0, 240);
        if (typeof val === 'number')
            return Number.isFinite(val) ? val : null;
        if (typeof val === 'boolean')
            return val;
        if (typeof val === 'bigint')
            return val.toString().slice(0, 64);
        if (depth >= 4)
            return '[truncated]';
        if (Array.isArray(val)) {
            return val.slice(0, 12).map(item => sanitizeToolArgValue(item, depth + 1));
        }
        if (typeof val === 'object') {
            const clean = {};
            for (const [k, v] of Object.entries(val).slice(0, 8)) {
                if (k === '__proto__' || k === 'constructor' || k === 'prototype')
                    continue;
                clean[String(k).slice(0, 40)] = sanitizeToolArgValue(v, depth + 1);
            }
            return clean;
        }
        return String(val).slice(0, 240);
    };
    const args = rawTc.args && typeof rawTc.args === 'object' && !Array.isArray(rawTc.args)
        ? sanitizeToolArgValue(rawTc.args, 0)
        : {};
    return {
        id: String(rawTc.id || makeThreadUid('tc')).slice(0, 64),
        name: String(rawTc.name || 'kb_tool').slice(0, 64),
        args,
        summary: String(rawTc.summary || '').slice(0, 260),
        layerLabel: String(rawTc.layerLabel || '').slice(0, 64),
        status,
        durationMs: Number.isFinite(Number(rawTc.durationMs)) ? Math.max(0, Math.round(Number(rawTc.durationMs))) : 0,
        addedCiteKeys: Array.isArray(rawTc.addedCiteKeys)
            ? rawTc.addedCiteKeys.map((k) => String(k || '').trim().slice(0, 12)).filter(Boolean).slice(0, 8)
            : [],
    };
}
export function normalizeToolCalls(rawList, normalizeInterrupted = false) {
    if (!Array.isArray(rawList))
        return [];
    return rawList
        .map(tc => normalizeToolCallRecord(tc, normalizeInterrupted))
        .filter((x) => Boolean(x))
        .slice(0, 24);
}
export function upsertToolCallEvent(existingList, incomingEvent) {
    const normalized = normalizeToolCallRecord(incomingEvent, false);
    if (!normalized)
        return Array.isArray(existingList) ? existingList : [];
    const next = Array.isArray(existingList) ? existingList.map(x => ({ ...x })) : [];
    const idx = next.findIndex(item => item.id === normalized.id);
    if (idx >= 0) {
        next[idx] = { ...next[idx], ...normalized };
    }
    else {
        next.push(normalized);
    }
    return next.slice(0, 24);
}
export function formatToolArgsPreview(args) {
    if (!args || typeof args !== 'object')
        return '';
    const parts = [];
    for (const [k, v] of Object.entries(args)) {
        if (v === undefined || v === null || v === '')
            continue;
        let str = '';
        if (typeof v === 'string') {
            str = v;
        }
        else if (typeof v === 'bigint') {
            str = v.toString();
        }
        else {
            try {
                str = JSON.stringify(v, (_key, val) => (typeof val === 'bigint' ? val.toString() : val)) ?? '';
            }
            catch {
                str = String(v);
            }
        }
        parts.push(`${k}: ${str.length > 48 ? `${str.slice(0, 45)}...` : str}`);
        if (parts.length >= 3)
            break;
    }
    return parts.join(' · ');
}
export function formatToolTraceSummary(toolCalls = []) {
    const list = Array.isArray(toolCalls) ? toolCalls : [];
    if (!list.length) {
        return { count: 0, runningCount: 0, addedCount: 0, layersText: '', label: '' };
    }
    const runningCount = list.filter(tc => tc.status === 'running').length;
    const layers = Array.from(new Set(list.map(tc => String(tc.layerLabel || '').trim()).filter(Boolean)));
    const addedKeys = new Set();
    for (const tc of list) {
        for (const k of tc.addedCiteKeys || []) {
            if (k)
                addedKeys.add(k);
        }
    }
    const layersText = layers.slice(0, 3).join(' · ');
    const addedCount = addedKeys.size;
    const segments = [
        runningCount > 0 ? `Searching KB (${list.length} tool${list.length === 1 ? '' : 's'} active)` : `Tools (${list.length})`,
        layersText,
        addedCount > 0 ? `+${addedCount} source${addedCount === 1 ? '' : 's'}` : '',
    ].filter(Boolean);
    return {
        count: list.length,
        runningCount,
        addedCount,
        layersText,
        label: segments.join(' · '),
    };
}
export function extractGeminiFunctionCalls(candidateOrResponse) {
    const content = candidateOrResponse?.candidates?.[0]?.content || candidateOrResponse?.content || null;
    const parts = Array.isArray(content?.parts) ? content.parts : [];
    const functionCalls = [];
    const textParts = [];
    for (const p of parts) {
        if (!p || typeof p !== 'object')
            continue;
        if (p.functionCall && typeof p.functionCall === 'object' && p.functionCall.name) {
            functionCalls.push({
                id: p.functionCall.id ? String(p.functionCall.id) : undefined,
                name: String(p.functionCall.name),
                args: p.functionCall.args && typeof p.functionCall.args === 'object' ? p.functionCall.args : {},
            });
        }
        else if (!p.thought && typeof p.text === 'string' && p.text) {
            textParts.push(p.text);
        }
    }
    return {
        content,
        functionCalls,
        text: textParts.join(''),
    };
}
export const ROLE_ROUTING_ROLES = ['coordinator', 'worker', 'side', 'filter'];
export const SPECIALIST_ROLE_KEYS = ['quant', 'reasoning', 'english', 'synthesizer', 'critic', 'coder'];
export const ROUTABLE_TEXT_MODELS = [
    { id: 'gemini-helium', label: 'Gemini Helium', shortLabel: 'Helium', tier: 'Free · Primary', paid: false, supportsXHigh: true },
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', shortLabel: 'H4', tier: 'Free · Frontier Fallback', paid: false, supportsXHigh: true },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', shortLabel: '3.8-Flash', tier: 'Free · Balanced', paid: false, supportsXHigh: false },
    { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', shortLabel: '3.6-Flash', tier: 'Free · Standard', paid: false, supportsXHigh: false },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', shortLabel: '3.5-Lite', tier: 'Free · Fast / Filter', paid: false, supportsXHigh: false },
    { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite', shortLabel: '3.1-Lite', tier: 'Free · Ultra-Fast', paid: false, supportsXHigh: false },
];
const ROUTABLE_MODEL_MAP = new Map(ROUTABLE_TEXT_MODELS.map(m => [m.id, m]));
const ROUTABLE_MODEL_ALLOWLIST = new Set(ROUTABLE_TEXT_MODELS.map(m => m.id));
const FREE_CASCADE_POOL = [
    'gemini-helium',
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
];
const DISALLOWED_PAID_OR_EXTERNAL_MODEL_RE = /(gemini-1\.0|gemini-1\.5|gemini-2\.0|gemini-(?:\d+(?:\.\d+)?-)?pro(?:-|_|\.|$)|gemini-4-(?:neon|carbon|argon)|nano-banana|banana|imagen|veo|lyria|omni|-image(?:-|$)|-video(?:-|$)|-audio(?:-|$)|-tts(?:-|$)|-speech(?:-|$)|-live(?:-|$)|-embed(?:ding)?(?:-|$)|-vision(?:-|$)|claude|opus|sonnet|haiku|paid)/i;
const VALID_THINKING_LEVELS = ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH', 'XHIGH'];
export const DEFAULT_ROLE_ROUTING = {
    coordinator: { model: 'gemini-helium', thinkingLevel: 'HIGH' },
    worker: { model: 'gemini-helium', thinkingLevel: 'HIGH' },
    side: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'LOW' },
    filter: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'HIGH', enabled: true },
};
export const DEFAULT_SPECIALIST_ROLE_ROUTING = {
    quant: { model: 'gemini-helium', thinkingLevel: 'HIGH' },
    reasoning: { model: 'gemini-helium', thinkingLevel: 'HIGH' },
    english: { model: 'gemini-helium', thinkingLevel: 'MEDIUM' },
    synthesizer: { model: 'gemini-helium', thinkingLevel: 'HIGH' },
    critic: { model: 'gemini-helium', thinkingLevel: 'XHIGH' },
    coder: { model: 'gemini-helium', thinkingLevel: 'XHIGH' },
};
export const ROLE_ROUTING_PRESETS = {
    balanced_free: {
        label: 'Balanced Free',
        routing: {
            coordinator: { model: 'gemini-helium', thinkingLevel: 'HIGH' },
            worker: { model: 'gemini-helium', thinkingLevel: 'HIGH' },
            side: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'LOW' },
            filter: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'HIGH', enabled: true },
        },
    },
    deep_free: {
        label: 'Deep Coordinator (Free)',
        routing: {
            coordinator: { model: 'gemini-helium', thinkingLevel: 'XHIGH' },
            worker: { model: 'gemini-helium', thinkingLevel: 'HIGH' },
            side: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'LOW' },
            filter: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'HIGH', enabled: true },
        },
    },
    speed_quota: {
        label: 'Fast Quota-Saver',
        routing: {
            coordinator: { model: 'gemini-helium', thinkingLevel: 'MEDIUM' },
            worker: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'MEDIUM' },
            side: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'LOW' },
            filter: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'LOW', enabled: true },
        },
    },
};
export function normalizeRoutableModelId(rawModel, fallbackModel = 'gemini-helium', allowOff = false) {
    const s = String(rawModel || '').trim();
    if (allowOff && s.toLowerCase() === 'off')
        return 'off';
    if (ROUTABLE_MODEL_ALLOWLIST.has(s) && !DISALLOWED_PAID_OR_EXTERNAL_MODEL_RE.test(s)) {
        return s;
    }
    return fallbackModel;
}
export function normalizeRoleThinkingLevel(rawLevel, fallbackLevel = 'HIGH', allowXHigh = true) {
    const upper = String(rawLevel || fallbackLevel || 'HIGH').trim().toUpperCase();
    const base = VALID_THINKING_LEVELS.includes(upper)
        ? upper
        : VALID_THINKING_LEVELS.includes(fallbackLevel)
            ? fallbackLevel
            : 'HIGH';
    if (!allowXHigh && base === 'XHIGH')
        return 'HIGH';
    return base;
}
export function normalizeRoleRouting(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const normalizeStandardRole = (roleKey, fallbackCfg = DEFAULT_ROLE_ROUTING.worker) => {
        const def = DEFAULT_ROLE_ROUTING[roleKey] || fallbackCfg;
        const r = src[roleKey] && typeof src[roleKey] === 'object' ? src[roleKey] : {};
        const model = normalizeRoutableModelId(r.model, def.model, false);
        const meta = ROUTABLE_MODEL_MAP.get(model);
        const allowXHigh = meta ? meta.supportsXHigh : model === 'gemini-helium' || /^gemini-4-/i.test(model);
        const thinkingLevel = normalizeRoleThinkingLevel(r.thinkingLevel, def.thinkingLevel, allowXHigh);
        return { model, thinkingLevel };
    };
    const rawFilter = src.filter && typeof src.filter === 'object' ? src.filter : {};
    const filterOffRequested = String(rawFilter.model || '').trim().toLowerCase() === 'off' || rawFilter.enabled === false;
    const filterModelRaw = normalizeRoutableModelId(rawFilter.model, DEFAULT_ROLE_ROUTING.filter.model, true);
    const filterEnabled = !filterOffRequested && filterModelRaw !== 'off';
    const filterModel = filterModelRaw === 'off' ? DEFAULT_ROLE_ROUTING.filter.model : filterModelRaw;
    const filterDepth = normalizeRoleThinkingLevel(rawFilter.thinkingLevel, DEFAULT_ROLE_ROUTING.filter.thinkingLevel, false);
    const result = {
        coordinator: normalizeStandardRole('coordinator'),
        worker: normalizeStandardRole('worker'),
        side: normalizeStandardRole('side'),
        filter: {
            model: filterModel,
            thinkingLevel: filterDepth,
            enabled: filterEnabled,
        },
    };
    for (const specKey of SPECIALIST_ROLE_KEYS) {
        if (src[specKey] && typeof src[specKey] === 'object') {
            result[specKey] = normalizeStandardRole(specKey, DEFAULT_SPECIALIST_ROLE_ROUTING[specKey] || DEFAULT_ROLE_ROUTING.worker);
        }
    }
    const builtInRoles = new Set([...ROLE_ROUTING_ROLES, ...SPECIALIST_ROLE_KEYS]);
    let customCount = 0;
    for (const rawKey of Object.keys(src)) {
        if (customCount >= 16)
            break;
        if (rawKey === '__proto__' || rawKey === 'constructor' || rawKey === 'prototype')
            continue;
        if (builtInRoles.has(rawKey))
            continue;
        if (!/^[a-z][a-z0-9_-]{1,31}$/i.test(rawKey))
            continue;
        if (!src[rawKey] || typeof src[rawKey] !== 'object' || Array.isArray(src[rawKey]))
            continue;
        result[rawKey] = normalizeStandardRole(rawKey, DEFAULT_ROLE_ROUTING.worker);
        customCount += 1;
    }
    return result;
}
export function buildRoleFallbackModels(primaryModel, role = 'worker') {
    const cleanPrimary = String(primaryModel || '').trim();
    if (role === 'filter') {
        return cleanPrimary === 'gemini-3.5-flash-lite' ? [] : ['gemini-3.5-flash-lite'];
    }
    return FREE_CASCADE_POOL.filter(m => m !== cleanPrimary);
}
export function resolveRoleExecutionRoute(roleRouting, role = 'worker', overrides = {}) {
    const normalized = normalizeRoleRouting(roleRouting);
    const rawRole = String(role || 'worker').trim().toLowerCase();
    const isCustomSlug = /^[a-z][a-z0-9_-]{1,31}$/.test(rawRole);
    const cleanRole = ROLE_ROUTING_ROLES.includes(rawRole) || SPECIALIST_ROLE_KEYS.includes(rawRole) || isCustomSlug ? rawRole : 'worker';
    let cfg = normalized[cleanRole];
    if (!cfg) {
        const rawWorkerWasOverridden = Boolean(roleRouting &&
            typeof roleRouting === 'object' &&
            roleRouting.worker &&
            (roleRouting.worker.model !== DEFAULT_ROLE_ROUTING.worker.model ||
                roleRouting.worker.thinkingLevel !== DEFAULT_ROLE_ROUTING.worker.thinkingLevel));
        if (!rawWorkerWasOverridden && DEFAULT_SPECIALIST_ROLE_ROUTING[cleanRole]) {
            cfg = DEFAULT_SPECIALIST_ROLE_ROUTING[cleanRole];
        }
        else {
            cfg = normalized.worker;
        }
    }
    const ov = overrides && typeof overrides === 'object' ? overrides : {};
    const primaryModel = ov.model ? normalizeRoutableModelId(ov.model, cfg.model, false) : cfg.model;
    const meta = ROUTABLE_MODEL_MAP.get(primaryModel);
    const allowXHigh = cleanRole === 'filter'
        ? false
        : meta
            ? meta.supportsXHigh
            : primaryModel === 'gemini-helium' || /^gemini-4-/i.test(primaryModel);
    const thinkingLevel = ov.thinkingLevel
        ? normalizeRoleThinkingLevel(ov.thinkingLevel, cfg.thinkingLevel, allowXHigh)
        : cfg.thinkingLevel;
    return {
        role: cleanRole,
        primaryModel,
        thinkingLevel,
        enabled: cleanRole === 'filter' ? Boolean(cfg.enabled) : true,
        fallbackModels: buildRoleFallbackModels(primaryModel, cleanRole),
        isPaidModel: Boolean(meta?.paid),
    };
}
export function formatCompactModelName(modelId) {
    const m = String(modelId || '').trim();
    if (m === 'off')
        return 'Off';
    const meta = ROUTABLE_MODEL_MAP.get(m);
    if (meta)
        return meta.shortLabel;
    return m.replace(/^gemini-/i, '').slice(0, 14) || 'Helium';
}
export function formatRoleRoutingSummary(roleRouting) {
    const r = normalizeRoleRouting(roleRouting);
    const coord = `Coord ${formatCompactModelName(r.coordinator.model)}@${r.coordinator.thinkingLevel}`;
    const worker = `Workers ${formatCompactModelName(r.worker.model)}@${r.worker.thinkingLevel}`;
    const side = `/btw ${formatCompactModelName(r.side.model)}@${r.side.thinkingLevel}`;
    const filter = r.filter.enabled
        ? `Filter ${formatCompactModelName(r.filter.model)}@${r.filter.thinkingLevel}`
        : 'Filter Off';
    return `${coord} · ${worker} · ${side} · ${filter}`;
}
//# sourceMappingURL=routing-tools.js.map