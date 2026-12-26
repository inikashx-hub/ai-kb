/**
 * Shared cryptographic hashing and deterministic canonical JSON primitives
 * for Security & Policy modules (zero runtime/domain dependencies).
 */
/**
 * Pure-JS synchronous SHA-256 hex digest so Node, Cloudflare Workers, and browsers
 * produce identical cryptographic state digests without async boundaries.
 */
export declare function sha256HexSync(str?: string): string;
/**
 * Deterministic key-sorted JSON serialization suitable for cryptographic hashing.
 */
export declare function canonicalizeJson(value: unknown): string;
export declare function canonicalCavJson(val: unknown): string;
export declare function sha256HexAsync(input?: string): Promise<string>;
/**
 * Runtime-agnostic CSPRNG hex token helper for non-deterministic identifiers.
 */
export declare function randomHexToken(byteLen?: number): string;
//# sourceMappingURL=primitives.d.ts.map