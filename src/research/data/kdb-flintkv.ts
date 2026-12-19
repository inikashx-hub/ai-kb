/**
 * Pure runtime-agnostic SQLite transaction & snapshot read helpers for Durable Objects & node:sqlite.
 * Handles nested calls safely and gracefully falls back when driver doesn't support explicit transactions.
 */

export function createSnapshotIterator<T = any>(items: Iterable<T> = []) {
  const frozen = Object.freeze(Array.isArray(items) ? items.slice() : Array.from(items || []));
  return {
    get length() {
      return frozen.length;
    },
    toArray() {
      return frozen.slice();
    },
    [Symbol.iterator](): Iterator<T> {
      let i = 0;
      return {
        next(): IteratorResult<T> {
          if (i < frozen.length) return { value: frozen[i++], done: false };
          return { value: undefined as any, done: true };
        },
      };
    },
  };
}

const activeTxDepth = new WeakMap<object, number>();

export function executeSqlBatchTx<R = any>(sql: any, fn: () => R): R {
  if (typeof fn !== 'function') return undefined as any;
  if (!sql || typeof sql.exec !== 'function') {
    return fn();
  }
  const depth = activeTxDepth.get(sql) || 0;
  if (depth > 0) {
    return fn();
  }
  let began = false;
  try {
    sql.exec('BEGIN IMMEDIATE');
    began = true;
  } catch {
    try {
      sql.exec('BEGIN');
      began = true;
    } catch {
      began = false;
    }
  }
  activeTxDepth.set(sql, depth + 1);
  try {
    const result = fn();
    if (began) {
      try { sql.exec('COMMIT'); } catch {}
    }
    return result;
  } catch (err) {
    if (began) {
      try { sql.exec('ROLLBACK'); } catch {}
    }
    throw err;
  } finally {
    if (depth === 0) activeTxDepth.delete(sql);
    else activeTxDepth.set(sql, depth);
  }
}

export function executeSqlReadSnapshot<R = any>(sql: any, fn: () => R): R {
  if (typeof fn !== 'function') return undefined as any;
  if (!sql || typeof sql.exec !== 'function') {
    return fn();
  }
  const depth = activeTxDepth.get(sql) || 0;
  if (depth > 0) {
    return fn();
  }
  let began = false;
  try {
    sql.exec('BEGIN');
    began = true;
  } catch {
    began = false;
  }
  activeTxDepth.set(sql, depth + 1);
  try {
    return fn();
  } finally {
    if (began) {
      try { sql.exec('COMMIT'); } catch {
        try { sql.exec('ROLLBACK'); } catch {}
      }
    }
    if (depth === 0) activeTxDepth.delete(sql);
    else activeTxDepth.set(sql, depth);
  }
}
