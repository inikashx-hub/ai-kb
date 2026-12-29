/**
 * Minimal zero-dependency CBOR decoder + WebAuthn Passkey registration and assertion verifier.
 */

import {
  base64ToBytes,
  base64UrlToBytes,
  bytesToBase64,
  bytesToBase64Url,
  bytesToUtf8,
  concatBytes,
  constantTimeEqual,
  createBoundedLruCache,
  sha256Bytes,
} from './duet-crypto.js';

const MAX_CBOR_DEPTH = 32;
const MAX_CBOR_ITEMS = 10_000;

export function decodeCbor(bytes: Uint8Array | ArrayLike<number> | ArrayBuffer): any {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes as ArrayBuffer);
  let pos = 0;
  let totalItems = 0;

  function requireBytes(count: number): void {
    if (!Number.isSafeInteger(count) || count < 0 || pos + count > u8.length) {
      throw new Error('Unexpected end of CBOR input.');
    }
  }

  function readUint(additional: number): number {
    if (additional < 24) return additional;
    if (additional === 24) {
      requireBytes(1);
      return u8[pos++];
    }
    if (additional === 25) {
      requireBytes(2);
      const val = (u8[pos] << 8) | u8[pos + 1];
      pos += 2;
      return val;
    }
    if (additional === 26) {
      requireBytes(4);
      const val =
        ((u8[pos] << 24) >>> 0) + (u8[pos + 1] << 16) + (u8[pos + 2] << 8) + u8[pos + 3];
      pos += 4;
      return val;
    }
    if (additional === 27) {
      requireBytes(8);
      let val = 0n;
      for (let i = 0; i < 8; i++) {
        val = (val << 8n) | BigInt(u8[pos + i]);
      }
      if (val > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error('CBOR integer exceeds MAX_SAFE_INTEGER.');
      }
      pos += 8;
      return Number(val);
    }
    throw new Error(`Unsupported CBOR length info: ${additional}`);
  }

  function readItem(depth: number): any {
    if (depth > MAX_CBOR_DEPTH) {
      throw new Error('CBOR nesting depth limit exceeded.');
    }
    if (++totalItems > MAX_CBOR_ITEMS) {
      throw new Error('CBOR item count limit exceeded.');
    }
    requireBytes(1);
    const initial = u8[pos++];
    const major = initial >> 5;
    const additional = initial & 0x1f;

    if (major === 0) return readUint(additional);
    if (major === 1) return -1 - readUint(additional);
    if (major === 2) {
      const len = readUint(additional);
      requireBytes(len);
      const slice = u8.slice(pos, pos + len);
      pos += len;
      return slice;
    }
    if (major === 3) {
      const len = readUint(additional);
      requireBytes(len);
      const slice = u8.slice(pos, pos + len);
      pos += len;
      return bytesToUtf8(slice);
    }
    if (major === 4) {
      const len = readUint(additional);
      if (len > MAX_CBOR_ITEMS) {
        throw new Error('CBOR array length exceeds limit.');
      }
      const arr: any[] = [];
      for (let i = 0; i < len; i++) arr.push(readItem(depth + 1));
      return arr;
    }
    if (major === 5) {
      const len = readUint(additional);
      if (len > MAX_CBOR_ITEMS) {
        throw new Error('CBOR map length exceeds limit.');
      }
      const obj: Record<string, any> = {};
      for (let i = 0; i < len; i++) {
        const key = String(readItem(depth + 1));
        const val = readItem(depth + 1);
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
        obj[key] = val;
      }
      return obj;
    }
    if (major === 6) {
      readUint(additional);
      return readItem(depth + 1);
    }
    if (major === 7) {
      if (additional === 20) return false;
      if (additional === 21) return true;
      if (additional === 22) return null;
      if (additional === 23) return undefined;
    }
    throw new Error(`Unsupported CBOR major type ${major}/${additional}`);
  }

  return readItem(0);
}

export interface ParsedAuthenticatorData {
  rpIdHash: Uint8Array;
  flags: number;
  userPresent: boolean;
  userVerified: boolean;
  hasAttestedCredentialData: boolean;
  signCount: number;
  credentialId: Uint8Array | null;
  cosePublicKey: any;
}

