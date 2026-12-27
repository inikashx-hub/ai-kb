/**
 * Shared diagnostic helpers for non-fatal catch blocks in Node server/CLI/lib code.
 * Keeps normal output quiet while ensuring swallowed errors are observable when
 * `AIKB_DEBUG_ERRORS=1` or `globalThis.__AIKB_DEBUG_ERRORS === true` is set.
 */

export function isDebugErrorsEnabled() {
  if (globalThis.__AIKB_DEBUG_ERRORS === true) return true;
  if (typeof process !== 'undefined' && process?.env?.AIKB_DEBUG_ERRORS === '1') return true;
  return false;
}

export function formatCaughtError(err) {
  if (err instanceof Error) return err.message || err.name || 'Error';
  return String(err);
}

/**
 * Logs a non-fatal error when debug error logging is enabled.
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
 * Logs a non-fatal SQLite `ALTER TABLE ... ADD COLUMN` error only when it is
 * not an expected duplicate-column migration error (or when debug mode is on).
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

/**
 * Returns true when an error represents an expected missing-file or already-gone condition.
 * @param {unknown} err
 */
export function isBenignFsError(err) {
  const code = err && typeof err === 'object' ? /** @type {{ code?: string }} */ (err).code : undefined;
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'ESRCH';
}
