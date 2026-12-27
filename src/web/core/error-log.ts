/**
 * Browser-safe opt-in diagnostic logging for non-fatal catch blocks in src/web.
 * Silent by default; enabled via `globalThis.__AIKB_DEBUG_ERRORS = true`.
 */

function isDebugEnabled(): boolean {
  const g = globalThis as { __AIKB_DEBUG_ERRORS?: boolean };
  return g.__AIKB_DEBUG_ERRORS === true;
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
