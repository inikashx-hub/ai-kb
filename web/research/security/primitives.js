/**
 * Shared cryptographic hashing and deterministic canonical JSON primitives
 * for Security & Policy modules (zero runtime/domain dependencies).
 */
const TEXT_ENCODER = new TextEncoder();
const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
/**
 * Pure-JS synchronous SHA-256 returning raw 32-byte digest for HMAC and hex helpers.
 */
export function sha256BytesSync(bytes) {
    const bitLen = bytes.length * 8;
    const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
    const padded = new Uint8Array(paddedLen);
    padded.set(bytes);
    padded[bytes.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
    view.setUint32(paddedLen - 4, bitLen >>> 0, false);
    const H = new Uint32Array([
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ]);
    const W = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let offset = 0; offset < paddedLen; offset += 64) {
        for (let i = 0; i < 16; i += 1) {
            W[i] = view.getUint32(offset + i * 4, false);
        }
        for (let i = 16; i < 64; i += 1) {
            const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
            const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
            W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
        }
        let [a, b, c, d, e, f, g, h] = H;
        for (let i = 0; i < 64; i += 1) {
            const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const ch = (e & f) ^ (~e & g);
            const temp1 = (h + S1 + ch + SHA256_K[i] + W[i]) >>> 0;
            const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const temp2 = (S0 + maj) >>> 0;
            h = g;
            g = f;
            f = e;
            e = (d + temp1) >>> 0;
            d = c;
            c = b;
            b = a;
            a = (temp1 + temp2) >>> 0;
        }
        H[0] = (H[0] + a) >>> 0;
        H[1] = (H[1] + b) >>> 0;
        H[2] = (H[2] + c) >>> 0;
        H[3] = (H[3] + d) >>> 0;
        H[4] = (H[4] + e) >>> 0;
        H[5] = (H[5] + f) >>> 0;
        H[6] = (H[6] + g) >>> 0;
        H[7] = (H[7] + h) >>> 0;
    }
    const out = new Uint8Array(32);
    const outView = new DataView(out.buffer);
    for (let i = 0; i < 8; i += 1)
        outView.setUint32(i * 4, H[i], false);
    return out;
}
/**
 * Pure-JS synchronous SHA-256 hex digest so Node, Cloudflare Workers, and browsers
 * produce identical cryptographic state digests without async boundaries.
 */
export function sha256HexSync(str = '') {
    const digest = sha256BytesSync(TEXT_ENCODER.encode(String(str ?? '')));
    let out = '';
    for (let i = 0; i < digest.length; i += 1)
        out += digest[i].toString(16).padStart(2, '0');
    return out;
}
const MAX_CANONICAL_STEPS = 50_000;
function sortPlainValue(val, depth = 0, seen = new WeakSet(), budget = { steps: 0 }) {
    if (budget.steps >= MAX_CANONICAL_STEPS)
        return '[Truncated]';
    budget.steps += 1;
    if (depth > 24 || val === null || val === undefined)
        return null;
    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
        return val;
    }
    if (val instanceof Date) {
        return Number.isNaN(val.getTime()) ? null : val.toISOString();
    }
    if (typeof val === 'object') {
        if (seen.has(val))
            return '[Circular]';
        seen.add(val);
        try {
            if (Array.isArray(val)) {
                const remaining = MAX_CANONICAL_STEPS - budget.steps;
                if (remaining <= 0)
                    return '[Truncated]';
                const truncated = val.length > remaining;
                const limit = truncated ? remaining : val.length;
                const arrOut = new Array(truncated ? limit + 1 : limit);
                let filled = 0;
                for (let i = 0; i < limit; i += 1) {
                    if (budget.steps >= MAX_CANONICAL_STEPS) {
                        arrOut[i] = '[Truncated]';
                        filled = i + 1;
                        return (arrOut.length = filled, arrOut);
                    }
                    arrOut[i] = sortPlainValue(val[i], depth + 1, seen, budget);
                    filled = i + 1;
                }
                if (truncated) {
                    arrOut[filled] = '[Truncated]';
                    filled += 1;
                }
                arrOut.length = filled;
                return arrOut;
            }
            if (budget.steps >= MAX_CANONICAL_STEPS)
                return '[Truncated]';
            const out = Object.create(null);
            const record = val;
            const keys = Object.keys(record).sort();
            for (const k of keys) {
                if (budget.steps >= MAX_CANONICAL_STEPS)
                    break;
                const propVal = record[k];
                if (propVal === undefined || typeof propVal === 'function' || typeof propVal === 'symbol') {
                    continue;
                }
                out[k] = sortPlainValue(propVal, depth + 1, seen, budget);
            }
            return out;
        }
        finally {
            seen.delete(val);
        }
    }
    return String(val);
}
/**
 * Deterministic key-sorted JSON serialization suitable for cryptographic hashing.
 */
export function canonicalizeJson(value) {
    return JSON.stringify(sortPlainValue(value));
}
export function canonicalCavJson(val) {
    return canonicalizeJson(val);
}
export async function sha256HexAsync(input = '') {
    const bytes = TEXT_ENCODER.encode(String(input ?? ''));
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    const view = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < view.length; i += 1) {
        hex += view[i].toString(16).padStart(2, '0');
    }
    return hex;
}
/**
 * Runtime-agnostic CSPRNG hex token helper for non-deterministic identifiers.
 */