export function parseAuthenticatorData(authDataInput: Uint8Array | string): ParsedAuthenticatorData {
  const bytes =
    authDataInput instanceof Uint8Array
      ? authDataInput
      : base64UrlToBytes(String(authDataInput || ''));
  if (bytes.length < 37) {
    throw new Error('Authenticator data is too short.');
  }
  const rpIdHash = bytes.slice(0, 32);
  const flags = bytes[32];
  const signCount =
    ((bytes[33] << 24) >>> 0) + (bytes[34] << 16) + (bytes[35] << 8) + bytes[36];
  const userPresent = Boolean(flags & 0x01);
  const userVerified = Boolean(flags & 0x04);
  const hasAttestedCredentialData = Boolean(flags & 0x40);

  let credentialId: Uint8Array | null = null;
  let cosePublicKey: any = null;
  if (hasAttestedCredentialData) {
    if (bytes.length < 55) throw new Error('Missing attested credential data.');
    const credIdLen = (bytes[53] << 8) | bytes[54];
    const credStart = 55;
    const credEnd = credStart + credIdLen;
    if (bytes.length < credEnd) throw new Error('Truncated credentialId.');
    credentialId = bytes.slice(credStart, credEnd);
    cosePublicKey = decodeCbor(bytes.slice(credEnd));
  }

  return {
    rpIdHash,
    flags,
    userPresent,
    userVerified,
    hasAttestedCredentialData,
    signCount,
    credentialId,
    cosePublicKey,
  };
}

const P256_SPKI_PREFIX = new Uint8Array([
  0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01,
  0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
  0x04,
]);

function encodeDerLength(len: number): Uint8Array {
  if (len < 128) return new Uint8Array([len]);
  if (len < 256) return new Uint8Array([0x81, len]);
  return new Uint8Array([0x82, (len >> 8) & 0xff, len & 0xff]);
}

function wrapDerTag(tag: number, content: Uint8Array): Uint8Array {
  return concatBytes(new Uint8Array([tag]), encodeDerLength(content.length), content);
}

function encodeDerUnsignedInteger(bytes: Uint8Array | ArrayLike<number>): Uint8Array {
  const raw = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  let i = 0;
  while (i < raw.length - 1 && raw[i] === 0) i++;
  const trimmed = raw.slice(i);
  const body = trimmed[0] >= 0x80 ? concatBytes(new Uint8Array([0]), trimmed) : trimmed;
  return wrapDerTag(0x02, body);
}

export function coseKeyToSpkiBase64(coseKey: Record<string, any>): {
  spkiBase64: string;
  algorithm: number;
  kty: number;
} {
  if (!coseKey || typeof coseKey !== 'object') {
    throw new Error('Missing COSE public key.');
  }
  const kty = Number(coseKey['1']);
  const alg = Number(coseKey['3']);
  if (kty === 2) {
    if (alg !== -7) {
      throw new Error(`Unsupported EC2 COSE algorithm: ${coseKey['3']}`);
    }
    const crv = Number(coseKey['-1']);
    const x = coseKey['-2'];
    const y = coseKey['-3'];
    if (crv !== 1 || !(x instanceof Uint8Array) || !(y instanceof Uint8Array) || x.length !== 32 || y.length !== 32) {
      throw new Error('Only P-256 EC2 passkeys are supported.');
    }
    const spki = concatBytes(P256_SPKI_PREFIX, x, y);
    return { spkiBase64: bytesToBase64(spki), algorithm: -7, kty: 2 };
  }
  if (kty === 3) {
    if (alg !== -257) {
      throw new Error(`Unsupported RSA COSE algorithm: ${coseKey['3']}`);
    }
    const n = coseKey['-1'];
    const e = coseKey['-2'];
    if (!(n instanceof Uint8Array) || !(e instanceof Uint8Array)) {
      throw new Error('Invalid RSA COSE key.');
    }
    let nStart = 0;
    while (nStart < n.length && n[nStart] === 0) nStart++;
    if (n.length - nStart < 256) {
      throw new Error('RSA passkey modulus must be at least 2048 bits.');
    }
    const rsaSeq = wrapDerTag(0x30, concatBytes(encodeDerUnsignedInteger(n), encodeDerUnsignedInteger(e)));
    const rsaOid = new Uint8Array([
      0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01,
      0x05, 0x00,
    ]);
    const bitString = wrapDerTag(0x03, concatBytes(new Uint8Array([0x00]), rsaSeq));
    const spki = wrapDerTag(0x30, concatBytes(rsaOid, bitString));
    return { spkiBase64: bytesToBase64(spki), algorithm: -257, kty: 3 };
  }
  throw new Error(`Unsupported COSE key type: ${kty}`);
}

