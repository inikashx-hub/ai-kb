/**
 * Browser-and-Node-safe opt-in diagnostic logging for non-fatal catch blocks in src/research.
 * Silent by default; enabled with `AIKB_DEBUG_ERRORS=1` or `globalThis.__AIKB_DEBUG_ERRORS = true`.
 */
function isDebugEnabled() {
    const g = globalThis;
    if (g.__AIKB_DEBUG_ERRORS === true)
        return true;
    if (g.process?.env?.AIKB_DEBUG_ERRORS === '1')
        return true;
    return false;
}
export function formatCaughtError(err) {
    if (err instanceof Error)
        return err.message || err.name || 'Error';
    return String(err);
}
export function logSwallowed(scope, err) {
    if (!isDebugEnabled())
        return;
    if (typeof console !== 'undefined' && typeof console.debug === 'function') {
        console.debug(`[swallowed:${scope}] ${formatCaughtError(err)}`);
    }
}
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
//# sourceMappingURL=error-log.js.map