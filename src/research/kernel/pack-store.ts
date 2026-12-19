/**
 * Pack-scoped KV storage router with strict namespace isolation and explicit
 * cross-pack bridge grants. Prevents SBI PO study state and Code repo memory
 * from leaking across packs by default.
 * Zero Node/DOM globals.
 */

import type { KernelKvAdapter, PackScopedStore, PackStorageBridgeGrant } from './types.js';

const NAMESPACE_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const UNSAFE_KEY_RE = /(?:^pack:|(?:^|\/)\.\.(?:\/|$)|[\x00-\x1f])/;

export function normalizePackNamespace(raw = ''): string {
  const clean = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!clean || !NAMESPACE_RE.test(clean)) {
    throw new Error(`Invalid pack namespace "${raw}". Expected lowercase alphanumeric, "-", or "_".`);
  }
  return clean;
}

export function validateScopedKey(rawKey = ''): string {
  const key = String(rawKey || '').trim();
  if (!key) {
    throw new Error('Storage key must be a non-empty string.');
  }
  if (UNSAFE_KEY_RE.test(key)) {
    throw new Error(`Rejected unsafe storage key "${key}". Namespace smuggling and traversal are disallowed.`);
  }
  return key;
}

export function buildNamespacedKey(namespace: string, key: string): string {
  const ns = normalizePackNamespace(namespace);
  const safeKey = validateScopedKey(key);
  return `pack:${ns}:${safeKey}`;
}

export function createInMemoryKvAdapter(): KernelKvAdapter {
  const map = new Map<string, string>();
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
      const out: string[] = [];
      for (const k of map.keys()) {
        if (k.startsWith(prefix)) out.push(k);
      }
      return out.sort();
    },
  };
}

export function isBridgeGrantActive(
  grant: PackStorageBridgeGrant,
  fromPackId: string,
  toPackId: string,
  key: string,
  nowMs: number
): boolean {
  if (grant.fromPackId !== fromPackId || grant.toPackId !== toPackId) return false;
  if (grant.expiresAt) {
    const exp = Date.parse(grant.expiresAt);
    if (!Number.isNaN(exp) && exp <= nowMs) return false;
  }
  const prefix = grant.keyPrefix || '';
  if (prefix === '*') return true;
  return key.startsWith(prefix);
}

export function createPackScopedStore(opts: {
  packId: string;
  namespace: string;
  kv: KernelKvAdapter;
  resolveNamespace: (packId: string) => string | null;
  listBridgeGrants: () => PackStorageBridgeGrant[];
  now: () => Date;
}): PackScopedStore {
  const ns = normalizePackNamespace(opts.namespace);
  const nsPrefix = `pack:${ns}:`;

  async function readRaw(targetNs: string, key: string): Promise<string | undefined> {
    return opts.kv.get(buildNamespacedKey(targetNs, key));
  }

  function parseJson<T>(raw: string | undefined): T | undefined {
    if (raw === undefined) return undefined;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return undefined;
    }
  }

  return {
    packId: opts.packId,
    namespace: ns,

    async get<T = unknown>(key: string): Promise<T | undefined> {
      const raw = await readRaw(ns, key);
      return parseJson<T>(raw);
    },

    async set<T = unknown>(key: string, value: T): Promise<void> {
      const serialized = JSON.stringify(value);
      await opts.kv.set(buildNamespacedKey(ns, key), serialized);
    },

    async delete(key: string): Promise<boolean> {
      return opts.kv.delete(buildNamespacedKey(ns, key));
    },

    async listKeys(prefix = ''): Promise<string[]> {
      const fullPrefix = prefix ? `${nsPrefix}${validateScopedKey(prefix)}` : nsPrefix;
      const keys = await opts.kv.listKeys(fullPrefix);
      return keys
        .filter(k => k.startsWith(nsPrefix))
        .map(k => k.slice(nsPrefix.length))
        .sort();
    },

    async readFromBridge<T = unknown>(sourcePackId: string, key: string) {
      const safeKey = validateScopedKey(key);
      const sourceId = String(sourcePackId || '').trim();
      if (sourceId === opts.packId) {
        const raw = await readRaw(ns, safeKey);
        return { allowed: true, value: parseJson<T>(raw), grantId: 'self' };
      }

      const sourceNs = opts.resolveNamespace(sourceId);
      if (!sourceNs) {
        return {
          allowed: false,
          reason: `Unknown source pack "${sourceId}".`,
        };
      }

      const nowMs = opts.now().getTime();
      const match = opts.listBridgeGrants().find(g =>
        isBridgeGrantActive(g, sourceId, opts.packId, safeKey, nowMs)
      );
      if (!match) {
        return {
          allowed: false,
          reason: `No active bridge grant allows pack "${opts.packId}" to read "${safeKey}" from "${sourceId}".`,
        };
      }

      const raw = await readRaw(sourceNs, safeKey);
      return {
        allowed: true,
        value: parseJson<T>(raw),
        grantId: match.id,
      };
    },

    async exportSnapshot(): Promise<Record<string, unknown>> {
      const keys = await opts.kv.listKeys(nsPrefix);
      const snapshot: Record<string, unknown> = {};
      for (const fullKey of keys) {
        if (!fullKey.startsWith(nsPrefix)) continue;
        const localKey = fullKey.slice(nsPrefix.length);
        snapshot[localKey] = parseJson(await opts.kv.get(fullKey));
      }
      return snapshot;
    },
  };
}
