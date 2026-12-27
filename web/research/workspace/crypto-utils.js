export function randomHex(byteLength) {
    if (!Number.isFinite(byteLength) || byteLength < 0) {
        throw new RangeError('byteLength must be a finite non-negative number.');
    }
    const bytes = new Uint8Array(Math.floor(byteLength));
    globalThis.crypto.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < bytes.length; i += 1) {
        out += bytes[i].toString(16).padStart(2, '0');
    }
    return out;
}
export function timingSafeEqualStrings(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string')
        return false;
    const maxLen = Math.max(a.length, b.length);
    let diff = a.length ^ b.length;
    for (let i = 0; i < maxLen; i += 1) {
        const ca = i < a.length ? a.charCodeAt(i) : 0;
        const cb = i < b.length ? b.charCodeAt(i) : 0;
        diff |= ca ^ cb;
    }
    return diff === 0;
}
//# sourceMappingURL=crypto-utils.js.map