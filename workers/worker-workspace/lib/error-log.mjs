/**
 * Self-contained error logging helpers for Cloudflare Worker modules.
 * Kept inside workers/worker-workspace/lib/ so Wrangler bundles with zero external deps.
 */

export function isDebugErrorsEnabled() {
  return globalThis.__AIKB_DEBUG_ERRORS === true;
}

export function formatCaughtError(err) {
  if (err instanceof Error) return err.message || err.name || 'Error';
  return String(err);
}

/**
 * Logs a non-fatal error when `globalThis.__AIKB_DEBUG_ERRORS === true`.
 * @param {string} scope - Short `module:operation` label.
 * @param {unknown} err - Caught error value.
 */
export function logSwallowed(scope, err) {
  if (!isDebugErrorsEnabled()) return;
  if (typeof console !== 'undefined' && typeof console.debug === 'function') {
    console.debug(`[swallowed:${scope}] ${formatCaughtError(err)}`);
  }
}

/**
 * Logs a SQLite migration error unless it is an expected duplicate-column error.
 * @param {string} scope
 * @param {unknown} err
 */
export function logSchemaMigrationError(scope, err) {
  const msg = formatCaughtError(err);
  if (/duplicate column|already exists/i.test(msg)) {
    logSwallowed(scope, err);
    return;
  }
  if (typeof console !== 'undefined' && typeof console.warn === 'function') {
    console.warn(`[migration:${scope}] ${msg}`);
  }
}
