/**
 * Dedicated Browser WASM & Isolated Worker Runtime:
 * - Zero DOM, zero localStorage, zero network access inside user scripts
 * - Single-threaded JS Worker execution with shadowed network/storage globals
 * - Lazy-loaded single-threaded Pyodide (Python) cached in `aikb-wasm-runtime-v1`
 * - Ephemeral per-thread OPFS scratch directory (`/aikb-scratch/<threadId>/`)
 *   with automatic in-memory Map fallback when OPFS is unavailable
 */
export {};
//# sourceMappingURL=sandbox-worker.d.ts.map