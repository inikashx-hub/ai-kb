import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  MAX_TAR_ARCHIVE_FILES,
  MAX_TAR_SINGLE_FILE_BYTES,
  buildUstarTar,
  parseUstarTar,
  normalizeArchiveEntryPath,
  isLikelyUtf8TextBytes,
} from '../web/lib/sandbox-archive-core.mjs';

function makeFakeTarHeader(name, size, typeflag = '0') {
  const blk = new Uint8Array(512);
  const enc = new TextEncoder();
  const putStr = (off, len, val) => {
    const b = enc.encode(val);
    blk.set(b.subarray(0, len), off);
  };
  const putOct = (off, len, num) => {
    const oct = Math.max(0, Math.trunc(num)).toString(8).padStart(len - 1, '0') + '\0';
    putStr(off, len, oct);
  };
  putStr(0, 100, name);
  putOct(100, 8, typeflag === '5' ? 0o755 : 0o644);
  putOct(108, 8, 1000);
  putOct(116, 8, 1000);
  putOct(124, 12, size);
  putOct(136, 12, 1700000000);
  blk.fill(0x20, 148, 156);
  blk[156] = typeflag.charCodeAt(0);
  putStr(257, 6, 'ustar\0');
  putStr(263, 2, '00');
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += blk[i];
  const chk = sum.toString(8).padStart(6, '0') + '\0 ';
  putStr(148, 8, chk);
  return blk;
}

test('sandbox-archive-core: binary ustar roundtrip preserves arbitrary binary payloads bit-for-bit', () => {
  const pngLike = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  ]);
  const bigBin = crypto.randomBytes(310 * 1024); // > legacy 250KB UTF-8 limit
  const textBytes = new TextEncoder().encode('# Report\nAccuracy: 94%\n');

  assert.equal(isLikelyUtf8TextBytes(textBytes), true);
  assert.equal(isLikelyUtf8TextBytes(pngLike), false);
  assert.equal(isLikelyUtf8TextBytes(bigBin), false);

  const tar = buildUstarTar([
    { path: 'artifacts/chart.png', data: pngLike },
    { path: 'artifacts/model.bin', data: bigBin },
    { path: 'reports/summary.md', data: textBytes },
  ]);

  const parsed = parseUstarTar(tar);
  assert.equal(parsed.length, 3);

  const byPath = new Map(parsed.map(e => [e.path, e.data]));
  assert.deepEqual(Buffer.from(byPath.get('artifacts/chart.png')), Buffer.from(pngLike));
  assert.deepEqual(Buffer.from(byPath.get('artifacts/model.bin')), Buffer.from(bigBin));
  assert.deepEqual(Buffer.from(byPath.get('reports/summary.md')), Buffer.from(textBytes));
});

test('sandbox-archive-core: rejects tar-slip traversal, symlinks, hardlinks, and zip-bomb caps', () => {
  assert.equal(normalizeArchiveEntryPath('../../etc/passwd'), '');
  assert.equal(normalizeArchiveEntryPath('/etc/passwd'), '');
  assert.equal(normalizeArchiveEntryPath('./notes/../safe.txt'), '');
  assert.equal(normalizeArchiveEntryPath('./notes/safe.txt'), 'notes/safe.txt');

  // Tar-slip entry inside raw tar bytes
  const slipHeader = makeFakeTarHeader('../../etc/shadow', 0, '0');
  const slipTar = new Uint8Array(slipHeader.length + 1024);
  slipTar.set(slipHeader, 0);
  assert.throws(() => parseUstarTar(slipTar), /Unsafe tar entry path/i);

  // Symlink typeflag '2' rejected
  const symHeader = makeFakeTarHeader('escape-link', 0, '2');
  const symTar = new Uint8Array(symHeader.length + 1024);
  symTar.set(symHeader, 0);
  assert.throws(() => parseUstarTar(symTar), /Unsafe tar entry type/i);

  // Hardlink typeflag '1' rejected
  const hardHeader = makeFakeTarHeader('hard-link', 0, '1');
  const hardTar = new Uint8Array(hardHeader.length + 1024);
  hardTar.set(hardHeader, 0);
  assert.throws(() => parseUstarTar(hardTar), /Unsafe tar entry type/i);

  // Max file count cap enforced on pack and unpack
  const entries10 = Array.from({ length: 10 }, (_, i) => ({
    path: `f/${i}.txt`,
    data: new Uint8Array([65]),
  }));
  const packed5 = buildUstarTar(entries10, { maxFiles: 5 });
  assert.equal(parseUstarTar(packed5).length, 5);
  assert.throws(() => parseUstarTar(packed5, { maxFiles: 3 }), /maximum file count/i);

  // Max single file size cap enforced
  const oversizedHeader = makeFakeTarHeader('huge.bin', MAX_TAR_SINGLE_FILE_BYTES + 1, '0');
  const oversizedTar = new Uint8Array(oversizedHeader.length + 1024);
  oversizedTar.set(oversizedHeader, 0);
  assert.throws(() => parseUstarTar(oversizedTar), /size out of bounds/i);
});
