export function createCodingStorageAdapter(prefix = 'aikb_code_') {
  const mem = new Map();
  const hasLocalStorage = () => {
    try { return typeof localStorage !== 'undefined' && localStorage !== null; } catch { return false; }
  };
  return {
    get(key, fallback = null) {
      const k = `${prefix}${key}`;
      if (hasLocalStorage()) {
        try {
          const raw = localStorage.getItem(k);
          return raw !== null ? JSON.parse(raw) : fallback;
        } catch { return fallback; }
      }
      return mem.has(k) ? mem.get(k) : fallback;
    },
    set(key, value) {
      const k = `${prefix}${key}`;
      if (hasLocalStorage()) {
        try { localStorage.setItem(k, JSON.stringify(value)); } catch {}
      } else {
        mem.set(k, value);
      }
    },
    remove(key) {
      const k = `${prefix}${key}`;
      if (hasLocalStorage()) {
        try { localStorage.removeItem(k); } catch {}
      } else {
        mem.delete(k);
      }
    },
  };
}
