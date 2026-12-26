/**
 * Browser-and-Node-safe opt-in diagnostic logging for non-fatal catch blocks in src/research.
 * Silent by default; enabled with `AIKB_DEBUG_ERRORS=1` or `globalThis.__AIKB_DEBUG_ERRORS = true`.
 */
export declare function formatCaughtError(err: unknown): string;
export declare function logSwallowed(scope: string, err: unknown): void;
export declare function logSchemaMigrationError(scope: string, err: unknown): void;
//# sourceMappingURL=error-log.d.ts.map