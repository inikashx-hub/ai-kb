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

export interface TarInputEntry {
  path: string;
  data: Uint8Array | string;
  mode?: number;
  mtimeMs?: number;
}

export interface ParsedTarEntry {
  path: string;
  data: Uint8Array;
  bytes: number;
  mode: number;
  mtimeMs: number;
}

export interface TarLimits {
  maxFiles?: number;
  maxSingleFileBytes?: number;
  maxTotalBytes?: number;
}

export function normalizeArchiveEntryPath(rawPath = ''): string {
  const raw = String(rawPath ?? '').replace(/\\/g, '/').trim();
  if (!raw || raw.length > 240 || /[\x00-\x1f\x7f]/.test(raw)) return '';
  if (raw.startsWith('/')) return '';
  const cleaned = raw.replace(/^\.\//, '').replace(/\/+$/, '');
  if (!cleaned) return '';
  const parts = cleaned.split('/').filter(Boolean);
  if (!parts.length) return '';
  for (const part of parts) {
    if (part === '.' || part === '..' || part.startsWith('.')) return '';
    if (part.length > 100) return '';
  }
  return parts.join('/');
}

function writeOctalField(buf: Uint8Array, offset: number, length: number, value: number): void {
  const num = Math.max(0, Math.floor(Number(value) || 0));
  const oct = num.toString(8).padStart(length - 1, '0').slice(-(length - 1));
  for (let i = 0; i < oct.length; i++) {
    buf[offset + i] = oct.charCodeAt(i);
  }
  buf[offset + length - 1] = 0;
}

function writeAsciiField(buf: Uint8Array, offset: number, length: number, str: string): void {
  const bytes = textEncoder.encode(String(str || ''));
  const n = Math.min(bytes.length, length);
  buf.set(bytes.subarray(0, n), offset);
}

function splitTarPath(relPath: string): { name: string; prefix: string } {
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

export function buildUstarTar(
  entries: TarInputEntry[] = [],
  {
    maxFiles = MAX_TAR_ARCHIVE_FILES,
    maxSingleFileBytes = MAX_TAR_SINGLE_FILE_BYTES,
    maxTotalBytes = MAX_TAR_TOTAL_UNCOMPRESSED_BYTES,
  }: TarLimits = {}
): Uint8Array {
  const deduped = new Map<string, { relPath: string; bytes: Uint8Array; mode: number; mtimeSec: number }>();
  let totalBytes = 0;

  for (const entry of Array.isArray(entries) ? entries : []) {
    const relPath = normalizeArchiveEntryPath(entry?.path || '');
    if (!relPath) continue;
    const isUpdate = deduped.has(relPath);
    if (!isUpdate && deduped.size >= maxFiles) break;

    let bytes: Uint8Array;
    if (entry?.data instanceof Uint8Array) {
      bytes = entry.data;
    } else if (typeof entry?.data === 'string') {
      bytes = textEncoder.encode(entry.data);
    } else {
      continue;
    }

    if (bytes.byteLength > maxSingleFileBytes) continue;
    const prevBytes = isUpdate ? deduped.get(relPath)!.bytes.byteLength : 0;
    const nextTotal = totalBytes - prevBytes + bytes.byteLength;
    if (nextTotal > maxTotalBytes) break;

    totalBytes = nextTotal;
    const rawMtime = entry?.mtimeMs;
    const parsedMtime = rawMtime === undefined || rawMtime === null ? NaN : Number(rawMtime);
    const ms = Number.isFinite(parsedMtime) && parsedMtime >= 0 ? parsedMtime : Date.now();
    deduped.set(relPath, {
      relPath,
      bytes,
      mode: Number.isFinite(Number(entry?.mode)) ? (Number(entry.mode) & 0o777) : 0o644,
      mtimeSec: Math.floor(ms / 1000),
    });
  }

  const list = Array.from(deduped.values()).sort((a, b) =>
    a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0
  );

  const chunks: Uint8Array[] = [];
  let outputLen = 0;

  for (const item of list) {
    const { name, prefix } = splitTarPath(item.relPath);
    const header = new Uint8Array(512);
    writeAsciiField(header, 0, 100, name);
    writeOctalField(header, 100, 8, item.mode);
    writeOctalField(header, 108, 8, 10001);
    writeOctalField(header, 116, 8, 10001);
    writeOctalField(header, 124, 12, item.bytes.byteLength);
    writeOctalField(header, 136, 12, item.mtimeSec);
    for (let i = 148; i < 156; i++) header[i] = 0x20;
    header[156] = 0x30;
    writeAsciiField(header, 257, 6, 'ustar\0');
    writeAsciiField(header, 263, 2, '00');
    writeAsciiField(header, 265, 32, 'sandbox');
    writeAsciiField(header, 297, 32, 'sandbox');
    if (prefix) writeAsciiField(header, 345, 155, prefix);

    let csum = 0;
    for (let i = 0; i < 512; i++) csum += header[i];
    const csumOct = csum.toString(8).padStart(6, '0');
    for (let i = 0; i < 6; i++) header[148 + i] = csumOct.charCodeAt(i);
    header[154] = 0;
    header[155] = 0x20;

    chunks.push(header);
    outputLen += 512;

    if (item.bytes.byteLength > 0) {
      chunks.push(item.bytes);
      outputLen += item.bytes.byteLength;
      const rem = item.bytes.byteLength % 512;
      if (rem !== 0) {
        const pad = new Uint8Array(512 - rem);
        chunks.push(pad);
        outputLen += pad.byteLength;
      }
    }
  }

  const trailer = new Uint8Array(1024);
  chunks.push(trailer);
  outputLen += 1024;

  const out = new Uint8Array(outputLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

function readAsciiField(buf: Uint8Array, offset: number, length: number): string {
  let end = offset;
  const max = offset + length;
  while (end < max && buf[end] !== 0) end++;
  return textDecoder.decode(buf.subarray(offset, end)).trim();
}

function readOctalField(buf: Uint8Array, offset: number, length: number): number {
  const raw = readAsciiField(buf, offset, length).replace(/\0/g, '').trim();
  if (!raw) return 0;
  if (!/^[0-7]+$/.test(raw)) return NaN;
  const parsed = parseInt(raw, 8);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function isZeroBlock(buf: Uint8Array, offset: number): boolean {
  for (let i = 0; i < 512; i++) {
    if (buf[offset + i] !== 0) return false;
  }
  return true;
}

export function parseUstarTar(
  tarBytes: Uint8Array | ArrayBuffer,
  {
    maxFiles = MAX_TAR_ARCHIVE_FILES,
    maxSingleFileBytes = MAX_TAR_SINGLE_FILE_BYTES,
    maxTotalBytes = MAX_TAR_TOTAL_UNCOMPRESSED_BYTES,
  }: TarLimits = {}
): ParsedTarEntry[] {
  const buf = tarBytes instanceof Uint8Array ? tarBytes : (tarBytes ? new Uint8Array(tarBytes) : new Uint8Array(0));
  if (buf.byteLength % 512 !== 0) {
    throw new Error('Invalid tar archive alignment.');
  }

  const entries: ParsedTarEntry[] = [];
  let totalBytes = 0;
  let offset = 0;

  while (offset + 512 <= buf.byteLength) {
    if (isZeroBlock(buf, offset)) {
      offset += 512;
      continue;
    }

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
      totalBytes += size;
      if (totalBytes > maxTotalBytes) {
        throw new Error(`Archive exceeds maximum uncompressed size (${maxTotalBytes} bytes).`);
      }
      const data = buf.slice(offset, offset + size);
      entries.push({
        path: relPath,
        data,
        bytes: size,
        mode: Number.isFinite(mode) ? (mode & 0o777) : 0o644,
        mtimeMs: Number.isFinite(mtimeSec) && mtimeSec > 0 ? mtimeSec * 1000 : Date.now(),
      });
    } else if (typeChar !== '5') {
      throw new Error(`Unsupported tar entry type "${typeChar}" rejected.`);
    }

    offset += paddedSize;
  }

  return entries;
}

export function isLikelyUtf8TextBytes(bytes: Uint8Array | ArrayBuffer): boolean {
  const u8 = bytes instanceof Uint8Array ? bytes : (bytes ? new Uint8Array(bytes) : new Uint8Array(0));
  const sampleLen = Math.min(u8.byteLength, 8192);
  for (let i = 0; i < sampleLen; i++) {
    if (u8[i] === 0) return false;
  }
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(u8);
    return true;
  } catch {
    return false;
  }
}
