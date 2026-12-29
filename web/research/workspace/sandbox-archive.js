/**
 * Pure POSIX ustar tar packer/unpacker with strict tar-slip, symlink, and zip-bomb guards.
 * Zero Node-only dependencies: shared by Express (`server-sandbox.mjs`) and Cloudflare Worker
 * (`workers/worker-workspace/worker.mjs`) for binary-safe workspace snapshots.
 */
export const MAX_TAR_ARCHIVE_FILES = 2000;
export const MAX_TAR_SINGLE_FILE_BYTES = 16 * 1024 * 1024;
export const MAX_TAR_TOTAL_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;
export const MAX_TAR_COMPRESSED_BYTES = 32 * 1024 * 1024;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: false });
const fatalUtf8Decoder = new TextDecoder('utf-8', { fatal: true });
function utf8ByteLength(str) {
    let bytes = 0;
    for (let i = 0; i < str.length; i += 1) {
        const code = str.charCodeAt(i);
        if (code < 0x80) {
            bytes += 1;
        }
        else if (code < 0x800) {
            bytes += 2;
        }
        else if (code >= 0xd800 && code <= 0xdbff) {
            if (i + 1 < str.length) {
                const next = str.charCodeAt(i + 1);
                if (next >= 0xdc00 && next <= 0xdfff) {
                    bytes += 4;
                    i += 1;
                    continue;
                }
            }
            bytes += 3;
        }
        else {
            bytes += 3;
        }
    }
    return bytes;
}
export function normalizeArchiveEntryPath(rawPath = '') {
    const raw = String(rawPath ?? '').replace(/\\/g, '/').trim();
    if (!raw || utf8ByteLength(raw) > 240 || /[\x00-\x1f\x7f]/.test(raw))
        return '';
    if (raw.startsWith('/') || /^[a-zA-Z]:/.test(raw))
        return '';
    const cleaned = raw.replace(/^\.\//, '').replace(/\/+$/, '');
    if (!cleaned)
        return '';
    const parts = cleaned.split('/').filter(Boolean);
    if (!parts.length)
        return '';
    for (const part of parts) {
        if (part === '.' || part === '..' || part.startsWith('.'))
            return '';
        if (utf8ByteLength(part) > 100)
            return '';
    }
    const joined = parts.join('/');
    const idx = joined.lastIndexOf('/');
    if (utf8ByteLength(joined) > 100) {
        if (idx <= 0)
            return '';
        const prefix = joined.slice(0, idx);
        const name = joined.slice(idx + 1);
        if (utf8ByteLength(prefix) > 155 || utf8ByteLength(name) > 100)
            return '';
    }
    return joined;
}
function writeOctalField(buf, offset, length, value) {
    const num = Math.max(0, Math.floor(Number(value) || 0));
    const oct = num.toString(8).padStart(length - 1, '0').slice(-(length - 1));
    for (let i = 0; i < oct.length; i++) {
        buf[offset + i] = oct.charCodeAt(i);
    }
    buf[offset + length - 1] = 0;
}
function writeAsciiField(buf, offset, length, str) {
    const bytes = textEncoder.encode(String(str || ''));
    const n = Math.min(bytes.length, length);
    buf.set(bytes.subarray(0, n), offset);
}
function splitTarPath(relPath) {
    const pathBytes = textEncoder.encode(relPath);
    if (pathBytes.length <= 100) {
        return { name: relPath, prefix: '' };
    }
    const idx = relPath.lastIndexOf('/');
    if (idx > 0) {
        const prefix = relPath.slice(0, idx);
        const name = relPath.slice(idx + 1);
        if (textEncoder.encode(prefix).length <= 155 && textEncoder.encode(name).length <= 100) {
            return { name, prefix };
        }
    }
    throw new Error(`Archive path too long for ustar header: ${relPath}`);
}
export function buildUstarTar(entries = [], { maxFiles = MAX_TAR_ARCHIVE_FILES, maxSingleFileBytes = MAX_TAR_SINGLE_FILE_BYTES, maxTotalBytes = MAX_TAR_TOTAL_UNCOMPRESSED_BYTES, onSkip, } = {}) {
    const safeMaxFiles = Number.isFinite(Number(maxFiles)) ? Math.max(0, Math.floor(Number(maxFiles))) : 0;
    const safeMaxSingle = Number.isFinite(Number(maxSingleFileBytes)) && Number(maxSingleFileBytes) > 0
        ? Math.floor(Number(maxSingleFileBytes))
        : MAX_TAR_SINGLE_FILE_BYTES;
    const safeMaxTotal = Number.isFinite(Number(maxTotalBytes)) && Number(maxTotalBytes) >= 0
        ? Math.floor(Number(maxTotalBytes))
        : MAX_TAR_TOTAL_UNCOMPRESSED_BYTES;
    const deduped = new Map();
    let totalBytes = 0;
    for (const entry of Array.isArray(entries) ? entries : []) {
        const rawPath = String(entry?.path || '');
        const relPath = normalizeArchiveEntryPath(rawPath);
        if (!relPath) {
            onSkip?.({ path: rawPath, reason: 'invalid_path' });
            continue;
        }
        const isUpdate = deduped.has(relPath);
        if (!isUpdate && deduped.size >= safeMaxFiles) {
            onSkip?.({ path: relPath, reason: 'max_files' });
            break;
        }
        let bytes;
        if (entry?.data instanceof Uint8Array) {
            bytes = entry.data;
        }
        else if (typeof entry?.data === 'string') {
            bytes = textEncoder.encode(entry.data);
        }
        else {
            onSkip?.({ path: relPath, reason: 'invalid_data' });
            continue;
        }
        if (bytes.byteLength > safeMaxSingle) {
            onSkip?.({ path: relPath, reason: 'max_single_file_bytes' });
            continue;
        }
        const prevBytes = isUpdate ? deduped.get(relPath).bytes.byteLength : 0;
        const nextTotal = totalBytes - prevBytes + bytes.byteLength;
        if (nextTotal > safeMaxTotal) {
            onSkip?.({ path: relPath, reason: 'max_total_bytes' });
            break;
        }
        totalBytes = nextTotal;
        const rawMtime = entry?.mtimeMs;
        const parsedMtime = rawMtime === undefined || rawMtime === null ? NaN : Number(rawMtime);
        const ms = Number.isFinite(parsedMtime) && parsedMtime >= 0 ? parsedMtime : Date.now();
        const rawMode = entry?.mode;
        const parsedMode = rawMode === undefined || rawMode === null || rawMode === '' || typeof rawMode === 'boolean'
            ? NaN
            : Number(rawMode);
        deduped.set(relPath, {
            relPath,
            bytes,
            mode: Number.isFinite(parsedMode) ? (parsedMode & 0o777) : 0o644,
            mtimeSec: Math.floor(ms / 1000),
        });
    }
    const list = Array.from(deduped.values()).sort((a, b) => a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0);
    // Pre-compute exact output byte length and write directly into one Uint8Array (SBX-A-01).
    const splitList = list.map(item => ({ item, parts: splitTarPath(item.relPath) }));
    let outputLen = 1024;
    for (const { item } of splitList) {
        const padded = item.bytes.byteLength > 0 ? Math.ceil(item.bytes.byteLength / 512) * 512 : 0;
        outputLen += 512 + padded;
    }
    const out = new Uint8Array(outputLen);
    let pos = 0;
    for (const { item, parts } of splitList) {
        const header = out.subarray(pos, pos + 512);
        writeAsciiField(header, 0, 100, parts.name);
        writeOctalField(header, 100, 8, item.mode);
        writeOctalField(header, 108, 8, 10001);
        writeOctalField(header, 116, 8, 10001);
        writeOctalField(header, 124, 12, item.bytes.byteLength);
        writeOctalField(header, 136, 12, item.mtimeSec);
        for (let i = 148; i < 156; i++)
            header[i] = 0x20;
        header[156] = 0x30;
        writeAsciiField(header, 257, 6, 'ustar\0');
        writeAsciiField(header, 263, 2, '00');
        writeAsciiField(header, 265, 32, 'sandbox');
        writeAsciiField(header, 297, 32, 'sandbox');
        if (parts.prefix)
            writeAsciiField(header, 345, 155, parts.prefix);
        let csum = 0;
        for (let i = 0; i < 512; i++)
            csum += header[i];
        const csumOct = csum.toString(8).padStart(6, '0');
        for (let i = 0; i < 6; i++)
            header[148 + i] = csumOct.charCodeAt(i);
        header[154] = 0;
        header[155] = 0x20;
        pos += 512;
        if (item.bytes.byteLength > 0) {
            out.set(item.bytes, pos);
            const rem = item.bytes.byteLength % 512;
            pos += item.bytes.byteLength + (rem !== 0 ? 512 - rem : 0);
        }
    }
    return out;
}
function readAsciiField(buf, offset, length) {
    let end = offset;
    const max = offset + length;
    while (end < max && buf[end] !== 0)
        end++;
    return textDecoder.decode(buf.subarray(offset, end)).trim();
}
function readOctalField(buf, offset, length) {
    const raw = readAsciiField(buf, offset, length).replace(/\0/g, '').trim();
    if (!raw)
        return 0;
    if (!/^[0-7]+$/.test(raw))
        return NaN;
    const parsed = parseInt(raw, 8);
    return Number.isFinite(parsed) ? parsed : NaN;
}
function isZeroBlock(buf, offset) {
    for (let i = 0; i < 512; i++) {
        if (buf[offset + i] !== 0)
            return false;
    }
    return true;
}
export function parseUstarTar(tarBytes, { maxFiles = MAX_TAR_ARCHIVE_FILES, maxSingleFileBytes = MAX_TAR_SINGLE_FILE_BYTES, maxTotalBytes = MAX_TAR_TOTAL_UNCOMPRESSED_BYTES, zeroCopy = false, } = {}) {
    const buf = tarBytes instanceof Uint8Array ? tarBytes : (tarBytes ? new Uint8Array(tarBytes) : new Uint8Array(0));
    if (buf.byteLength % 512 !== 0) {
        throw new Error('Invalid tar archive alignment.');
    }
    const entries = [];
    const seenPaths = new Set();
    const maxDirectoryEntries = Math.max(64, maxFiles * 2 + 64);
    let dirCount = 0;
    let totalBytes = 0;
    let offset = 0;
    let consecutiveZeroBlocks = 0;
    while (offset + 512 <= buf.byteLength) {
        if (isZeroBlock(buf, offset)) {
            consecutiveZeroBlocks += 1;
            offset += 512;
            if (consecutiveZeroBlocks >= 2)
                break;
            continue;
        }
        consecutiveZeroBlocks = 0;
        const header = buf.subarray(offset, offset + 512);
        const storedCsum = readOctalField(header, 148, 8);
        if (!Number.isFinite(storedCsum)) {
            throw new Error('Corrupt tar header checksum.');
        }
        let calcCsum = 0;
        for (let i = 0; i < 512; i++) {
            calcCsum += i >= 148 && i < 156 ? 0x20 : header[i];
        }
        if (calcCsum !== storedCsum) {
            throw new Error('Tar header checksum verification failed.');
        }
        const typeCode = header[156];
        const typeChar = typeCode === 0 ? '0' : String.fromCharCode(typeCode);
        const name = readAsciiField(header, 0, 100);
        const prefix = readAsciiField(header, 345, 155);
        const rawPath = prefix ? `${prefix}/${name}` : name;
        const size = readOctalField(header, 124, 12);
        const mode = readOctalField(header, 100, 8);
        const mtimeSec = readOctalField(header, 136, 12);
        if (!Number.isFinite(size) || size < 0 || size > maxSingleFileBytes) {
            throw new Error(`Tar entry size out of bounds (${size}).`);
        }
        offset += 512;
        const paddedSize = Math.ceil(size / 512) * 512;
        if (offset + paddedSize > buf.byteLength) {
            throw new Error('Truncated tar entry payload.');
        }
        if (typeChar === '2' || typeChar === '1' || typeChar === '3' || typeChar === '4' || typeChar === '6') {
            throw new Error(`Unsafe tar entry type "${typeChar}" rejected (${rawPath}).`);
        }
        if (typeChar === '0') {
            if (entries.length >= maxFiles) {
                throw new Error(`Archive exceeds maximum file count (${maxFiles}).`);
            }
            const relPath = normalizeArchiveEntryPath(rawPath);
            if (!relPath) {
                throw new Error(`Unsafe tar entry path rejected: "${rawPath}"`);
            }
            if (seenPaths.has(relPath)) {
                throw new Error(`Duplicate tar entry path rejected: "${relPath}"`);
            }
            seenPaths.add(relPath);
            totalBytes += size;
            if (totalBytes > maxTotalBytes) {
                throw new Error(`Archive exceeds maximum uncompressed size (${maxTotalBytes} bytes).`);
            }
            const data = zeroCopy ? buf.subarray(offset, offset + size) : buf.slice(offset, offset + size);
            entries.push({
                path: relPath,
                data,
                bytes: size,
                mode: Number.isFinite(mode) ? (mode & 0o777) : 0o644,
                mtimeMs: Number.isFinite(mtimeSec) && mtimeSec > 0 ? mtimeSec * 1000 : Date.now(),
            });
        }
        else if (typeChar === '5') {
            const dirRelPath = normalizeArchiveEntryPath(rawPath);
            if (!dirRelPath) {
                throw new Error(`Unsafe tar directory path rejected: "${rawPath}"`);
            }
            dirCount += 1;
            if (dirCount > maxDirectoryEntries) {
                throw new Error(`Archive exceeds maximum directory count (${maxDirectoryEntries}).`);
            }
        }
        else {
            throw new Error(`Unsupported tar entry type "${typeChar}" rejected.`);
        }
        offset += paddedSize;
    }
    return entries;
}
export function isLikelyUtf8TextBytes(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : (bytes ? new Uint8Array(bytes) : new Uint8Array(0));
    const checkLen = Math.min(u8.byteLength, 65536);
    for (let i = 0; i < checkLen; i++) {
        if (u8[i] === 0)
            return false;
    }
    try {
        const CHUNK = 65536;
        if (u8.byteLength <= CHUNK) {
            fatalUtf8Decoder.decode(u8);
            return true;
        }
        let pos = 0;
        while (pos < u8.byteLength) {
            const end = Math.min(u8.byteLength, pos + CHUNK);
            fatalUtf8Decoder.decode(u8.subarray(pos, end), { stream: end < u8.byteLength });
            pos = end;
        }
        return true;
    }
    catch {
        return false;
    }
}
//# sourceMappingURL=sandbox-archive.js.map