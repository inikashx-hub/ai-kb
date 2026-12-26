/**
 * Pure WebCrypto byte encoding, HMAC signed session cookies, origin checks,
 * and PBKDF2 passcode hashing shared identically across Node 22+, Browsers, and Workers.
 */
export declare const SESSION_COOKIE_NAME = "ai_kb_session";
export declare const DEFAULT_SESSION_TTL_MS: number;
export declare const PBKDF2_ITERATIONS = 120000;
export declare function utf8ToBytes(str: any): Uint8Array;
export declare function bytesToUtf8(bytes: ArrayLike<number> | ArrayBuffer | Uint8Array): string;
export declare function bytesToBase64(bytes: ArrayLike<number> | ArrayBuffer | Uint8Array): string;
export declare function base64ToBytes(str: string): Uint8Array;
export declare function bytesToBase64Url(bytes: ArrayLike<number> | ArrayBuffer | Uint8Array): string;
export declare function base64UrlToBytes(str: string): Uint8Array;
export declare function concatBytes(...arrays: Uint8Array[]): Uint8Array;
export declare function constantTimeEqual(a: string | Uint8Array | ArrayLike<number> | ArrayBuffer, b: string | Uint8Array | ArrayLike<number> | ArrayBuffer): boolean;
export declare function randomTokenBase64Url(byteLength?: number): string;
export declare function sha256Bytes(input: string | Uint8Array | ArrayBuffer): Promise<Uint8Array>;
export declare function createBoundedLruCache<V>(maxEntries: number): {
    get(key: string): V | undefined;
    set(key: string, value: V): void;
    delete(key: string, expected?: V): void;
};
export declare function importHmacKey(secretInput: string | Uint8Array): Promise<CryptoKey>;
export interface SignedSessionPayload {
    sid: string;
    sub: string;
    method: string;
    label: string;
    iat: number;
    exp: number;
}
export declare function createSignedSessionToken(payload: Partial<SignedSessionPayload> | any, secretInput: string | Uint8Array, ttlMs?: number, nowMs?: number): Promise<string>;
export declare function verifySignedSessionToken(token: string, secretInput: string | Uint8Array, nowMs?: number): Promise<{
    ok: true;
    payload: SignedSessionPayload;
} | {
    ok: false;
    reason: string;
}>;
export declare function parseCookieHeader(headerValue: string): Record<string, string>;
export declare function formatSessionCookieHeader(token: string, options?: {
    name?: string;
    clear?: boolean;
    isSecure?: boolean;
    maxAgeSec?: number;
}): string;
export declare function verifyCookieRequestOrigin(headers: {
    get?: (name: string) => string | null | undefined;
} | Record<string, unknown> | null | undefined, allowedOrigins?: string[], options?: {
    trustForwardedHost?: boolean;
}): {
    ok: boolean;
    reason?: string;
    origin?: string;
};
export declare function hashPasscode(passcode: string, iterations?: number): Promise<string>;
export declare function verifyPasscodeHash(passcode: string, storedHash: string): Promise<boolean>;
//# sourceMappingURL=duet-crypto.d.ts.map