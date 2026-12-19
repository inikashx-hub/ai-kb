/**
 * Pack-scoped KV storage router with strict namespace isolation and explicit
 * cross-pack bridge grants. Prevents SBI PO study state and Code repo memory
 * from leaking across packs by default.
 * Zero Node/DOM globals.
 */
const NAMESPACE_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const UNSAFE_KEY_RE = /(?:^pack:|(?:^|\/)\.\.(?:\/|$)|[\x00-\x1f])/;
export function normalizePackNamespace(raw = '') {
    const clean = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
    if (!clean || !NAMESPACE_RE.test(clean)) {
        throw new Error(`Invalid pack namespace "${raw}". Expected lowercase alphanumeric, "-", or "_".`);
    }
    return clean;
}
export function validateScopedKey(rawKey = '') {
    const key = String(rawKey || '').trim();
    if (!key) {
        throw new Error('Storage key must be a non-empty string.');
    }
    if (UNSAFE_KEY_RE.test(key)) {
        throw new Error(`Rejected unsafe storage key "${key}". Namespace smuggling and traversal are disallowed.`);
    }
    return key;
}
export function buildNamespacedKey(namespace, key) {
    const ns = normalizePackNamespace(namespace);
    const safeKey = validateScopedKey(key);
    return `pack:${ns}:${safeKey}`;
}
export function createInMemoryKvAdapter() {
    const map = new Map();
    return {
        get(key) {
            return map.get(key);
        },
        set(key, value) {
            map.set(key, value);
        },
        delete(key) {
            return map.delete(key);
        },
        listKeys(prefix) {
            const out = [];
            for (const k of map.keys()) {
                if (k.startsWith(prefix))
                    out.push(k);
            }
            return out.sort();
        },
    };
}
export function isBridgeGrantActive(grant, fromPackId, toPackId, key, nowMs) {
    if (grant.fromPackId !== fromPackId || grant.toPackId !== toPackId)
        return false;
    if (grant.expiresAt) {
        const exp = Date.parse(grant.expiresAt);
        if (!Number.isNaN(exp) && exp <= nowMs)
            return false;
    }
    const prefix = grant.keyPrefix || '';
    if (prefix === '*')
        return true;
    return key.startsWith(prefix);
}
export function createPackScopedStore(opts) {
    const ns = normalizePackNamespace(opts.namespace);
    const nsPrefix = `pack:${ns}:`;
    async function readRaw(targetNs, key) {
        return opts.kv.get(buildNamespacedKey(targetNs, key));
    }
    function parseJson(raw) {
        if (raw === undefined)
            return undefined;
        try {
            return JSON.parse(raw);
        }
        catch {
            return undefined;
        }
    }
    return {
        packId: opts.packId,
        namespace: ns,
        async get(key) {
            const raw = await readRaw(ns, key);
            return parseJson(raw);
        },
        async set(key, value) {
            const serialized = JSON.stringify(value);
            await opts.kv.set(buildNamespacedKey(ns, key), serialized);
        },
        async delete(key) {
            return opts.kv.delete(buildNamespacedKey(ns, key));
        },
        async listKeys(prefix = '') {
            const fullPrefix = prefix ? `${nsPrefix}${validateScopedKey(prefix)}` : nsPrefix;
            const keys = await opts.kv.listKeys(fullPrefix);
            return keys
                .filter(k => k.startsWith(nsPrefix))
                .map(k => k.slice(nsPrefix.length))
                .sort();
        },
        async readFromBridge(sourcePackId, key) {
            const safeKey = validateScopedKey(key);
            const sourceId = String(sourcePackId || '').trim();
            if (sourceId === opts.packId) {
                const raw = await readRaw(ns, safeKey);
                return { allowed: true, value: parseJson(raw), grantId: 'self' };
            }
            const sourceNs = opts.resolveNamespace(sourceId);
            if (!sourceNs) {
                return {
                    allowed: false,
                    reason: `Unknown source pack "${sourceId}".`,
                };
            }
            const nowMs = opts.now().getTime();
            const match = opts.listBridgeGrants().find(g => isBridgeGrantActive(g, sourceId, opts.packId, safeKey, nowMs));
            if (!match) {
                return {
                    allowed: false,
                    reason: `No active bridge grant allows pack "${opts.packId}" to read "${safeKey}" from "${sourceId}".`,
                };
            }
            const raw = await readRaw(sourceNs, safeKey);
            return {
                allowed: true,
                value: parseJson(raw),
                grantId: match.id,
            };
        },
        async exportSnapshot() {
            const keys = await opts.kv.listKeys(nsPrefix);
            const snapshot = {};
            for (const fullKey of keys) {
                if (!fullKey.startsWith(nsPrefix))
                    continue;
                const localKey = fullKey.slice(nsPrefix.length);
                snapshot[localKey] = parseJson(await opts.kv.get(fullKey));
            }
            return snapshot;
        },
    };
}
//# sourceMappingURL=pack-store.js.map