export function derEcdsaToP1363(derSig: Uint8Array | ArrayLike<number>, coordinateLength = 32): Uint8Array {
  const u8 = derSig instanceof Uint8Array ? derSig : Uint8Array.from(derSig);
  if (u8.length === coordinateLength * 2 && u8[0] !== 0x30) return u8;
  if (u8.length < 6) throw new Error('DER ECDSA signature is too short.');
  let pos = 0;
  if (u8[pos++] !== 0x30) throw new Error('Invalid DER ECDSA sequence.');
  let seqLen = u8[pos++];
  if (seqLen & 0x80) {
    const lenBytes = seqLen & 0x7f;
    if (lenBytes === 0 || lenBytes > 4 || pos + lenBytes > u8.length) {
      throw new Error('Invalid DER ECDSA sequence length.');
    }
    seqLen = 0;
    for (let i = 0; i < lenBytes; i++) seqLen = (seqLen << 8) | u8[pos++];
  }
  const seqEnd = pos + seqLen;
  if (seqEnd > u8.length || seqEnd !== u8.length) {
    throw new Error('Truncated or trailing bytes in DER ECDSA signature.');
  }
  function readIntFixed(): Uint8Array {
    if (pos + 2 > seqEnd) throw new Error('Truncated DER ECDSA integer header.');
    if (u8[pos++] !== 0x02) throw new Error('Invalid DER ECDSA integer.');
    const len = u8[pos++];
    if (len === 0 || pos + len > seqEnd) throw new Error('Truncated DER ECDSA integer body.');
    const slice = u8.slice(pos, pos + len);
    pos += len;
    const out = new Uint8Array(coordinateLength);
    let srcStart = 0;
    while (srcStart < slice.length && slice[srcStart] === 0 && slice.length - srcStart > coordinateLength) {
      srcStart++;
    }
    const clean = slice.slice(srcStart);
    if (clean.length > coordinateLength) throw new Error('ECDSA coordinate overflow.');
    out.set(clean, coordinateLength - clean.length);
    return out;
  }
  const r = readIntFixed();
  const s = readIntFixed();
  if (pos !== seqEnd) throw new Error('Unexpected trailing bytes inside DER ECDSA sequence.');
  return concatBytes(r, s);
}

const normalizedOriginCache = createBoundedLruCache<string>(64);
const rpIdHashCache = createBoundedLruCache<Uint8Array>(64);

function getNormalizedOriginCached(rawOrigin: unknown): string {
  const key = String(rawOrigin || '');
  const hit = normalizedOriginCache.get(key);
  if (hit !== undefined) return hit;
  let normalized = '';
  try {
    normalized = new URL(key).origin.toLowerCase();
  } catch {
    normalized = '';
  }
  normalizedOriginCache.set(key, normalized);
  return normalized;
}

async function getRpIdHashCached(rpId: string): Promise<Uint8Array> {
  const hit = rpIdHashCache.get(rpId);
  if (hit) return hit;
  const hash = await sha256Bytes(rpId);
  rpIdHashCache.set(rpId, hash);
  return hash;
}

async function verifyWebAuthnClientDataAndRp({
  clientDataJSONB64U,
  expectedType,
  expectedChallenge,
  expectedOrigins,
  expectedRpIds,
  rpIdHash,
}: {
  clientDataJSONB64U: string;
  expectedType: string;
  expectedChallenge: string;
  expectedOrigins: string[];
  expectedRpIds: string[];
  rpIdHash: Uint8Array;
}): Promise<
  | { ok: true; clientDataBytes: Uint8Array; clientData: any; matchedRpId: string }
  | { ok: false; error: string }
