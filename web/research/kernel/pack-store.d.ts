/**
 * Pack-scoped KV storage router with strict namespace isolation and explicit
 * cross-pack bridge grants. Prevents SBI PO study state and Code repo memory
 * from leaking across packs by default.
 * Zero Node/DOM globals.
 */
import type { KernelKvAdapter, PackScopedStore, PackStorageBridgeGrant } from './types.js';
export declare function normalizePackNamespace(raw?: string): string;
export declare function validateScopedKey(rawKey?: string): string;
export declare function buildNamespacedKey(namespace: string, key: string): string;
export declare function createInMemoryKvAdapter(): KernelKvAdapter;
export declare function isBridgeGrantActive(grant: PackStorageBridgeGrant, fromPackId: string, toPackId: string, key: string, nowMs: number): boolean;
export declare function createPackScopedStore(opts: {
    packId: string;
    namespace: string;
    kv: KernelKvAdapter;
    resolveNamespace: (packId: string) => string | null;
    listBridgeGrants: () => PackStorageBridgeGrant[];
    now: () => Date;
}): PackScopedStore;
//# sourceMappingURL=pack-store.d.ts.map