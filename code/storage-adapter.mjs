/**
 * code/storage-adapter.mjs
 *
 * Lightweight localStorage / in-memory workspace storage adapter for the
 * standalone /code workbench surface.
 */

const DEFAULT_PREFIX = 'aikb_code_ws_v1:';

export function createCodeStorageAdapter({ prefix = DEFAULT_PREFIX } = {}) {
  const memory = new Map();
  const hasLocalStorage = () => {
    try {
      return typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage !== null;
    } catch {
      return false;
    }
  };

  const fullKey = key => `${prefix}${String(key || 'default')}`;

  return {
    get(key, fallback = null) {
      const k = fullKey(key);
      if (hasLocalStorage()) {
        try {
          const raw = globalThis.localStorage.getItem(k);
          return raw === null ? fallback : JSON.parse(raw);
        } catch {
          return fallback;
        }
      }
      return memory.has(k) ? memory.get(k) : fallback;
    },
    set(key, value) {
      const k = fullKey(key);
      if (hasLocalStorage()) {
        try {
          globalThis.localStorage.setItem(k, JSON.stringify(value));
          return true;
        } catch {
          return false;
        }
      }
      memory.set(k, value);
      return true;
    },
    remove(key) {
      const k = fullKey(key);
      if (hasLocalStorage()) {
        try {
          globalThis.localStorage.removeItem(k);
        } catch {}
      }
      memory.delete(k);
    },
    listKeys() {
      const keys = [];
      if (hasLocalStorage()) {
        try {
          for (let i = 0; i < globalThis.localStorage.length; i++) {
            const k = globalThis.localStorage.key(i);
            if (k && k.startsWith(prefix)) keys.push(k.slice(prefix.length));
          }
          return keys;
        } catch {}
      }
      for (const k of memory.keys()) {
        if (k.startsWith(prefix)) keys.push(k.slice(prefix.length));
      }
      return keys;
    },
  };
}