> {
  let clientDataBytes: Uint8Array;
  let clientData: any;
  try {
    clientDataBytes = base64UrlToBytes(clientDataJSONB64U);
    clientData = JSON.parse(bytesToUtf8(clientDataBytes));
  } catch {
    return { ok: false, error: 'Malformed WebAuthn clientDataJSON.' };
  }
  if (!clientData || typeof clientData !== 'object' || Array.isArray(clientData)) {
    return { ok: false, error: 'Malformed WebAuthn clientDataJSON.' };
  }
  if (clientData.type !== expectedType) {
    return { ok: false, error: `Unexpected WebAuthn type: ${clientData.type}` };
  }
  const actualChallenge = String(clientData.challenge || '').trim();
  const expChallenge = String(expectedChallenge || '').trim();
  if (!actualChallenge || !expChallenge || !constantTimeEqual(actualChallenge, expChallenge)) {
    return { ok: false, error: 'WebAuthn challenge mismatch.' };
  }
  const origin = String(clientData.origin || '').toLowerCase();
  const allowedOriginSet = new Set(
    (Array.isArray(expectedOrigins) ? expectedOrigins : [])
      .map(getNormalizedOriginCached)
      .filter(Boolean)
  );
  if (allowedOriginSet.size === 0) {
    return { ok: false, error: 'No allowed WebAuthn origins configured.' };
  }
  if (!allowedOriginSet.has(origin)) {
    return { ok: false, error: `Unexpected WebAuthn origin: ${origin}` };
  }
  const rpList = (Array.isArray(expectedRpIds) ? expectedRpIds : []).filter(Boolean);
  let matchedRpId = '';
  for (const rpId of rpList) {
    const expectedHash = await getRpIdHashCached(rpId);
    if (constantTimeEqual(rpIdHash, expectedHash)) {
      matchedRpId = rpId;
      break;
    }
  }
  if (!matchedRpId) {
    return { ok: false, error: 'WebAuthn RP ID hash mismatch.' };
  }
  return { ok: true, clientDataBytes, clientData, matchedRpId };
}

export async function verifyPasskeyRegistrationResponse({
  clientDataJSONB64U,
  attestationObjectB64U,
  expectedChallenge,
  expectedOrigins,
  expectedRpIds,
  requireUserVerification = false,
}: {
  clientDataJSONB64U: string;
  attestationObjectB64U: string;
  expectedChallenge: string;
  expectedOrigins: string[];
  expectedRpIds: string[];
  requireUserVerification?: boolean;
}): Promise<
  | {
      ok: true;
      credentialId: string;
      publicKeySpki: string;
      algorithm: number;
      signCount: number;
      rpId: string;
      userVerified: boolean;
    }
  | { ok: false; error: string }
> {
  let att: any;
  let parsedAuth: ParsedAuthenticatorData;
  try {
    const attBytes = base64UrlToBytes(attestationObjectB64U);
    att = decodeCbor(attBytes);
    const authDataBytes = att?.authData;
    if (!(authDataBytes instanceof Uint8Array)) {
      return { ok: false, error: 'Missing authData in attestationObject.' };
    }
    parsedAuth = parseAuthenticatorData(authDataBytes);
  } catch (err: any) {
    return { ok: false, error: String(err?.message || 'Malformed attestationObject.') };
  }
  if (!parsedAuth.userPresent) {
    return { ok: false, error: 'User presence flag was not set.' };
  }
  if (requireUserVerification && !parsedAuth.userVerified) {
    return { ok: false, error: 'User verification flag was not set.' };
  }
  if (!parsedAuth.hasAttestedCredentialData || !parsedAuth.credentialId || !parsedAuth.cosePublicKey) {
    return { ok: false, error: 'Missing attested credential data.' };
  }

  const check = await verifyWebAuthnClientDataAndRp({
    clientDataJSONB64U,
    expectedType: 'webauthn.create',
    expectedChallenge,
    expectedOrigins,
    expectedRpIds,
    rpIdHash: parsedAuth.rpIdHash,
  });
  if (!check.ok) return { ok: false, error: (check as { error: string }).error };

  let spkiBase64: string;
  let algorithm: number;
  let kty: number;
  try {
    ({ spkiBase64, algorithm, kty } = coseKeyToSpkiBase64(parsedAuth.cosePublicKey));
  } catch (err: any) {
    return { ok: false, error: String(err?.message || 'Invalid COSE public key.') };
  }
  try {
    const spkiBytes = base64ToBytes(spkiBase64);
    if (kty === 2) {
      await globalThis.crypto.subtle.importKey(
        'spki',
        spkiBytes as BufferSource,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify']
      );
    } else {
      await globalThis.crypto.subtle.importKey(
        'spki',
        spkiBytes as BufferSource,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
      );
    }
  } catch (err: any) {
    return { ok: false, error: String(err?.message || 'Invalid passkey public key.') };
  }

  return {
    ok: true,
    credentialId: bytesToBase64Url(parsedAuth.credentialId),
    publicKeySpki: spkiBase64,
    algorithm,
    signCount: parsedAuth.signCount,
    rpId: check.matchedRpId,
    userVerified: parsedAuth.userVerified,
  };
}

