/**
 * Speculative Read-Only Tool Prefetch & Asteria Staticity TTL Cache
 *
 * Implements:
 * - Nichols et al. (2025) Speculative Tool Calls (arXiv:2512.15834)
 * - Ruan et al. (2025) Asteria Staticity-Aware Tool Caching (arXiv:2509.17360)
 */
import { inferTemporalWebSearchPolicy, resolvePassageStaticityPolicy, } from '../mcp/web-search-mcp.js';
import { logSwallowed } from '../error-log.js';
const STATIC_IMMUTABLE_TOOLS = {
    read_pack: { ttlMs: 600_000, namespace: 'kb' },
    read_pack_section: { ttlMs: 600_000, namespace: 'kb' },
    search_kb: { ttlMs: 600_000, namespace: 'kb' },
    search_kb_hybrid: { ttlMs: 600_000, namespace: 'kb' },
    grep_kb: { ttlMs: 600_000, namespace: 'kb' },
    grep_kb_corpus: { ttlMs: 600_000, namespace: 'kb' },
    get_source: { ttlMs: 600_000, namespace: 'kb' },
    vm_read_file: { ttlMs: 600_000, namespace: 'vm' },
};
const SEMI_STATIC_TOOLS = {
    ws_drive_search: { ttlMs: 120_000, namespace: 'ws_drive' },
    ws_drive_search_files: { ttlMs: 120_000, namespace: 'ws_drive' },
    ws_drive_read_file: { ttlMs: 120_000, namespace: 'ws_drive' },
    get_project_memory: { ttlMs: 120_000, namespace: 'memory' },
    query_episodic_timeline: { ttlMs: 120_000, namespace: 'memory' },
    web_read_passage: { ttlMs: 120_000, namespace: 'web_search' },
    'mcp__realtime-web-search__web_read_passage': { ttlMs: 120_000, namespace: 'web_search' },
};
const VOLATILE_TOOLS = {
    ws_gmail_search_messages: { ttlMs: 25_000, namespace: 'ws_gmail' },
    ws_gmail_read_message: { ttlMs: 25_000, namespace: 'ws_gmail' },
    ws_calendar_list: { ttlMs: 25_000, namespace: 'ws_calendar' },
    ws_calendar_list_events: { ttlMs: 25_000, namespace: 'ws_calendar' },
    ws_tasks_list: { ttlMs: 25_000, namespace: 'ws_tasks' },
    vm_list_files: { ttlMs: 25_000, namespace: 'vm' },
    get_tracker_summary: { ttlMs: 25_000, namespace: 'kb' },
    web_search_realtime: { ttlMs: 45_000, namespace: 'web_search' },
    'mcp__realtime-web-search__web_search_realtime': { ttlMs: 45_000, namespace: 'web_search' },
    web_verify_claims: { ttlMs: 45_000, namespace: 'web_search' },
    'mcp__realtime-web-search__web_verify_claims': { ttlMs: 45_000, namespace: 'web_search' },
    web_watch_delta: { ttlMs: 30_000, namespace: 'web_search' },
    'mcp__realtime-web-search__web_watch_delta': { ttlMs: 30_000, namespace: 'web_search' },
};
export function classifyToolCachePolicy(toolName = '', args = null) {
    const clean = String(toolName || '').trim();
    if (!clean) {
        return { cacheable: false, tier: 'non_cacheable', ttlMs: 0, namespace: '' };
    }
    if (clean === 'web_search_realtime' || clean === 'mcp__realtime-web-search__web_search_realtime') {
        const query = String(args?.query || '').trim();
        const recencyDays = Number(args?.recencyDays || 0);
        if (query || recencyDays > 0) {
            const tp = inferTemporalWebSearchPolicy({ query, recencyDays });
            return { cacheable: true, tier: tp.staticityTier, ttlMs: tp.ttlMs, namespace: 'web_search' };
        }
        return { cacheable: true, tier: 'volatile', ttlMs: 45_000, namespace: 'web_search' };
    }
    if (clean === 'web_read_passage' || clean === 'mcp__realtime-web-search__web_read_passage') {
        const url = String(args?.url || '').trim();
        const focusQuery = String(args?.focusQuery || '').trim();
        if (url || focusQuery) {
            const sp = resolvePassageStaticityPolicy(url, focusQuery);
            return { cacheable: true, tier: sp.tier, ttlMs: sp.ttlMs, namespace: 'web_search' };
        }
        return { cacheable: true, tier: 'semi_static', ttlMs: 120_000, namespace: 'web_search' };
    }
    if (STATIC_IMMUTABLE_TOOLS[clean]) {
        const cfg = STATIC_IMMUTABLE_TOOLS[clean];
        return { cacheable: true, tier: 'static_immutable', ttlMs: cfg.ttlMs, namespace: cfg.namespace };
    }
    if (SEMI_STATIC_TOOLS[clean]) {
        const cfg = SEMI_STATIC_TOOLS[clean];
        return { cacheable: true, tier: 'semi_static', ttlMs: cfg.ttlMs, namespace: cfg.namespace };
    }
    if (VOLATILE_TOOLS[clean]) {
        const cfg = VOLATILE_TOOLS[clean];
        return { cacheable: true, tier: 'volatile', ttlMs: cfg.ttlMs, namespace: cfg.namespace };
    }
    return { cacheable: false, tier: 'non_cacheable', ttlMs: 0, namespace: '' };
}
export function resolveMutationInvalidationNamespaces(toolName = '') {
    const clean = String(toolName || '').trim().toLowerCase();
    if (!clean)
        return [];
    if (clean.startsWith('code_')) {
        return ['code', 'vm'];
    }
    if (clean.startsWith('vm_') && clean !== 'vm_read_file' && clean !== 'vm_list_files') {
        return ['vm'];
    }
    if (clean.startsWith('ws_gmail_'))
        return ['ws_gmail'];
    if (clean.startsWith('ws_drive_'))
        return ['ws_drive'];
    if (clean.startsWith('ws_calendar_'))
        return ['ws_calendar'];
    if (clean.startsWith('ws_tasks_'))
        return ['ws_tasks'];
    if (clean.startsWith('ws_'))
        return ['ws_gmail', 'ws_drive', 'ws_calendar', 'ws_tasks'];
    if (clean.includes('memory') ||
        clean.includes('kb') ||
        clean.includes('pack') ||
        clean.includes('source') ||
        clean.includes('consolidate')) {
        return ['kb', 'memory'];
    }
    return [];
}
function stableNormalize(value, seen = new WeakSet()) {
    if (value === null || value === undefined)
        return null;
    if (typeof value === 'bigint')
        return `bigint:${value.toString()}`;
    if (Array.isArray(value)) {
        if (seen.has(value))
            return '[Circular]';
        seen.add(value);
        const out = value.map((item) => stableNormalize(item, seen));
        seen.delete(value);
        return out;
    }
    if (typeof value === 'object') {
        if (seen.has(value))
            return '[Circular]';
        seen.add(value);
        const out = {};
        for (const k of Object.keys(value).sort()) {
            const v = value[k];
            if (v === undefined)
                continue;
            out[k] = stableNormalize(v, seen);
        }
        seen.delete(value);
        return out;
    }
    return value;
}
export function canonicalizeToolCacheKey(workspaceId = 'default', toolName = '', args = {}, opts) {
    const cleanWs = String(workspaceId || 'default').trim() || 'default';
    const cleanTool = String(toolName || '').trim();
    const canonicalArgsJson = JSON.stringify(stableNormalize(args && typeof args === 'object' ? args : {}));
    const rawEpoch = opts?.epoch;
    const epochSuffix = rawEpoch !== undefined && rawEpoch !== null && String(rawEpoch).trim() !== ''
        ? `::ep=${String(rawEpoch).trim()}`
        : '';
    return {
        key: `${cleanWs}::${cleanTool}::${canonicalArgsJson}${epochSuffix}`,
        canonicalArgsJson,
    };
}
export function createSpeculativeToolCache({ maxEntries = 200, nowFn = () => Date.now(), } = {}) {
    const limit = Math.max(1, Math.min(2000, Math.round(Number(maxEntries) || 200)));
    const store = new Map();
    const inflight = new Map();
    const sessionEpochs = new Map(); // `${workspaceId}::${sessionId}` -> latest monotonic epoch
    let hits = 0;
    let misses = 0;
    let expired = 0;
    let speculativeHits = 0;
    let prefetchesScheduled = 0;
    let invalidations = 0;
    const normalizeSessionKey = (workspaceId = 'default', sessionId = '') => {
        const cleanWs = String(workspaceId || 'default').trim() || 'default';
        const cleanSid = String(sessionId || '').trim();
        return cleanSid ? `${cleanWs}::${cleanSid}` : '';
    };
    const getSessionEpoch = (workspaceId = 'default', sessionId = '') => {
        const sk = normalizeSessionKey(workspaceId, sessionId);
        if (!sk || !sessionEpochs.has(sk))
            return null;
        return sessionEpochs.get(sk) ?? null;
    };
    const invalidateStaleEpoch = (workspaceId = 'default', sessionId = '', currentEpoch = 0) => {
        const cleanWs = String(workspaceId || 'default').trim() || 'default';
        const cleanSid = String(sessionId || '').trim();
        const targetEpoch = Math.max(0, Number(currentEpoch) || 0);
        if (!cleanSid)
            return 0;
        let removed = 0;
        for (const [key, entry] of store.entries()) {
            if (entry.workspaceId === cleanWs &&
                entry.sessionId === cleanSid &&
                (entry.epoch === undefined || entry.epoch !== targetEpoch)) {
                store.delete(key);
                removed += 1;
            }
        }
        for (const k of Array.from(inflight.keys())) {
            if (k.startsWith(`${cleanWs}::`) && k.includes(`"sessionId":"${cleanSid}"`) && !k.endsWith(`::ep=${targetEpoch}`)) {
                inflight.delete(k);
            }
        }
        if (removed > 0)
            invalidations += removed;
        return removed;
    };
    const setSessionEpoch = (workspaceId = 'default', sessionId = '', epoch = 0) => {
        const sk = normalizeSessionKey(workspaceId, sessionId);
        const nextEpoch = Math.max(0, Number(epoch) || 0);
        if (!sk)
            return 0;
        const prev = sessionEpochs.get(sk);
        const monotonic = prev === undefined ? nextEpoch : Math.max(prev, nextEpoch);
        sessionEpochs.set(sk, monotonic);
        if (prev !== undefined && monotonic !== prev) {
            return invalidateStaleEpoch(workspaceId, sessionId, monotonic);
        }
        return 0;
    };
    const isBlockedOrErrorPayload = (rec) => {
        if (rec.ok === false ||
            rec.error ||
            rec.denied ||
            rec.blocked ||
            rec.authExpired ||
            rec.dlpBlocked ||
            rec.progentBlocked ||
            rec.racBlocked ||
            rec.camelBlocked ||
            rec.ifcBlocked ||
            rec.hardBlocked ||
            rec.policyBlocked ||
            rec.takeoverRequired) {
            return true;
        }
        const httpStatus = Number(rec.httpStatus);
        if (Number.isFinite(httpStatus) && httpStatus >= 400)
            return true;
        const status = Number(rec.status);
        if (Number.isFinite(status) && status >= 400)
            return true;
        return false;
    };
    const isValidCacheableValue = (val) => {
        if (!val || typeof val !== 'object')
            return false;
        if (isBlockedOrErrorPayload(val))
            return false;
        const inner = val.toolResult;
        if (inner && typeof inner === 'object' && isBlockedOrErrorPayload(inner)) {
            return false;
        }
        return true;
    };
    const get = (workspaceId = 'default', toolName = '', args = {}, opts) => {
        const policy = classifyToolCachePolicy(toolName, args);
        if (!policy.cacheable)
            return null;
        const sid = String(args?.sessionId || '').trim();
        const trackedEpoch = sid ? getSessionEpoch(workspaceId, sid) : null;
        const effectiveEpoch = opts?.epoch !== undefined && opts?.epoch !== null
            ? Math.max(0, Number(opts.epoch) || 0)
            : trackedEpoch;
        const { key } = canonicalizeToolCacheKey(workspaceId, toolName, args, { epoch: effectiveEpoch });
        const entry = store.get(key);
        if (!entry) {
            misses += 1;
            return null;
        }
        if (trackedEpoch !== null && entry.epoch !== undefined && entry.epoch !== trackedEpoch) {
            store.delete(key);
            invalidations += 1;
            misses += 1;
            return null;
        }
        const nowMs = nowFn();
        if (nowMs >= entry.expiresAtMs) {
            store.delete(key);
            expired += 1;
            misses += 1;
            return null;
        }
        // LRU touch
        store.delete(key);
        store.set(key, entry);
        hits += 1;
        if (entry.speculative)
            speculativeHits += 1;
        return {
            hit: true,
            entry,
            ageMs: Math.max(0, nowMs - entry.cachedAtMs),
            ttlRemainingMs: Math.max(0, entry.expiresAtMs - nowMs),
        };
    };
    const resolveEffectiveEntryPolicy = (basePolicy, value, opts) => {
        const tr = value?.toolResult && typeof value.toolResult === 'object' ? value.toolResult : value;
        const sc = tr?.structuredContent && typeof tr.structuredContent === 'object' ? tr.structuredContent : null;
        const rawTier = opts?.tier ||
            tr?.staticityTier ||
            tr?.temporalPolicy?.staticityTier ||
            sc?.staticityTier ||
            sc?.temporalPolicy?.staticityTier ||
            basePolicy.tier;
        const tier = rawTier === 'static_immutable' || rawTier === 'semi_static' || rawTier === 'volatile'
            ? rawTier
            : basePolicy.tier;
        const rawTtl = Number(opts?.ttlMs ??
            tr?.ttlMs ??
            tr?.temporalPolicy?.ttlMs ??
            sc?.ttlMs ??
            sc?.temporalPolicy?.ttlMs ??
            basePolicy.ttlMs);
        const ttlMs = Number.isFinite(rawTtl) && rawTtl > 0
            ? Math.max(1, Math.min(7 * 86_400_000, Math.round(rawTtl)))
            : basePolicy.ttlMs;
        return { tier, ttlMs };
    };
    const set = (workspaceId = 'default', toolName = '', args = {}, value, opts = {}) => {
        const policy = classifyToolCachePolicy(toolName, args);
        if (!policy.cacheable || !isValidCacheableValue(value))
            return null;
        const effective = resolveEffectiveEntryPolicy(policy, value, opts);
        const sid = String(args?.sessionId || '').trim();
        const trackedEpoch = sid ? getSessionEpoch(workspaceId, sid) : null;
        const valEpoch = opts?.epoch !== undefined && opts?.epoch !== null
            ? Math.max(0, Number(opts.epoch) || 0)
            : typeof value?.toolResult?.worktreeEpoch === 'number'
                ? Math.max(0, value.toolResult.worktreeEpoch)
                : trackedEpoch;
        if (sid && valEpoch !== null && trackedEpoch !== null && valEpoch < trackedEpoch) {
            return null;
        }
        if (sid && valEpoch !== null && (trackedEpoch === null || valEpoch > trackedEpoch)) {
            setSessionEpoch(workspaceId, sid, valEpoch);
        }
        const { key } = canonicalizeToolCacheKey(workspaceId, toolName, args, { epoch: valEpoch });
        const nowMs = nowFn();
        if (store.has(key)) {
            store.delete(key);
        }
        else if (store.size >= limit) {
            const oldestKey = store.keys().next().value;
            if (oldestKey !== undefined)
                store.delete(oldestKey);
        }
        const entry = {
            key,
            workspaceId: String(workspaceId || 'default').trim() || 'default',
            toolName: String(toolName || '').trim(),
            namespace: policy.namespace,
            tier: effective.tier,
            ttlMs: effective.ttlMs,
            cachedAtMs: nowMs,
            expiresAtMs: nowMs + effective.ttlMs,
            speculative: Boolean(opts?.speculative),
            ...(sid ? { sessionId: sid } : {}),
            ...(valEpoch !== null ? { epoch: valEpoch } : {}),
            value,
        };
        store.set(key, entry);
        return entry;
    };
    const registerPrefetchPromise = (workspaceId = 'default', toolName = '', args = {}, factory) => {
        const policy = classifyToolCachePolicy(toolName, args);
        if (!policy.cacheable || typeof factory !== 'function')
            return null;
        const sid = String(args?.sessionId || '').trim();
        const startEpoch = sid ? getSessionEpoch(workspaceId, sid) : null;
        const { key } = canonicalizeToolCacheKey(workspaceId, toolName, args, { epoch: startEpoch });
        const existing = store.get(key);
        if (existing && nowFn() < existing.expiresAtMs) {
            return Promise.resolve(existing.value);
        }
        const pending = inflight.get(key);
        if (pending)
            return pending;
        prefetchesScheduled += 1;
        const runPromise = Promise.resolve()
            .then(() => factory())
            .then(val => {
            if (isValidCacheableValue(val)) {
                const curEpoch = sid ? getSessionEpoch(workspaceId, sid) : null;
                if (startEpoch === null || curEpoch === null || curEpoch === startEpoch) {
                    set(workspaceId, toolName, args, val, { speculative: true, epoch: startEpoch });
                }
            }
            return val;
        })
            .catch((err) => {
            console.warn('[speculative-tool-cache] prefetch failed:', err instanceof Error ? err.message : String(err));
            return null;
        })
            .finally(() => {
            if (inflight.get(key) === runPromise) {
                inflight.delete(key);
            }
        });
        inflight.set(key, runPromise);
        return runPromise;
    };
    const awaitOrGet = async (workspaceId = 'default', toolName = '', args = {}) => {
        const policy = classifyToolCachePolicy(toolName, args);
        if (!policy.cacheable)
            return null;
        const immediate = get(workspaceId, toolName, args);
        if (immediate)
            return immediate;
        const sid = String(args?.sessionId || '').trim();
        const trackedEpoch = sid ? getSessionEpoch(workspaceId, sid) : null;
        const { key } = canonicalizeToolCacheKey(workspaceId, toolName, args, { epoch: trackedEpoch });
        const pending = inflight.get(key);
        if (!pending)
            return null;
        await pending.catch((err) => {
            console.warn('[speculative-tool-cache] awaitOrGet pending error:', err instanceof Error ? err.message : String(err));
            return null;
        });
        return get(workspaceId, toolName, args);
    };
    const invalidateWorkspaceNamespace = (workspaceId = 'default', toolNameOrNamespaces) => {
        const cleanWs = String(workspaceId || 'default').trim() || 'default';
        const namespaces = Array.isArray(toolNameOrNamespaces)
            ? toolNameOrNamespaces.filter(Boolean)
            : resolveMutationInvalidationNamespaces(toolNameOrNamespaces);
        if (!namespaces.length)
            return 0;
        const nsSet = new Set(namespaces);
        let removed = 0;
        for (const [key, entry] of store.entries()) {
            if (entry.workspaceId === cleanWs && nsSet.has(entry.namespace)) {
                store.delete(key);
                removed += 1;
            }
        }
        for (const k of Array.from(inflight.keys())) {
            if (!k.startsWith(`${cleanWs}::`))
                continue;
            const toolPart = k.split('::')[1] || '';
            const p = classifyToolCachePolicy(toolPart);
            if (p.namespace && nsSet.has(p.namespace)) {
                inflight.delete(k);
            }
        }
        if (removed > 0)
            invalidations += removed;
        return removed;
    };
    const invalidateWorkspace = (workspaceId = 'default') => {
        const cleanWs = String(workspaceId || 'default').trim() || 'default';
        let removed = 0;
        for (const [key, entry] of store.entries()) {
            if (entry.workspaceId === cleanWs) {
                store.delete(key);
                removed += 1;
            }
        }
        for (const k of Array.from(inflight.keys())) {
            if (k.startsWith(`${cleanWs}::`))
                inflight.delete(k);
        }
        if (removed > 0)
            invalidations += removed;
        return removed;
    };
    const getStats = () => ({
        size: store.size,
        inflight: inflight.size,
        maxEntries: limit,
        hits,
        misses,
        expired,
        speculativeHits,
        prefetchesScheduled,
        invalidations,
    });
    return {
        get,
        set,
        getSessionEpoch,
        setSessionEpoch,
        invalidateStaleEpoch,
        registerPrefetchPromise,
        awaitOrGet,
        invalidateWorkspaceNamespace,
        invalidateWorkspace,
        getStats,
    };
}
function tryParseJsonPayload(candidate) {
    if (!candidate)
        return null;
    if (typeof candidate === 'object')
        return candidate;
    if (typeof candidate !== 'string')
        return null;
    const trimmed = candidate.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('['))
        return null;
    try {
        return JSON.parse(trimmed);
    }
    catch (err) {
        logSwallowed('speculative-tool-cache:tryParseJsonPayload', err);
        return null;
    }
}
function collectResultItems(result) {
    const payload = result?.toolResult && typeof result.toolResult === 'object' ? result.toolResult : result;
    if (!payload || typeof payload !== 'object')
        return [];
    const candidates = [
        payload.messages,
        payload.files,
        payload.packs,
        payload.hits,
        payload.structuredContent?.hits,
        payload.results,
        payload.items,
        payload.sources,
        payload.typedPayload?.messages,
        payload.typedPayload?.files,
        payload.typedPayload?.items,
        payload.typedPayload?.results,
        payload.typedPayload?.hits,
    ];
    for (const c of candidates) {
        if (Array.isArray(c) && c.length > 0)
            return c;
    }
    const parsedContent = tryParseJsonPayload(payload.content);
    if (Array.isArray(parsedContent))
        return parsedContent;
    if (parsedContent && typeof parsedContent === 'object') {
        for (const key of ['messages', 'files', 'packs', 'hits', 'results', 'items', 'sources']) {
            if (Array.isArray(parsedContent[key]) && parsedContent[key].length > 0) {
                return parsedContent[key];
            }
        }
    }
    return [];
}
export function annotateCachedToolResult(rawResult, entry, nowMs = Date.now()) {
    const base = rawResult && typeof rawResult === 'object' && !Array.isArray(rawResult) ? rawResult : { value: rawResult };
    return {
        ...base,
        cacheHit: true,
        speculativeHit: Boolean(entry?.speculative),
        cacheTier: entry?.tier || 'volatile',
        cacheTtlMs: Number(entry?.ttlMs || 0),
        cacheAgeMs: Math.max(0, Number(nowMs || Date.now()) - Number(entry?.cachedAtMs || 0)),
        cacheTtlRemainingMs: Math.max(0, Number(entry?.expiresAtMs || 0) - Number(nowMs || Date.now())),
    };
}
const HIGH_SIGNAL_VM_ENTRY_RE = /(?:^|\/)(?:package\.json|README\.md|tsconfig\.json|index\.[tj]sx?|main\.[a-z0-9]+|app\.[a-z0-9]+|server\.[a-z0-9]+)$/i;
export function planSpeculativePrefetchFollowups(toolName = '', _args = {}, result = null) {
    const clean = String(toolName || '').trim();
    const payload = result?.toolResult && typeof result.toolResult === 'object' ? result.toolResult : result;
    if (!payload || payload.error || payload.denied || payload.authExpired || payload.dlpBlocked) {
        return [];
    }
    const items = collectResultItems(payload);
    const steps = [];
    const seen = new Set();
    if (clean === 'ws_gmail_search_messages') {
        for (const item of items) {
            const msgId = String(item?.id || item?.messageId || '').trim();
            if (!msgId || seen.has(msgId))
                continue;
            seen.add(msgId);
            steps.push({
                toolName: 'ws_gmail_read_message',
                args: { messageId: msgId },
                reason: 'speculative_gmail_top_hit',
            });
            if (steps.length >= 2)
                break;
        }
        return steps;
    }
    if (clean === 'search_kb' || clean === 'search_kb_hybrid' || clean === 'grep_kb' || clean === 'grep_kb_corpus') {
        for (const item of items) {
            const packId = String(item?.packId || item?.pack_id || '').trim();
            const sourceId = String(item?.sourceId || item?.source_id || '').trim();
            if (packId && !seen.has(`pack:${packId}`)) {
                seen.add(`pack:${packId}`);
                steps.push({
                    toolName: 'read_pack',
                    args: { packId },
                    reason: 'speculative_kb_top_pack',
                });
            }
            else if (sourceId && !seen.has(`source:${sourceId}`)) {
                seen.add(`source:${sourceId}`);
                steps.push({
                    toolName: 'get_source',
                    args: { sourceId },
                    reason: 'speculative_kb_top_source',
                });
            }
            if (steps.length >= 2)
                break;
        }
        return steps;
    }
    if (clean === 'ws_drive_search' || clean === 'ws_drive_search_files') {
        for (const item of items) {
            const fileId = String(item?.id || item?.fileId || '').trim();
            if (!fileId || seen.has(fileId))
                continue;
            seen.add(fileId);
            steps.push({
                toolName: 'ws_drive_read_file',
                args: { fileId },
                reason: 'speculative_drive_top_file',
            });
            if (steps.length >= 2)
                break;
        }
        return steps;
    }
    if (clean === 'vm_list_files') {
        const candidates = [];
        for (let idx = 0; idx < items.length; idx++) {
            const item = items[idx];
            const filePath = String(typeof item === 'string' ? item : item?.path || item?.name || '').trim();
            if (!filePath || filePath.endsWith('/') || seen.has(filePath))
                continue;
            if (item && typeof item === 'object') {
                if (item.binary === true || item.isDir === true || item.type === 'dir' || item.kind === 'dir')
                    continue;
                if (Number(item.sizeBytes || 0) > 200_000)
                    continue;
            }
            if (/\.(?:png|jpe?g|gif|webp|pdf|zip|tar|gz|bin|wasm|exe|so|dylib)$/i.test(filePath))
                continue;
            seen.add(filePath);
            const priority = HIGH_SIGNAL_VM_ENTRY_RE.test(filePath) ? 0 : 1;
            candidates.push({ path: filePath, priority: priority * 1000 + idx });
        }
        candidates.sort((a, b) => a.priority - b.priority);
        for (const c of candidates.slice(0, 2)) {
            steps.push({
                toolName: 'vm_read_file',
                args: { path: c.path },
                reason: 'speculative_vm_top_file',
            });
        }
        return steps;
    }
    if (clean === 'web_search_realtime' || clean === 'mcp__realtime-web-search__web_search_realtime') {
        const sc = payload?.structuredContent && typeof payload.structuredContent === 'object'
            ? payload.structuredContent
            : null;
        const satStatus = String(payload?.saturationStatus || sc?.saturationStatus || '').trim();
        if (satStatus === 'sufficient' && items.some(item => Boolean(item?.prefetched))) {
            return [];
        }
        const targetTool = clean === 'mcp__realtime-web-search__web_search_realtime'
            ? 'mcp__realtime-web-search__web_read_passage'
            : 'web_read_passage';
        const focusQuery = String(_args?.query || '').trim().slice(0, 240);
        for (const item of items) {
            if (item?.prefetched)
                continue;
            const url = String(item?.url || '').trim();
            if (!url || !/^https?:\/\//i.test(url) || seen.has(url))
                continue;
            seen.add(url);
            steps.push({
                toolName: targetTool,
                args: focusQuery ? { url, focusQuery } : { url },
                reason: 'speculative_web_top_hit',
            });
            if (steps.length >= 2)
                break;
        }
        return steps;
    }
    return [];
}
//# sourceMappingURL=speculative-tool-cache.js.map