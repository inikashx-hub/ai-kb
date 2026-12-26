/**
 * Browser-and-Node-safe opt-in diagnostic logging for non-fatal catch blocks in src/research.
 * Silent by default; enabled with `AIKB_DEBUG_ERRORS=1` or `globalThis.__AIKB_DEBUG_ERRORS = true`.
 */

function isDebugEnabled(): boolean {
  const g = globalThis as { __AIKB_DEBUG_ERRORS?: boolean; process?: { env?: Record<string, string | undefined> } };
  if (g.__AIKB_DEBUG_ERRORS === true) return true;
  if (g.process?.env?.AIKB_DEBUG_ERRORS === '1') return true;
  return false;
}

export function formatCaughtError(err: unknown): string {
  if (err instanceof Error) return err.message || err.name || 'Error';
  return String(err);
}

export function logSwallowed(scope: string, err: unknown): void {
  if (!isDebugEnabled()) return;
  if (typeof console !== 'undefined' && typeof console.debug === 'function') {
    console.debug(`[swallowed:${scope}] ${formatCaughtError(err)}`);
  }
}

export function logSchemaMigrationError(scope: string, err: unknown): void {
  const msg = formatCaughtError(err);
  if (/duplicate column|already exists/i.test(msg)) {
    logSwallowed(scope, err);
    return;
  }
  if (typeof console !== 'undefined' && typeof console.warn === 'function') {
    console.warn(`[migration:${scope}] ${msg}`);
  }
}
