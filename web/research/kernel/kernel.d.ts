/**
 * Thin runtime-agnostic Microkernel for managing isolated domain packs
 * over shared src/research/ security, routing, and compression primitives.
 *
 * Four core seams:
 *   1. Pack Registry (PackManifest) — zero pack-specific conditionals
 *   2. Pack-Scoped Storage (getPackStore + explicit bridge grants)
 *   3. Policy-Guarded Syscall Boundary (dispatchTool -> allowlist -> Progent -> agent-libOS + evidence chain)
 *   4. Run Router (routeRun -> gemini-cascade + COMA isolated compression budgets)
 */
import type { Kernel, KernelOptions, PackManifest } from './types.js';
export declare function normalizePackManifest(raw: PackManifest): PackManifest;
export declare function createKernel(options?: KernelOptions): Kernel;
//# sourceMappingURL=kernel.d.ts.map