/**
 * Pure WebCrypto byte encoding, HMAC signed session cookies, origin checks,
 * and PBKDF2 passcode hashing shared identically across Node 22+, Browsers, and Workers.
 */
export const SESSION_COOKIE_NAME = 'ai_kb_session';
export const DEFAULT_SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const PBKDF2_ITERATIONS = 100_000;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
export function utf8ToBytes(str) {
    return textEncoder.encode(String(str ?? ''));
}
export function bytesToUtf8(bytes) {
    return textDecoder.decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
}
export function bytesToBase64(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (typeof Buffer !== 'undefined') {
        return Buffer.from(u8).toString('base64');
    }
    let bin = '';
    for (let i = 0; i < u8.length; i++) {
        bin += String.fromCharCode(u8[i]);
    }
    return btoa(bin);
}
export function base64ToBytes(str) {
    const clean = String(str || '').trim();
    if (!clean)
        return new Uint8Array(0);
    if (typeof Buffer !== 'undefined') {
        return new Uint8Array(Buffer.from(clean, 'base64'));
    }
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
        out[i] = bin.charCodeAt(i);
    }
    return out;
}
export function bytesToBase64Url(bytes) {
    return bytesToBase64(bytes)
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');
}
export function base64UrlToBytes(str) {
    const s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
    return base64ToBytes(s + pad);
}
export function concatBytes(...arrays) {
    let total = 0;
    for (const a of arrays)
        total += a.length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const a of arrays) {
        out.set(a, offset);
        offset += a.length;
    }
    return out;
}
export function constantTimeEqual(a, b) {
    if (a === null || a === undefined || b === null || b === undefined)
        return false;
    const x = typeof a === 'string' ? utf8ToBytes(a) : (a instanceof Uint8Array || a instanceof ArrayBuffer || ArrayBuffer.isView(a) ? new Uint8Array(a) : Array.isArray(a) ? Uint8Array.from(a) : null);
    const y = typeof b === 'string' ? utf8ToBytes(b) : (b instanceof Uint8Array || b instanceof ArrayBuffer || ArrayBuffer.isView(b) ? new Uint8Array(b) : Array.isArray(b) ? Uint8Array.from(b) : null);
    if (!x || !y || x.length !== y.length)
        return false;
    let diff = 0;
    for (let i = 0; i < x.length; i++) {
        diff |= x[i] ^ y[i];
    }
    return diff === 0;
}
export function randomTokenBase64Url(byteLength = 32) {
    if (!Number.isFinite(byteLength) || byteLength <= 0) {
        throw new RangeError('byteLength must be a positive finite number.');
    }
    const buf = new Uint8Array(Math.floor(byteLength));
    globalThis.crypto.getRandomValues(buf);
    return bytesToBase64Url(buf);
}
export async function sha256Bytes(input) {
    const bytes = typeof input === 'string' ? utf8ToBytes(input) : new Uint8Array(input);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return new Uint8Array(digest);
}
export function createBoundedLruCache(maxEntries) {
    const cap = Math.max(1, Math.floor(maxEntries));
    const store = new Map();
    return {
        get(key) {
            const val = store.get(key);
            if (val === undefined)
                return undefined;
            store.delete(key);
            store.set(key, val);
            return val;
        },
        set(key, value) {
            if (store.has(key))
                store.delete(key);
            store.set(key, value);
            if (store.size > cap) {
                const oldestKey = store.keys().next().value;
                if (oldestKey !== undefined)
                    store.delete(oldestKey);
            }
        },
        delete(key, expected) {
            if (expected !== undefined && store.get(key) !== expected)
                return;
            store.delete(key);
        },
    };
}
const hmacKeyCache = createBoundedLruCache(16);
export async function importHmacKey(secretInput) {
    const raw = secretInput instanceof Uint8Array
        ? secretInput
        : utf8ToBytes(String(secretInput || ''));
    if (!raw.length)
        throw new Error('Signing secret cannot be empty.');
    const cacheKey = bytesToBase64Url(await sha256Bytes(raw));
    const cached = hmacKeyCache.get(cacheKey);
    if (cached)
        return cached;
    const promise = globalThis.crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    hmacKeyCache.set(cacheKey, promise);
    return promise.catch(err => {
        hmacKeyCache.delete(cacheKey, promise);
        throw err;
    });
}
export async function createSignedSessionToken(payload, secretInput, ttlMs = DEFAULT_SESSION_TTL_MS, nowMs = Date.now()) {
    const body = {
        sid: String(payload?.sid || randomTokenBase64Url(18)),
        sub: String(payload?.sub || 'workspace-owner'),
        method: String(payload?.method || 'passcode'),
        label: String(payload?.label || ''),
        iat: nowMs,
        exp: nowMs + Math.max(60_000, Number(ttlMs || DEFAULT_SESSION_TTL_MS)),
    };
    const encodedPayload = bytesToBase64Url(utf8ToBytes(JSON.stringify(body)));
    const key = await importHmacKey(secretInput);
    const sig = await globalThis.crypto.subtle.sign('HMAC', key, utf8ToBytes(encodedPayload));
    return `${encodedPayload}.${bytesToBase64Url(new Uint8Array(sig))}`;
}
export async function verifySignedSessionToken(token, secretInput, nowMs = Date.now()) {
    const raw = String(token || '').trim();
    const dot = raw.indexOf('.');
    if (dot <= 0 || dot >= raw.length - 1) {
        return { ok: false, reason: 'malformed' };
    }
    const encodedPayload = raw.slice(0, dot);
    const encodedSig = raw.slice(dot + 1);
    if (!encodedPayload || !encodedSig || encodedSig.includes('.')) {
        return { ok: false, reason: 'malformed' };
    }
    try {
        const key = await importHmacKey(secretInput);
        const sigBytes = base64UrlToBytes(encodedSig);
        const valid = await globalThis.crypto.subtle.verify('HMAC', key, sigBytes, utf8ToBytes(encodedPayload));
        if (!valid)
            return { ok: false, reason: 'invalid_signature' };
        const parsed = JSON.parse(bytesToUtf8(base64UrlToBytes(encodedPayload)));
        if (!parsed || typeof parsed !== 'object' || !parsed.sid) {
            return { ok: false, reason: 'invalid_payload' };
        }
        if (!Number.isFinite(nowMs) || !Number.isFinite(parsed.exp) || parsed.exp <= nowMs) {
            return { ok: false, reason: 'expired' };
        }
        return { ok: true, payload: parsed };
    }
    catch {
        return { ok: false, reason: 'invalid_token' };
    }
}
export function parseCookieHeader(headerValue) {
    const out = {};
    const raw = String(headerValue || '');
    if (!raw)
        return out;
    for (const part of raw.split(';')) {
        const eq = part.indexOf('=');
        if (eq <= 0)
            continue;
        const key = part.slice(0, eq).trim();
        const val = part.slice(eq + 1).trim();
        if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype')
            continue;
        try {
            out[key] = decodeURIComponent(val);
        }
        catch {
            continue;
        }
    }
    return out;
}
export function formatSessionCookieHeader(token, options = {}) {
    const name = String(options.name || SESSION_COOKIE_NAME);
    const clear = Boolean(options.clear);
    const isSecure = options.isSecure !== false;
    const maxAgeSec = clear
        ? 0
        : Math.max(60, Math.floor(Number(options.maxAgeSec || DEFAULT_SESSION_TTL_MS / 1000)));
    const parts = [
        `${name}=${clear ? '' : encodeURIComponent(String(token || ''))}`,
        'Path=/',
        'HttpOnly',
        isSecure ? 'SameSite=None' : 'SameSite=Lax',
        ...(isSecure ? ['Secure', 'Partitioned'] : []),
        `Max-Age=${maxAgeSec}`,
    ];
    return parts.join('; ');
}
export function verifyCookieRequestOrigin(headers, allowedOrigins = [], options = {}) {
    const h = headers && typeof headers.get === 'function'
        ? (name) => headers.get(name) || ''
        : (name) => {
            if (!headers || typeof headers !== 'object')
                return '';
            const rec = headers;
            return String(rec[name] || rec[name.toLowerCase()] || '');
        };
    const originHeader = String(h('origin') || '').trim();
    const refererHeader = String(h('referer') || '').trim();
    const trustForwarded = options?.trustForwardedHost === true;
    const hostHeader = String((trustForwarded ? h('x-forwarded-host') : '') || h('host') || '').trim().toLowerCase();
    let requestOrigin = '';
    if (originHeader && originHeader !== 'null') {
        try {
            requestOrigin = new URL(originHeader).origin.toLowerCase();
        }
        catch {
            return { ok: false, reason: 'invalid_origin' };
        }
    }
    else if (refererHeader) {
        try {
            requestOrigin = new URL(refererHeader).origin.toLowerCase();
        }
        catch {
            return { ok: false, reason: 'invalid_referer' };
        }
    }
    else {
        return { ok: false, reason: 'missing_origin' };
    }
    if (hostHeader) {
        try {
            const parsedOrigin = new URL(requestOrigin);
            if (parsedOrigin.host.toLowerCase() === hostHeader) {
                return { ok: true, origin: requestOrigin };
            }
        }
        catch { }
    }
    const normalizedAllowed = new Set((Array.isArray(allowedOrigins) ? allowedOrigins : [])
        .map(o => {
        try {
            return new URL(String(o || '').trim()).origin.toLowerCase();
        }
        catch {
            return '';
        }
    })
        .filter(Boolean));
    if (normalizedAllowed.has(requestOrigin)) {
        return { ok: true, origin: requestOrigin };
    }
    return { ok: false, reason: 'origin_mismatch', origin: requestOrigin };
}
export async function hashPasscode(passcode, iterations = PBKDF2_ITERATIONS) {
    const clean = String(passcode || '');
    if (clean.length < 6) {
        throw new Error('Passcode must be at least 6 characters.');
    }
    if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 2_000_000) {
        throw new RangeError('PBKDF2 iterations must be an integer between 10,000 and 2,000,000.');
    }
    const salt = new Uint8Array(16);
    globalThis.crypto.getRandomValues(salt);
    const keyMaterial = await globalThis.crypto.subtle.importKey('raw', utf8ToBytes(clean), 'PBKDF2', false, ['deriveBits']);
    let actualIterations = iterations;
    let bits;
    try {
        bits = await globalThis.crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: actualIterations }, keyMaterial, 256);
    }
    catch (err) {
        if (actualIterations > 100_000) {
            actualIterations = 100_000;
            bits = await globalThis.crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: actualIterations }, keyMaterial, 256);
        }
        else {
            throw err;
        }
    }
    return `pbkdf2_sha256$${actualIterations}$${bytesToBase64Url(salt)}$${bytesToBase64Url(new Uint8Array(bits))}`;
}
export async function verifyPasscodeHash(passcode, storedHash) {
    const parts = String(storedHash || '').split('$');
    if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256')
        return false;
    const iterations = Number(parts[1]);
    if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 2_000_000) {
        return false;
    }
    try {
        const salt = base64UrlToBytes(parts[2]);
        const expected = base64UrlToBytes(parts[3]);
        if (salt.length < 16 || expected.length !== 32) {
            return false;
        }
        const keyMaterial = await globalThis.crypto.subtle.importKey('raw', utf8ToBytes(String(passcode || '')), 'PBKDF2', false, ['deriveBits']);
        const derived = await globalThis.crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations }, keyMaterial, expected.length * 8);
        return constantTimeEqual(new Uint8Array(derived), expected);
    }
    catch {
        return false;
    }
}
//# sourceMappingURL=duet-crypto.js.map