export async function verifyPasskeyAssertionResponse({
  clientDataJSONB64U,
  authenticatorDataB64U,
  signatureB64U,
  expectedChallenge,
  expectedOrigins,
  expectedRpIds,
  publicKeySpki,
  algorithm = -7,
  previousSignCount = 0,
  requireUserVerification = false,
}: {
  clientDataJSONB64U: string;
  authenticatorDataB64U: string;
  signatureB64U: string;
  expectedChallenge: string;
  expectedOrigins: string[];
  expectedRpIds: string[];
  publicKeySpki: string;
  algorithm?: number;
  previousSignCount?: number;
  requireUserVerification?: boolean;
}): Promise<{ ok: true; signCount: number; rpId: string; userVerified: boolean } | { ok: false; error: string }> {
  let authDataBytes: Uint8Array;
  let parsedAuth: ParsedAuthenticatorData;
  try {
    authDataBytes = base64UrlToBytes(authenticatorDataB64U);
    parsedAuth = parseAuthenticatorData(authDataBytes);
  } catch (err: any) {
    return { ok: false, error: String(err?.message || 'Malformed authenticatorData.') };
  }
  if (!parsedAuth.userPresent) {
    return { ok: false, error: 'User presence flag was not set.' };
  }
  if (requireUserVerification && !parsedAuth.userVerified) {
    return { ok: false, error: 'User verification flag was not set.' };
  }

  const check = await verifyWebAuthnClientDataAndRp({
    clientDataJSONB64U,
    expectedType: 'webauthn.get',
    expectedChallenge,
    expectedOrigins,
    expectedRpIds,
    rpIdHash: parsedAuth.rpIdHash,
  });
  if (!check.ok) return { ok: false, error: (check as { error: string }).error };

  const prev = Number(previousSignCount || 0);
  if (prev > 0 && parsedAuth.signCount <= prev) {
    return { ok: false, error: 'Passkey signCount did not advance.' };
  }

  const clientDataHash = await sha256Bytes(check.clientDataBytes);
  const signedBytes = concatBytes(authDataBytes, clientDataHash);
  let rawSig: Uint8Array;
  let spkiBytes: Uint8Array;
  try {
    rawSig = base64UrlToBytes(signatureB64U);
    spkiBytes = base64ToBytes(publicKeySpki);
  } catch (err: any) {
    return { ok: false, error: String(err?.message || 'Malformed passkey signature or public key encoding.') };
  }

  let verified = false;
  const alg = Number(algorithm);
  try {
    if (alg === -257) {
      const key = await globalThis.crypto.subtle.importKey(
        'spki',
        spkiBytes as BufferSource,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
      );
      verified = await globalThis.crypto.subtle.verify(
        { name: 'RSASSA-PKCS1-v1_5' },
        key,
        rawSig as BufferSource,
        signedBytes as BufferSource
      );
    } else if (alg === -7) {
      const p1363Sig = derEcdsaToP1363(rawSig, 32);
      const key = await globalThis.crypto.subtle.importKey(
        'spki',
        spkiBytes as BufferSource,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify']
      );
      verified = await globalThis.crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        key,
        p1363Sig as BufferSource,
        signedBytes as BufferSource
      );
    } else {
      return { ok: false, error: `Unsupported passkey algorithm: ${algorithm}` };
    }
  } catch (err: any) {
    return { ok: false, error: String(err?.message || 'Malformed passkey public key or signature.') };
  }

  if (!verified) {
    return { ok: false, error: 'Invalid passkey cryptographic signature.' };
  }

  return {
    ok: true,
    signCount: parsedAuth.signCount,
    rpId: check.matchedRpId,
    userVerified: parsedAuth.userVerified,
  };
}
