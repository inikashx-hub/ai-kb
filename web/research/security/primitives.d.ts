/**
 * Shared cryptographic hashing and deterministic canonical JSON primitives
 * for Security & Policy modules (zero runtime/domain dependencies).
 */
/**
 * Pure-JS synchronous SHA-256 returning raw 32-byte digest for HMAC and hex helpers.
 */
export declare function sha256BytesSync(bytes: Uint8Array): Uint8Array;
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
/**
 * Shared SSRF guard checking whether a hostname or IP literal resolves to
 * localhost, internal DNS suffixes, private/CGNAT/link-local IPv4 ranges,
 * IPv6 ULA/link-local ranges, or IPv4-mapped/compatible IPv6 addresses
 * in both dotted-quad and hex-normalized forms.
 */
export declare function isPrivateOrLocalHostname(rawHost?: string): boolean;
//# sourceMappingURL=primitives.d.ts.map