export function randomHexToken(byteLen = 5) {
    const rawLen = Number(byteLen);
    const len = Math.max(1, Math.min(64, Math.floor(Number.isFinite(rawLen) ? rawLen : 5)));
    const buf = new Uint8Array(len);
    globalThis.crypto.getRandomValues(buf);
    let hex = '';
    for (let i = 0; i < buf.length; i += 1) {
        hex += buf[i].toString(16).padStart(2, '0');
    }
    return hex;
}
function isPrivateIpv4Octets(a, b, c, d) {
    if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
        return true;
    }
    if (a === 0 || a === 10 || a === 127)
        return true;
    if (a === 100 && b >= 64 && b <= 127)
        return true;
    if (a === 169 && b === 254)
        return true;
    if (a === 172 && b >= 16 && b <= 31)
        return true;
    if (a === 192 && b === 168)
        return true;
    if (a === 198 && (b === 18 || b === 19))
        return true;
    if (a >= 224)
        return true; // Multicast (224/4), reserved (240/4), broadcast (255.255.255.255)
    return false;
}
function parseIpv6Hextets(raw) {
    let addr = raw;
    const lastColon = addr.lastIndexOf(':');
    if (lastColon >= 0 && addr.includes('.')) {
        const tail = addr.slice(lastColon + 1);
        const v4 = tail.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
        if (!v4)
            return null;
        const octets = [Number(v4[1]), Number(v4[2]), Number(v4[3]), Number(v4[4])];
        if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255))
            return null;
        const h1 = ((octets[0] << 8) | octets[1]).toString(16);
        const h2 = ((octets[2] << 8) | octets[3]).toString(16);
        addr = `${addr.slice(0, lastColon + 1)}${h1}:${h2}`;
    }
    const halves = addr.split('::');
    if (halves.length > 2)
        return null;
    const parseGroup = (part) => {
        if (!part)
            return [];
        const tokens = part.split(':');
        const out = [];
        for (const tok of tokens) {
            if (!/^[0-9a-f]{1,4}$/i.test(tok))
                return null;
            out.push(parseInt(tok, 16));
        }
        return out;
    };
    if (halves.length === 1) {
        const full = parseGroup(halves[0]);
        return full && full.length === 8 ? full : null;
    }
    const left = parseGroup(halves[0]);
    const right = parseGroup(halves[1]);
    if (!left || !right || left.length + right.length >= 8)
        return null;
    const zeros = new Array(8 - left.length - right.length).fill(0);
    return [...left, ...zeros, ...right];
}
/**
 * Shared SSRF guard checking whether a hostname or IP literal resolves to
 * localhost, internal DNS suffixes, private/CGNAT/link-local IPv4 ranges,
 * IPv6 ULA/link-local ranges, or IPv4-mapped/compatible IPv6 addresses
 * in both dotted-quad and hex-normalized forms.
 */
export function isPrivateOrLocalHostname(rawHost = '') {
    const unbracketed = String(rawHost || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
    if (!unbracketed || unbracketed.includes('%'))
        return true;
    const host = unbracketed.replace(/\.+$/, '');
    if (!host)
        return true;
    if (host === 'localhost' ||
        host === 'metadata.google.internal' ||
        host === '0.0.0.0' ||
        host === '::' ||
        host === '::1' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host.endsWith('.localhost')) {
        return true;
    }
    const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4Match) {
        return isPrivateIpv4Octets(Number(ipv4Match[1]), Number(ipv4Match[2]), Number(ipv4Match[3]), Number(ipv4Match[4]));
    }
    if (host.includes(':')) {
        const h = parseIpv6Hextets(host);
        if (!h)
            return true;
        const isAllZeroPrefix5 = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0;
        // Unspecified (::) or loopback (::1)
        if (isAllZeroPrefix5 && h[5] === 0 && h[6] === 0 && (h[7] === 0 || h[7] === 1)) {
            return true;
        }
        // IPv4-mapped (::ffff:0:0/96) or IPv4-compatible (::/96)
        if (isAllZeroPrefix5 && (h[5] === 0xffff || h[5] === 0)) {
            const a = (h[6] >>> 8) & 0xff;
            const b = h[6] & 0xff;
            const c = (h[7] >>> 8) & 0xff;
            const d = h[7] & 0xff;
            return isPrivateIpv4Octets(a, b, c, d);
        }
        // Unique local (fc00::/7)
        if ((h[0] & 0xfe00) === 0xfc00)
            return true;
        // Link-local (fe80::/10)
        if ((h[0] & 0xffc0) === 0xfe80)
            return true;
        // NAT64 well-known prefix (64:ff9b::/96)
        if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0)
            return true;
        // 6to4 (2002::/16)
        if (h[0] === 0x2002)
            return true;
        // Multicast (ff00::/8)
        if ((h[0] & 0xff00) === 0xff00)
            return true;
    }
    return false;
}
//# sourceMappingURL=primitives.js.map