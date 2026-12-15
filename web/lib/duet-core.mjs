/**
 * Shared Duet core utilities: signed cookie sessions, PBKDF2 passcode hashing,
 * WebAuthn passkey registration/assertion verification, routine scheduling,
 * RFC 8291 Web Push encryption + VAPID JWT signing, and editable HITL args.
 * Pure WebCrypto + standard JS so it runs identically in Node 22+, Browsers, and Workers.
 */

export const SESSION_COOKIE_NAME = 'ai_kb_session';
export const DEFAULT_SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const PBKDF2_ITERATIONS = 120_000;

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
  if (!clean) return new Uint8Array(0);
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
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

export function constantTimeEqual(a, b) {
  const x = typeof a === 'string' ? utf8ToBytes(a) : new Uint8Array(a || 0);
  const y = typeof b === 'string' ? utf8ToBytes(b) : new Uint8Array(b || 0);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) {
    diff |= x[i] ^ y[i];
  }
  return diff === 0;
}

export function randomTokenBase64Url(byteLength = 32) {
  const buf = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(buf);
  return bytesToBase64Url(buf);
}

export async function sha256Bytes(input) {
  const bytes = typeof input === 'string' ? utf8ToBytes(input) : new Uint8Array(input);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return new Uint8Array(digest);
}

// ---------------------------------------------------------------------------
// Signed Session Cookies & Passcode Hashing
// ---------------------------------------------------------------------------

async function importHmacKey(secretInput) {
  const raw =
    secretInput instanceof Uint8Array
      ? secretInput
      : utf8ToBytes(String(secretInput || ''));
  if (!raw.length) throw new Error('Signing secret cannot be empty.');
  return globalThis.crypto.subtle.importKey(
    'raw',
    raw,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function createSignedSessionToken(
  payload,
  secretInput,
  ttlMs = DEFAULT_SESSION_TTL_MS,
  nowMs = Date.now()
) {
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
    const valid = await globalThis.crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes,
      utf8ToBytes(encodedPayload)
    );
    if (!valid) return { ok: false, reason: 'invalid_signature' };
    const parsed = JSON.parse(bytesToUtf8(base64UrlToBytes(encodedPayload)));
    if (!parsed || typeof parsed !== 'object' || !parsed.sid) {
      return { ok: false, reason: 'invalid_payload' };
    }
    if (!Number.isFinite(parsed.exp) || parsed.exp <= nowMs) {
      return { ok: false, reason: 'expired' };
    }
    return { ok: true, payload: parsed };
  } catch {
    return { ok: false, reason: 'invalid_token' };
  }
}

export function parseCookieHeader(headerValue) {
  const out = {};
  const raw = String(headerValue || '');
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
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
    'SameSite=None',
    'Partitioned',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isSecure) {
    parts.splice(4, 0, 'Secure');
  }
  return parts.join('; ');
}

export function verifyCookieRequestOrigin(headers, allowedOrigins = []) {
  const h =
    headers && typeof headers.get === 'function'
      ? name => headers.get(name) || ''
      : name => {
          if (!headers || typeof headers !== 'object') return '';
          return headers[name] || headers[name.toLowerCase()] || '';
        };

  const originHeader = String(h('origin') || '').trim();
  const refererHeader = String(h('referer') || '').trim();
  const hostHeader = String(h('x-forwarded-host') || h('host') || '').trim().toLowerCase();

  let requestOrigin = '';
  if (originHeader && originHeader !== 'null') {
    try {
      requestOrigin = new URL(originHeader).origin.toLowerCase();
    } catch {
      return { ok: false, reason: 'invalid_origin' };
    }
  } else if (refererHeader) {
    try {
      requestOrigin = new URL(refererHeader).origin.toLowerCase();
    } catch {
      return { ok: false, reason: 'invalid_referer' };
    }
  } else {
    // Non-browser callers or same-origin navigation without Origin header
    if (String(h('x-requested-with') || '').trim()) return { ok: true };
    return { ok: false, reason: 'missing_origin' };
  }

  if (hostHeader) {
    try {
      const parsedOrigin = new URL(requestOrigin);
      if (parsedOrigin.host.toLowerCase() === hostHeader) {
        return { ok: true, origin: requestOrigin };
      }
    } catch {}
  }

  const normalizedAllowed = new Set(
    (Array.isArray(allowedOrigins) ? allowedOrigins : [])
      .map(o => {
        try {
          return new URL(String(o || '').trim()).origin.toLowerCase();
        } catch {
          return '';
        }
      })
      .filter(Boolean)
  );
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
  const salt = new Uint8Array(16);
  globalThis.crypto.getRandomValues(salt);
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    utf8ToBytes(clean),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await globalThis.crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    keyMaterial,
    256
  );
  return `pbkdf2_sha256$${iterations}$${bytesToBase64Url(salt)}$${bytesToBase64Url(
    new Uint8Array(bits)
  )}`;
}

export async function verifyPasscodeHash(passcode, storedHash) {
  const parts = String(storedHash || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 2_000_000) {
    return false;
  }
  try {
    const salt = base64UrlToBytes(parts[2]);
    const expected = base64UrlToBytes(parts[3]);
    const keyMaterial = await globalThis.crypto.subtle.importKey(
      'raw',
      utf8ToBytes(String(passcode || '')),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const derived = await globalThis.crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
      keyMaterial,
      expected.length * 8
    );
    return constantTimeEqual(new Uint8Array(derived), expected);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Minimal Zero-Dep CBOR Decoder + WebAuthn Passkey Verification
// ---------------------------------------------------------------------------

export function decodeCbor(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let pos = 0;

  function readUint(additional) {
    if (additional < 24) return additional;
    if (additional === 24) {
      return u8[pos++];
    }
    if (additional === 25) {
      const val = (u8[pos] << 8) | u8[pos + 1];
      pos += 2;
      return val;
    }
    if (additional === 26) {
      const val =
        ((u8[pos] << 24) >>> 0) + (u8[pos + 1] << 16) + (u8[pos + 2] << 8) + u8[pos + 3];
      pos += 4;
      return val;
    }
    if (additional === 27) {
      let val = 0n;
      for (let i = 0; i < 8; i++) {
        val = (val << 8n) | BigInt(u8[pos + i]);
      }
      pos += 8;
      return Number(val);
    }
    throw new Error(`Unsupported CBOR length info: ${additional}`);
  }

  function readItem() {
    if (pos >= u8.length) throw new Error('Unexpected end of CBOR input.');
    const initial = u8[pos++];
    const major = initial >> 5;
    const additional = initial & 0x1f;

    if (major === 0) return readUint(additional);
    if (major === 1) return -1 - readUint(additional);
    if (major === 2) {
      const len = readUint(additional);
      const slice = u8.slice(pos, pos + len);
      pos += len;
      return slice;
    }
    if (major === 3) {
      const len = readUint(additional);
      const slice = u8.slice(pos, pos + len);
      pos += len;
      return bytesToUtf8(slice);
    }
    if (major === 4) {
      const len = readUint(additional);
      const arr = [];
      for (let i = 0; i < len; i++) arr.push(readItem());
      return arr;
    }
    if (major === 5) {
      const len = readUint(additional);
      const obj = {};
      for (let i = 0; i < len; i++) {
        const key = readItem();
        obj[String(key)] = readItem();
      }
      return obj;
    }
    if (major === 6) {
      readUint(additional); // tag ignored
      return readItem();
    }
    if (major === 7) {
      if (additional === 20) return false;
      if (additional === 21) return true;
      if (additional === 22) return null;
      if (additional === 23) return undefined;
      if (additional === 25 || additional === 26 || additional === 27) {
        pos += additional === 25 ? 2 : additional === 26 ? 4 : 8;
        return 0;
      }
    }
    throw new Error(`Unsupported CBOR major type ${major}/${additional}`);
  }

  return readItem();
}

export function parseAuthenticatorData(authDataInput) {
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

  let credentialId = null;
  let cosePublicKey = null;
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

// Fixed ASN.1 DER SubjectPublicKeyInfo header for P-256 (prime256v1 / secp256r1) uncompressed point
const P256_SPKI_PREFIX = new Uint8Array([
  0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01,
  0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
  0x04,
]);

function encodeDerLength(len) {
  if (len < 128) return new Uint8Array([len]);
  if (len < 256) return new Uint8Array([0x81, len]);
  return new Uint8Array([0x82, (len >> 8) & 0xff, len & 0xff]);
}

function wrapDerTag(tag, content) {
  return concatBytes(new Uint8Array([tag]), encodeDerLength(content.length), content);
}

function encodeDerUnsignedInteger(bytes) {
  const raw = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let i = 0;
  while (i < raw.length - 1 && raw[i] === 0) i++;
  const trimmed = raw.slice(i);
  const body = trimmed[0] >= 0x80 ? concatBytes(new Uint8Array([0]), trimmed) : trimmed;
  return wrapDerTag(0x02, body);
}

export function coseKeyToSpkiBase64(coseKey) {
  if (!coseKey || typeof coseKey !== 'object') {
    throw new Error('Missing COSE public key.');
  }
  const kty = Number(coseKey['1']);
  const alg = Number(coseKey['3']);
  if (kty === 2) {
    // EC2 (ES256 P-256)
    const crv = Number(coseKey['-1']);
    const x = coseKey['-2'];
    const y = coseKey['-3'];
    if (crv !== 1 || !(x instanceof Uint8Array) || !(y instanceof Uint8Array) || x.length !== 32 || y.length !== 32) {
      throw new Error('Only P-256 EC2 passkeys are supported.');
    }
    const spki = concatBytes(P256_SPKI_PREFIX, x, y);
    return { spkiBase64: bytesToBase64(spki), algorithm: alg || -7, kty: 2 };
  }
  if (kty === 3) {
    // RSA (RS256)
    const n = coseKey['-1'];
    const e = coseKey['-2'];
    if (!(n instanceof Uint8Array) || !(e instanceof Uint8Array)) {
      throw new Error('Invalid RSA COSE key.');
    }
    const rsaSeq = wrapDerTag(0x30, concatBytes(encodeDerUnsignedInteger(n), encodeDerUnsignedInteger(e)));
    const rsaOid = new Uint8Array([
      0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01,
      0x05, 0x00,
    ]);
    const bitString = wrapDerTag(0x03, concatBytes(new Uint8Array([0x00]), rsaSeq));
    const spki = wrapDerTag(0x30, concatBytes(rsaOid, bitString));
    return { spkiBase64: bytesToBase64(spki), algorithm: alg || -257, kty: 3 };
  }
  throw new Error(`Unsupported COSE key type: ${kty}`);
}

export function derEcdsaToP1363(derSig, coordinateLength = 32) {
  const u8 = derSig instanceof Uint8Array ? derSig : new Uint8Array(derSig);
  if (u8.length === coordinateLength * 2) return u8;
  let pos = 0;
  if (u8[pos++] !== 0x30) throw new Error('Invalid DER ECDSA sequence.');
  let seqLen = u8[pos++];
  if (seqLen & 0x80) {
    const lenBytes = seqLen & 0x7f;
    seqLen = 0;
    for (let i = 0; i < lenBytes; i++) seqLen = (seqLen << 8) | u8[pos++];
  }
  function readIntFixed() {
    if (u8[pos++] !== 0x02) throw new Error('Invalid DER ECDSA integer.');
    const len = u8[pos++];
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
  return concatBytes(r, s);
}

async function verifyWebAuthnClientDataAndRp({
  clientDataJSONB64U,
  expectedType,
  expectedChallenge,
  expectedOrigins,
  expectedRpIds,
  rpIdHash,
}) {
  const clientDataBytes = base64UrlToBytes(clientDataJSONB64U);
  const clientData = JSON.parse(bytesToUtf8(clientDataBytes));
  if (clientData.type !== expectedType) {
    return { ok: false, error: `Unexpected WebAuthn type: ${clientData.type}` };
  }
  if (!constantTimeEqual(String(clientData.challenge || ''), String(expectedChallenge || ''))) {
    return { ok: false, error: 'WebAuthn challenge mismatch.' };
  }
  const origin = String(clientData.origin || '').toLowerCase();
  const allowedOriginSet = new Set(
    (Array.isArray(expectedOrigins) ? expectedOrigins : [])
      .map(o => {
        try {
          return new URL(String(o)).origin.toLowerCase();
        } catch {
          return '';
        }
      })
      .filter(Boolean)
  );
  if (allowedOriginSet.size > 0 && !allowedOriginSet.has(origin)) {
    return { ok: false, error: `Unexpected WebAuthn origin: ${origin}` };
  }
  const rpList = (Array.isArray(expectedRpIds) ? expectedRpIds : []).filter(Boolean);
  let matchedRpId = '';
  for (const rpId of rpList) {
    const expectedHash = await sha256Bytes(rpId);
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
}) {
  const attBytes = base64UrlToBytes(attestationObjectB64U);
  const att = decodeCbor(attBytes);
  const authDataBytes = att?.authData;
  if (!(authDataBytes instanceof Uint8Array)) {
    return { ok: false, error: 'Missing authData in attestationObject.' };
  }
  const parsedAuth = parseAuthenticatorData(authDataBytes);
  if (!parsedAuth.userPresent) {
    return { ok: false, error: 'User presence flag was not set.' };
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
  if (!check.ok) return check;

  const { spkiBase64, algorithm, kty } = coseKeyToSpkiBase64(parsedAuth.cosePublicKey);
  const spkiBytes = base64ToBytes(spkiBase64);
  if (kty === 2) {
    await globalThis.crypto.subtle.importKey(
      'spki',
      spkiBytes,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
  } else {
    await globalThis.crypto.subtle.importKey(
      'spki',
      spkiBytes,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
  }

  return {
    ok: true,
    credentialId: bytesToBase64Url(parsedAuth.credentialId),
    publicKeySpki: spkiBase64,
    algorithm,
    signCount: parsedAuth.signCount,
    rpId: check.matchedRpId,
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
}) {
  const authDataBytes = base64UrlToBytes(authenticatorDataB64U);
  const parsedAuth = parseAuthenticatorData(authDataBytes);
  if (!parsedAuth.userPresent) {
    return { ok: false, error: 'User presence flag was not set.' };
  }

  const check = await verifyWebAuthnClientDataAndRp({
    clientDataJSONB64U,
    expectedType: 'webauthn.get',
    expectedChallenge,
    expectedOrigins,
    expectedRpIds,
    rpIdHash: parsedAuth.rpIdHash,
  });
  if (!check.ok) return check;

  const prev = Number(previousSignCount || 0);
  if (prev > 0 && parsedAuth.signCount > 0 && parsedAuth.signCount <= prev) {
    return { ok: false, error: 'Passkey signCount did not advance.' };
  }

  const clientDataHash = await sha256Bytes(check.clientDataBytes);
  const signedBytes = concatBytes(authDataBytes, clientDataHash);
  const rawSig = base64UrlToBytes(signatureB64U);
  const spkiBytes = base64ToBytes(publicKeySpki);

  let verified = false;
  if (Number(algorithm) === -257) {
    const key = await globalThis.crypto.subtle.importKey(
      'spki',
      spkiBytes,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    verified = await globalThis.crypto.subtle.verify(
      { name: 'RSASSA-PKCS1-v1_5' },
      key,
      rawSig,
      signedBytes
    );
  } else {
    const key = await globalThis.crypto.subtle.importKey(
      'spki',
      spkiBytes,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    const p1363Sig = derEcdsaToP1363(rawSig, 32);
    verified = await globalThis.crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      p1363Sig,
      signedBytes
    );
  }

  if (!verified) {
    return { ok: false, error: 'Invalid passkey cryptographic signature.' };
  }

  return {
    ok: true,
    signCount: parsedAuth.signCount,
    rpId: check.matchedRpId,
  };
}

// ---------------------------------------------------------------------------
// Autonomous Routine Scheduling & Workflow Templates
// ---------------------------------------------------------------------------

export const ROUTINE_TEMPLATES = [
  {
    id: 'morning-brief-radar',
    title: 'Morning Workspace Brief & Priority Radar',
    description: 'Synthesize pending reviews, tracked signals, and today’s top 3 priorities.',
    scheduleKind: 'daily',
    scheduleValue: '07:30',
    targetRole: 'coordinator',
    notifyMode: 'always',
    topicScope: 'Workspace',
    allowedConnectors: ['kb', 'workspace'],
    goalPrompt:
      'Review active signal clusters, open items, and any scheduled workspace events. Write a crisp 3-item action plan for today and save a concise summary note.',
  },
  {
    id: 'evening-pyq-drill',
    title: 'Evening Remediation & Verification Run',
    description: 'Targeted synthesis or verification checks based on logged issues and open gaps.',
    scheduleKind: 'daily',
    scheduleValue: '20:00',
    targetRole: 'worker',
    notifyMode: 'non_empty',
    topicScope: 'Verification & Quality',
    allowedConnectors: ['kb'],
    goalPrompt:
      'Inspect recent logged issues and unresolved clusters in the KB. Generate concrete verification steps, edge-case checks, and concise remediation notes.',
  },
  {
    id: 'ga-banking-scan',
    title: 'Scheduled Knowledge & Feed Digest Scan',
    description: 'Check newly indexed knowledge sources every 6 hours and summarize actionable changes.',
    scheduleKind: 'interval',
    scheduleValue: '360',
    targetRole: 'synthesizer',
    notifyMode: 'if_findings',
    topicScope: 'Knowledge Digest',
    allowedConnectors: ['kb', 'web'],
    goalPrompt:
      'Scan the latest updates indexed in the knowledge base. Highlight only high-signal changes, open discrepancies, and concrete follow-ups.',
  },
  {
    id: 'workspace-study-sync',
    title: 'Calendar & Tasks Priority Alignment',
    description: 'Check upcoming Workspace schedule blocks and stage today’s next action block.',
    scheduleKind: 'daily',
    scheduleValue: '06:45',
    targetRole: 'coordinator',
    notifyMode: 'if_findings',
    topicScope: 'Schedule & Tasks',
    allowedConnectors: ['kb', 'workspace'],
    goalPrompt:
      'Read workspace/schedule_digest.json or calendar context if present, align today’s focus blocks, and queue the highest-leverage next task.',
  },
];

const WEEKDAY_NAMES_SHORT = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WEEKDAY_TOKEN_MAP = {
  '0': 0, '7': 0, sun: 0, sunday: 0,
  '1': 1, mon: 1, monday: 1,
  '2': 2, tue: 2, tues: 2, tuesday: 2,
  '3': 3, wed: 3, weds: 3, wednesday: 3,
  '4': 4, thu: 4, thur: 4, thurs: 4, thursday: 4,
  '5': 5, fri: 5, friday: 5,
  '6': 6, sat: 6, saturday: 6,
};
const MONTH_TOKEN_MAP = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function padTwo(n) {
  return String(Math.max(0, Math.trunc(Number(n) || 0))).padStart(2, '0');
}

export function parseClockTimeString(raw = '') {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'noon') return { hour: 12, minute: 0, formatted: '12:00' };
  if (s === 'midnight') return { hour: 0, minute: 0, formatted: '00:00' };
  const ampm = s.match(/(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i);
  if (ampm) {
    let h = Number.parseInt(ampm[1], 10);
    const m = Math.max(0, Math.min(59, Number.parseInt(ampm[2] || '0', 10) || 0));
    const isPm = /^p/i.test(ampm[3]);
    if (h < 1 || h > 12) return null;
    if (isPm && h < 12) h += 12;
    if (!isPm && h === 12) h = 0;
    return { hour: h, minute: m, formatted: `${padTwo(h)}:${padTwo(m)}` };
  }
  const mil = s.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (mil) {
    const h = Number.parseInt(mil[1], 10);
    const m = Number.parseInt(mil[2], 10);
    return { hour: h, minute: m, formatted: `${padTwo(h)}:${padTwo(m)}` };
  }
  return null;
}

export function parseWeeklyScheduleValue(val = '') {
  const raw = String(val || '').trim().toLowerCase();
  const [leftPart, rightPart] = raw.includes('@')
    ? raw.split('@', 2)
    : [raw.replace(/\d{1,2}:\d{2}/, '').trim(), raw];
  const clock = parseClockTimeString(rightPart) || parseClockTimeString(raw) || { hour: 9, minute: 0, formatted: '09:00' };
  const tokens = String(leftPart || '')
    .split(/[\s,;/|&]+/)
    .map(t => t.trim())
    .filter(Boolean);
  const days = new Set();
  for (const tok of tokens) {
    if (tok === 'weekdays' || tok === 'weekday') {
      [1, 2, 3, 4, 5].forEach(d => days.add(d));
    } else if (tok === 'weekends' || tok === 'weekend') {
      [0, 6].forEach(d => days.add(d));
    } else if (tok in WEEKDAY_TOKEN_MAP) {
      days.add(WEEKDAY_TOKEN_MAP[tok]);
    }
  }
  if (!days.size) days.add(1); // Monday fallback
  const sorted = Array.from(days).sort((a, b) => a - b);
  const dayTokens = sorted.map(d => WEEKDAY_NAMES_SHORT[d]);
  return {
    days,
    dayTokens,
    hour: clock.hour,
    minute: clock.minute,
    formatted: `${dayTokens.join(',')}@${clock.formatted}`,
  };
}

export function parseMonthlyScheduleValue(val = '') {
  const raw = String(val || '').trim();
  const [leftPart, rightPart] = raw.includes('@')
    ? raw.split('@', 2)
    : [raw, ''];
  const dayNum = Number.parseInt(String(leftPart || '1').replace(/[^0-9]/g, ''), 10);
  const dom = Number.isFinite(dayNum) ? Math.max(1, Math.min(31, dayNum)) : 1;
  const clock = parseClockTimeString(rightPart) || parseClockTimeString(raw) || { hour: 9, minute: 0, formatted: '09:00' };
  return {
    dayOfMonth: dom,
    hour: clock.hour,
    minute: clock.minute,
    formatted: `${dom}@${clock.formatted}`,
  };
}

function parseCronTokenValue(rawToken, minVal, maxVal, namedMap = null, map7To0 = false) {
  const clean = String(rawToken || '').trim().toLowerCase();
  if (!clean) return null;
  if (namedMap && clean in namedMap) {
    const v = namedMap[clean];
    return map7To0 && v === 7 ? 0 : v;
  }
  if (!/^\d+$/.test(clean)) return null;
  let num = Number.parseInt(clean, 10);
  if (map7To0 && num === 7) num = 0;
  if (num < minVal || num > maxVal) return null;
  return num;
}

function parseCronField(fieldStr, minVal, maxVal, { namedMap = null, map7To0 = false } = {}) {
  const raw = String(fieldStr || '').trim().toLowerCase();
  if (!raw) return null;
  if (raw === '*') {
    const all = new Set();
    for (let i = minVal; i <= maxVal; i++) all.add(i);
    return { any: true, set: all };
  }
  const out = new Set();
  const parts = raw.split(',');
  for (const part of parts) {
    const seg = part.trim();
    if (!seg) return null;
    const slashParts = seg.split('/');
    if (slashParts.length > 2) return null;
    const rangePart = slashParts[0];
    const step = slashParts.length === 2 ? Number.parseInt(slashParts[1], 10) : 1;
    if (!Number.isFinite(step) || step < 1 || step > 59) return null;

    let start = minVal;
    let end = maxVal;
    if (rangePart !== '*') {
      if (rangePart.includes('-')) {
        const [aRaw, bRaw] = rangePart.split('-', 2);
        const a = parseCronTokenValue(aRaw, minVal, maxVal, namedMap, map7To0);
        const b = parseCronTokenValue(bRaw, minVal, maxVal, namedMap, map7To0);
        if (a === null || b === null || a > b) return null;
        start = a;
        end = b;
      } else {
        const single = parseCronTokenValue(rangePart, minVal, maxVal, namedMap, map7To0);
        if (single === null) return null;
        if (slashParts.length === 1) {
          out.add(single);
          continue;
        }
        start = single;
        end = maxVal;
      }
    }
    for (let v = start; v <= end; v += step) {
      out.add(v);
    }
  }
  if (!out.size) return null;
  return { any: false, set: out };
}

export function parseCronExpression(expr = '') {
  const fields = String(expr || '').trim().split(/\s+/).filter(Boolean);
  if (fields.length !== 5) return null;
  const minute = parseCronField(fields[0], 0, 59);
  const hour = parseCronField(fields[1], 0, 23);
  const dom = parseCronField(fields[2], 1, 31);
  const month = parseCronField(fields[3], 1, 12, { namedMap: MONTH_TOKEN_MAP });
  const dow = parseCronField(fields[4], 0, 6, { namedMap: WEEKDAY_TOKEN_MAP, map7To0: true });
  if (!minute || !hour || !dom || !month || !dow) return null;
  return {
    minute,
    hour,
    dom,
    month,
    dow,
    normalized: fields.join(' '),
  };
}

export function parseNaturalLanguageSchedule(inputText = '') {
  const raw = String(inputText || '').trim();
  if (!raw) {
    return { ok: false, error: 'Enter a schedule phrase such as "Every Friday at 3 PM" or "Every 90 minutes".' };
  }
  const low = raw.toLowerCase();

  const directCron = parseCronExpression(raw);
  if (directCron) {
    return {
      ok: true,
      scheduleKind: 'cron',
      scheduleValue: directCron.normalized,
      summary: `Cron (${directCron.normalized})`,
    };
  }

  if (/\b(webhook|http\s*post|api\s*trigger)\b/.test(low)) {
    return { ok: true, scheduleKind: 'webhook', scheduleValue: '', summary: 'Webhook trigger' };
  }
  if (/\b(on\s+(?:gmail|email|calendar|event)|when\s+(?:email|mail|event|calendar))\b/.test(low)) {
    return { ok: true, scheduleKind: 'event', scheduleValue: '', summary: 'Event-driven trigger' };
  }

  const intervalHourMatch = low.match(/\bevery\s+(\d{1,3})\s*(?:hours?|hrs?|h)\b/) || (/\bhourly\b/.test(low) ? ['', '1'] : null);
  if (intervalHourMatch) {
    const mins = Math.max(5, Math.min(10080, Number.parseInt(intervalHourMatch[1], 10) * 60));
    return {
      ok: true,
      scheduleKind: 'interval',
      scheduleValue: String(mins),
      summary: `Every ${intervalHourMatch[1]} hour(s) (${mins} min)`,
    };
  }
  const intervalMinMatch = low.match(/\bevery\s+(\d{1,4})\s*(?:minutes?|mins?|m)\b/);
  if (intervalMinMatch) {
    const mins = Math.max(5, Math.min(10080, Number.parseInt(intervalMinMatch[1], 10)));
    return {
      ok: true,
      scheduleKind: 'interval',
      scheduleValue: String(mins),
      summary: `Every ${mins} minutes`,
    };
  }

  let clock = parseClockTimeString(low);
  if (!clock) {
    if (/\bmorning\b/.test(low)) clock = { hour: 8, minute: 0, formatted: '08:00' };
    else if (/\bafternoon\b/.test(low)) clock = { hour: 15, minute: 0, formatted: '15:00' };
    else if (/\bevening\b/.test(low)) clock = { hour: 19, minute: 0, formatted: '19:00' };
    else if (/\bnight\b/.test(low)) clock = { hour: 21, minute: 0, formatted: '21:00' };
  }
  const resolvedClock = clock || { hour: 9, minute: 0, formatted: '09:00' };

  const monthlyMatch = low.match(/\b(?:monthly|every\s+month)(?:\s+on)?(?:\s+the)?\s*(\d{1,2})(?:st|nd|rd|th)?\b/)
    || low.match(/\bon\s+the\s+(\d{1,2})(?:st|nd|rd|th)\s+of\s+(?:every|each)\s+month\b/);
  if (monthlyMatch || /\bmonthly\b|\bevery\s+month\b/.test(low)) {
    const dom = monthlyMatch ? Math.max(1, Math.min(31, Number.parseInt(monthlyMatch[1], 10) || 1)) : 1;
    return {
      ok: true,
      scheduleKind: 'monthly',
      scheduleValue: `${dom}@${resolvedClock.formatted}`,
      summary: `Monthly on day ${dom} at ${resolvedClock.formatted}`,
    };
  }

  const matchedDays = new Set();
  if (/\bweekdays?\b|\bmon\s*-\s*fri\b|\bmonday\s*(?:through|to|-)\s*friday\b/.test(low)) {
    [1, 2, 3, 4, 5].forEach(d => matchedDays.add(d));
  }
  if (/\bweekends?\b|\bsat\s*-\s*sun\b/.test(low)) {
    [0, 6].forEach(d => matchedDays.add(d));
  }
  const dayWords = low.match(/\b(?:sundays?|sun|mondays?|mon|tuesdays?|tues?|wednesdays?|weds?|thursdays?|thurs?|fridays?|fri|saturdays?|sat)\b/gi) || [];
  for (const w of dayWords) {
    const key = w.replace(/s$/i, '').toLowerCase();
    if (key in WEEKDAY_TOKEN_MAP) matchedDays.add(WEEKDAY_TOKEN_MAP[key]);
  }
  if (matchedDays.size > 0) {
    const sorted = Array.from(matchedDays).sort((a, b) => a - b).map(d => WEEKDAY_NAMES_SHORT[d]);
    return {
      ok: true,
      scheduleKind: 'weekly',
      scheduleValue: `${sorted.join(',')}@${resolvedClock.formatted}`,
      summary: `Weekly (${sorted.join(', ')}) at ${resolvedClock.formatted}`,
    };
  }

  if (/\bdaily\b|\bevery\s+day\b|\beach\s+day\b|\bevery\s+(?:morning|afternoon|evening|night)\b/.test(low) || clock) {
    return {
      ok: true,
      scheduleKind: 'daily',
      scheduleValue: resolvedClock.formatted,
      summary: `Daily at ${resolvedClock.formatted}`,
    };
  }

  return {
    ok: false,
    error: `Could not understand "${raw}". Try "Every Friday at 3 PM", "Weekdays at 08:30", "Monthly on the 1st at 9am", or "Every 90 minutes".`,
  };
}

export function normalizeRoutineEventSource(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const providerRaw = String(src.provider || 'all').trim().toLowerCase();
  const provider = ['all', 'gmail', 'calendar', 'webhook'].includes(providerRaw) ? providerRaw : 'all';
  return {
    provider,
    query: String(src.query || '').trim().slice(0, 160),
    slot: String(src.slot || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32),
    sourceId: String(src.sourceId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64),
  };
}

export function getPackRoutineRoles(pack = null) {
  const custom = Array.isArray(pack?.workflows?.routineRoles) ? pack.workflows.routineRoles : [];
  if (custom.length > 0) {
    return custom
      .map(r => ({
        id: String(r?.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32),
        label: String(r?.label || r?.id || '').trim().slice(0, 64),
      }))
      .filter(r => r.id && r.label);
  }
  const base = [
    { id: 'coordinator', label: 'Project Coordinator' },
    { id: 'worker', label: 'Focused Worker' },
  ];
  if (pack?.id === 'sbi-po-2027') {
    return [
      ...base,
      { id: 'quant', label: 'Quant Specialist Worker' },
      { id: 'reasoning', label: 'Reasoning Specialist Worker' },
      { id: 'english', label: 'English Specialist Worker' },
      { id: 'synthesizer', label: 'GA / Briefing Synthesizer' },
      { id: 'critic', label: 'Review Critic' },
    ];
  }
  const roles = [...base, { id: 'synthesizer', label: 'Briefing Synthesizer' }, { id: 'critic', label: 'Review & QA Critic' }];
  const seen = new Set(roles.map(r => r.id));
  const slots = Array.isArray(pack?.workspaceSlots) ? pack.workspaceSlots : [];
  for (const s of slots) {
    const slug = String(s?.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const label = String(s?.shortLabel || s?.label || slug).trim().slice(0, 40);
    roles.push({ id: slug, label: `${label} Specialist` });
  }
  return roles;
}

export function getPackRoutineTemplates(pack = null) {
  const templates = pack?.workflows?.routineTemplates;
  return Array.isArray(templates) && templates.length ? templates : ROUTINE_TEMPLATES;
}

export function computeNextRoutineRunMs(routine, nowMs = Date.now()) {
  if (!routine || routine.enabled === false || routine.enabled === 0) return 0;
  const kind = String(routine.scheduleKind || routine.schedule_kind || 'daily').toLowerCase();
  const val = String(routine.scheduleValue || routine.schedule_value || '').trim();
  if (kind === 'webhook' || kind === 'manual' || kind === 'event') return 0;
  if (kind === 'interval') {
    const mins = Math.max(5, Math.min(10080, Number.parseInt(val || '60', 10) || 60));
    return nowMs + mins * 60_000;
  }

  const tzOffsetMin = Number.isFinite(Number(routine.timezoneOffsetMin ?? routine.timezone_offset_min))
    ? Number(routine.timezoneOffsetMin ?? routine.timezone_offset_min)
    : 330;
  const offsetMs = tzOffsetMin * 60_000;
  const localNow = new Date(nowMs + offsetMs);

  if (kind === 'weekly') {
    const parsed = parseWeeklyScheduleValue(val);
    const baseYear = localNow.getUTCFullYear();
    const baseMonth = localNow.getUTCMonth();
    const baseDate = localNow.getUTCDate();
    for (let dayOffset = 0; dayOffset <= 8; dayOffset++) {
      const localTargetUtcMs = Date.UTC(baseYear, baseMonth, baseDate + dayOffset, parsed.hour, parsed.minute, 0, 0);
      const localDay = new Date(localTargetUtcMs).getUTCDay();
      if (!parsed.days.has(localDay)) continue;
      const candidateUtcMs = localTargetUtcMs - offsetMs;
      if (candidateUtcMs > nowMs + 5_000) return candidateUtcMs;
    }
    return 0;
  }

  if (kind === 'monthly') {
    const parsed = parseMonthlyScheduleValue(val);
    const baseYear = localNow.getUTCFullYear();
    const baseMonth = localNow.getUTCMonth();
    for (let monthOffset = 0; monthOffset <= 3; monthOffset++) {
      const probe = new Date(Date.UTC(baseYear, baseMonth + monthOffset, 1));
      const y = probe.getUTCFullYear();
      const m = probe.getUTCMonth();
      const maxDom = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      const dom = Math.min(parsed.dayOfMonth, maxDom);
      const candidateUtcMs = Date.UTC(y, m, dom, parsed.hour, parsed.minute, 0, 0) - offsetMs;
      if (candidateUtcMs > nowMs + 5_000) return candidateUtcMs;
    }
    return 0;
  }

  if (kind === 'cron') {
    const parsed = parseCronExpression(val);
    if (!parsed) return 0;
    const baseYear = localNow.getUTCFullYear();
    const baseMonth = localNow.getUTCMonth();
    const baseDate = localNow.getUTCDate();
    const sortedHours = Array.from(parsed.hour.set).sort((a, b) => a - b);
    const sortedMins = Array.from(parsed.minute.set).sort((a, b) => a - b);
    for (let dayOffset = 0; dayOffset <= 366; dayOffset++) {
      const d = new Date(Date.UTC(baseYear, baseMonth, baseDate + dayOffset, 0, 0, 0, 0));
      const month1 = d.getUTCMonth() + 1;
      if (!parsed.month.set.has(month1)) continue;
      const dom = d.getUTCDate();
      const dow = d.getUTCDay();
      const domOk = parsed.dom.set.has(dom);
      const dowOk = parsed.dow.set.has(dow);
      const dayMatches = (!parsed.dom.any && !parsed.dow.any) ? (domOk || dowOk) : (domOk && dowOk);
      if (!dayMatches) continue;
      for (const h of sortedHours) {
        for (const m of sortedMins) {
          const candidateUtcMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), dom, h, m, 0, 0) - offsetMs;
          if (candidateUtcMs > nowMs + 5_000) return candidateUtcMs;
        }
      }
    }
    return 0;
  }

  // Daily HH:MM in specified timezoneOffsetMin (minutes ahead of UTC, e.g. +330 for IST)
  const match = val.match(/^(\d{1,2}):(\d{2})$/);
  const hour = match ? Math.max(0, Math.min(23, Number.parseInt(match[1], 10))) : 8;
  const minute = match ? Math.max(0, Math.min(59, Number.parseInt(match[2], 10))) : 0;
  const localTargetUtcMs = Date.UTC(
    localNow.getUTCFullYear(),
    localNow.getUTCMonth(),
    localNow.getUTCDate(),
    hour,
    minute,
    0,
    0
  );
  let targetUtcMs = localTargetUtcMs - offsetMs;
  if (targetUtcMs <= nowMs + 5_000) {
    targetUtcMs += 24 * 60 * 60_000;
  }
  return targetUtcMs;
}

export const SPECIALIST_THREAD_ROLES = [
  'quant',
  'reasoning',
  'english',
  'synthesizer',
  'critic',
];

const BUILT_IN_THREAD_ROLES = new Set(['coordinator', 'worker', ...SPECIALIST_THREAD_ROLES]);

export function resolveRoutineTargetRole(rawRole = 'worker', { defaultRole = 'worker', allowSide = false } = {}) {
  const clean = String(rawRole || '').trim().toLowerCase();
  if (allowSide && clean === 'side') return 'side';
  if (BUILT_IN_THREAD_ROLES.has(clean)) return clean;
  if (/^[a-z][a-z0-9_-]{1,31}$/.test(clean) && clean !== 'side') return clean;
  return BUILT_IN_THREAD_ROLES.has(defaultRole) ? defaultRole : 'worker';
}

export function normalizeRoutineRunRecord(raw = {}, nowMs = Date.now()) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const runId = String(src.runId || src.run_id || `rrun_${randomTokenBase64Url(6)}`)
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
  const routineId = String(src.routineId || src.routine_id || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
  const threadId = String(src.threadId || src.thread_id || (routineId ? `routine-${routineId}` : '')).slice(0, 96);
  const targetRole = resolveRoutineTargetRole(src.targetRole || src.target_role || 'worker');
  const rawStatus = String(src.status || 'running').trim().toLowerCase();
  const status = ['running', 'completed', 'failed', 'abstained', 'waiting_approval'].includes(rawStatus)
    ? rawStatus
    : 'running';
  const startedAtMs = Number(src.startedAtMs || src.started_at_ms) || Date.parse(src.startedAt || src.started_at || '') || nowMs;
  const finishedAtMs = Number(src.finishedAtMs || src.finished_at_ms) || Date.parse(src.finishedAt || src.finished_at || '') || 0;
  const durationMs = finishedAtMs > 0 && startedAtMs > 0
    ? Math.max(0, finishedAtMs - startedAtMs)
    : Math.max(0, Number(src.durationMs ?? src.duration_ms ?? 0) || 0);
  let toolCalls = [];
  if (Array.isArray(src.toolCalls)) {
    toolCalls = src.toolCalls;
  } else if (typeof src.toolCallsJson === 'string' && src.toolCallsJson.trim()) {
    try { toolCalls = JSON.parse(src.toolCallsJson); } catch {}
  } else if (typeof src.tool_calls_json === 'string' && src.tool_calls_json.trim()) {
    try { toolCalls = JSON.parse(src.tool_calls_json); } catch {}
  }
  const outputText = String(src.outputText ?? src.output_text ?? '').slice(0, 48_000);
  return {
    runId: runId || `rrun_${nowMs.toString(36)}`,
    routineId,
    threadId,
    targetRole,
    jobId: String(src.jobId || src.job_id || '').slice(0, 80),
    triggerSource: String(src.triggerSource || src.trigger_source || 'schedule').slice(0, 48),
    status,
    startedAt: String(src.startedAt || src.started_at || new Date(startedAtMs).toISOString()),
    startedAtMs,
    finishedAt: finishedAtMs > 0 ? new Date(finishedAtMs).toISOString() : String(src.finishedAt || src.finished_at || ''),
    finishedAtMs,
    durationMs,
    modelUsed: String(src.modelUsed || src.model_used || '').slice(0, 80),
    summary: String(src.summary || outputText.slice(0, 260) || '').replace(/\s+/g, ' ').trim().slice(0, 280),
    outputText,
    toolCalls: Array.isArray(toolCalls) ? toolCalls.slice(0, 32) : [],
    findingsHash: String(src.findingsHash || src.findings_hash || '').slice(0, 80),
    deliveryStatus: String(src.deliveryStatus || src.delivery_status || 'pending').slice(0, 32),
    error: String(src.error || '').slice(0, 400),
  };
}

export function normalizeRoutineRecord(input, nowMs = Date.now(), opts = {}) {
  const id = String(input?.id || `rtn_${randomTokenBase64Url(6)}`)
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 48);
  const allowedKinds = ['daily', 'weekly', 'monthly', 'cron', 'interval', 'webhook', 'event', 'manual'];
  const rawKind = String(input?.scheduleKind || '').toLowerCase();
  const scheduleKind = allowedKinds.includes(rawKind) ? rawKind : 'daily';

  let scheduleValue = '';
  if (scheduleKind === 'interval') {
    scheduleValue = String(Math.max(5, Math.min(10080, Number.parseInt(input?.scheduleValue || '60', 10) || 60)));
  } else if (scheduleKind === 'daily') {
    scheduleValue = /^\d{1,2}:\d{2}$/.test(String(input?.scheduleValue || '')) ? String(input.scheduleValue) : '08:00';
  } else if (scheduleKind === 'weekly') {
    scheduleValue = parseWeeklyScheduleValue(input?.scheduleValue || 'mon@09:00').formatted;
  } else if (scheduleKind === 'monthly') {
    scheduleValue = parseMonthlyScheduleValue(input?.scheduleValue || '1@09:00').formatted;
  } else if (scheduleKind === 'cron') {
    const cron = parseCronExpression(input?.scheduleValue || '');
    scheduleValue = cron ? cron.normalized : '0 9 * * 1-5';
  }

  const enabled = input?.enabled !== false && input?.enabled !== 0;
  const timezoneOffsetMin = Number.isFinite(Number(input?.timezoneOffsetMin))
    ? Math.max(-720, Math.min(840, Math.trunc(Number(input.timezoneOffsetMin))))
    : 330;
  const targetRole = resolveRoutineTargetRole(input?.targetRole, { defaultRole: 'coordinator' });
  const notifyMode = ['always', 'non_empty', 'if_findings', 'never'].includes(
    String(input?.notifyMode || '').toLowerCase()
  )
    ? String(input.notifyMode).toLowerCase()
    : 'always';
  const allowedConnectors = normalizeAllowedConnectors(input?.allowedConnectors);
  const defaultScope = String(opts?.defaultTopicScope || 'General').trim().slice(0, 120) || 'General';
  const eventSource = normalizeRoutineEventSource(input?.eventSource);

  const normalized = {
    id: id || `rtn_${Date.now().toString(36)}`,
    title: String(input?.title || 'Autonomous Routine').trim().slice(0, 120) || 'Autonomous Routine',
    enabled,
    scheduleKind,
    scheduleValue,
    timezoneOffsetMin,
    goalPrompt: String(input?.goalPrompt || '').trim().slice(0, 4000),
    topicScope: String(input?.topicScope || defaultScope).trim().slice(0, 120),
    targetRole,
    allowedConnectors,
    notifyMode,
    eventSource,
    webhookSecret: String(input?.webhookSecret || '').trim().slice(0, 128),
    lastRunAt: String(input?.lastRunAt || ''),
    lastJobId: String(input?.lastJobId || ''),
    lastStatus: String(input?.lastStatus || ''),
    nextRunMs: 0,
    updatedAt: new Date(nowMs).toISOString(),
  };
  normalized.nextRunMs = computeNextRoutineRunMs(normalized, nowMs);
  return normalized;
}

export function shouldDeliverRoutineResult(notifyMode, text, toolCalls = [], opts = {}) {
  const mode = String(notifyMode || 'always').toLowerCase();
  if (mode === 'never') return false;
  const clean = String(text || '').trim();
  // POSDP First-Class Strategic Inaction: honor explicit abstention/deferral signals
  if (/^(?:abstain|defer[_\s-]?wait|no[_\s-]?action[_\s-]?needed)\b\s*:?/i.test(clean)) {
    return false;
  }
  if (opts?.focusState === 'dnd' && mode !== 'always') {
    return false;
  }
  if (Array.isArray(opts?.recentHashes) && opts.findingHash && opts.recentHashes.includes(opts.findingHash)) {
    return false;
  }
  if (mode === 'non_empty') return clean.length > 0;
  if (mode === 'if_findings') {
    if (!clean) return false;
    return (Array.isArray(toolCalls) && toolCalls.length > 0) || clean.length >= 40;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Zero-Dep Web Push VAPID JWT & RFC 8291 (aes128gcm) Payload Encryption
// ---------------------------------------------------------------------------

function rawP1363FromEcPrivateKeyJwk(jwk) {
  return base64UrlToBytes(jwk.d);
}

export async function generateVapidKeyPair() {
  const kp = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const jwk = await globalThis.crypto.subtle.exportKey('jwk', kp.privateKey);
  const rawPub = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', kp.publicKey));
  return {
    publicKey: bytesToBase64Url(rawPub),
    privateKeyJwk: jwk,
    privateKey: bytesToBase64Url(rawP1363FromEcPrivateKeyJwk(jwk)),
  };
}

export async function importVapidPrivateKey(privateKeyB64U, publicKeyB64U) {
  const dBytes = base64UrlToBytes(privateKeyB64U);
  const pubBytes = base64UrlToBytes(publicKeyB64U);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04 || dBytes.length !== 32) {
    throw new Error('Invalid VAPID P-256 keypair format.');
  }
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: bytesToBase64Url(pubBytes.slice(1, 33)),
    y: bytesToBase64Url(pubBytes.slice(33, 65)),
    d: bytesToBase64Url(dBytes),
    ext: true,
  };
  return globalThis.crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
}

export async function buildVapidAuthHeader({
  endpoint,
  subject = 'mailto:study@localhost',
  publicKey,
  privateKey,
  ttlSec = 12 * 60 * 60,
  nowSec = Math.floor(Date.now() / 1000),
}) {
  const parsed = new URL(endpoint);
  const headerB64 = bytesToBase64Url(utf8ToBytes(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claimsB64 = bytesToBase64Url(
    utf8ToBytes(
      JSON.stringify({
        aud: parsed.origin,
        exp: nowSec + Math.min(86_400, Math.max(60, Number(ttlSec || 43_200))),
        sub: String(subject || 'mailto:study@localhost'),
      })
    )
  );
  const unsigned = `${headerB64}.${claimsB64}`;
  const key = await importVapidPrivateKey(privateKey, publicKey);
  const sigBuf = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    utf8ToBytes(unsigned)
  );
  const jwt = `${unsigned}.${bytesToBase64Url(new Uint8Array(sigBuf))}`;
  return `vapid t=${jwt}, k=${publicKey}`;
}

async function hkdfExpand(prkBytes, infoBytes, length) {
  const hmacKey = await globalThis.crypto.subtle.importKey(
    'raw',
    prkBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const input = concatBytes(infoBytes, new Uint8Array([0x01]));
  const out = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', hmacKey, input));
  return out.slice(0, length);
}

async function hkdfExtract(saltBytes, ikmBytes) {
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    saltBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, ikmBytes));
}

export async function encryptWebPushPayload(subscription, payloadInput) {
  const p256dh = subscription?.keys?.p256dh || subscription?.p256dh;
  const auth = subscription?.keys?.auth || subscription?.auth;
  const uaPublicBytes = base64UrlToBytes(p256dh);
  const authSecretBytes = base64UrlToBytes(auth);
  if (uaPublicBytes.length !== 65 || authSecretBytes.length < 12) {
    throw new Error('Invalid push subscription keys.');
  }

  const plaintext =
    typeof payloadInput === 'string'
      ? utf8ToBytes(payloadInput)
      : utf8ToBytes(JSON.stringify(payloadInput ?? {}));

  const asKp = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const asPublicBytes = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', asKp.publicKey));
  const uaPublicKey = await globalThis.crypto.subtle.importKey(
    'raw',
    uaPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const ecdhSecret = new Uint8Array(
    await globalThis.crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaPublicKey },
      asKp.privateKey,
      256
    )
  );

  const salt = new Uint8Array(16);
  globalThis.crypto.getRandomValues(salt);

  // RFC 8291 key schedule
  const prkKey = await hkdfExtract(authSecretBytes, ecdhSecret);
  const keyInfo = concatBytes(utf8ToBytes('WebPush: info\x00'), uaPublicBytes, asPublicBytes);
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);

  const prk = await hkdfExtract(salt, ikm);
  const cek = await hkdfExpand(prk, utf8ToBytes('Content-Encoding: aes128gcm\x00'), 16);
  const nonce = await hkdfExpand(prk, utf8ToBytes('Content-Encoding: nonce\x00'), 12);

  const aesKey = await globalThis.crypto.subtle.importKey(
    'raw',
    cek,
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );
  const paddedRecord = concatBytes(plaintext, new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await globalThis.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce },
      aesKey,
      paddedRecord
    )
  );

  // RFC 8188 header: salt(16) || rs(4 BE) || idlen(1) || keyid(65)
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096, false);
  const header = concatBytes(salt, rs, new Uint8Array([asPublicBytes.length]), asPublicBytes);
  return concatBytes(header, ciphertext);
}

// ---------------------------------------------------------------------------
// HITL Editable Argument Validation & Dashboard Summaries
// ---------------------------------------------------------------------------

export function validateEditedToolArgs(schema, rawArgsOrJson) {
  let parsed = rawArgsOrJson;
  if (typeof rawArgsOrJson === 'string') {
    const trimmed = rawArgsOrJson.trim();
    if (!trimmed) {
      parsed = {};
    } else {
      try {
        parsed = JSON.parse(trimmed);
      } catch (err) {
        return { ok: false, error: `Invalid JSON arguments: ${err?.message || 'parse error'}` };
      }
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Tool arguments must be a JSON object.' };
  }

  const out = { ...parsed };
  const props = schema && typeof schema.properties === 'object' ? schema.properties : {};
  const requiredList = Array.isArray(schema?.required) ? schema.required : [];

  for (const [key, propSchema] of Object.entries(props)) {
    if (!(key in out) || out[key] === undefined) continue;
    const t = String(propSchema?.type || '').toLowerCase();
    const val = out[key];
    if (t === 'number' || t === 'integer') {
      if (typeof val === 'string' && val.trim() !== '') {
        const num = Number(val);
        if (!Number.isFinite(num)) {
          return { ok: false, error: `Field "${key}" must be a valid ${t}.` };
        }
        out[key] = t === 'integer' ? Math.trunc(num) : num;
      } else if (typeof val !== 'number' || !Number.isFinite(val)) {
        return { ok: false, error: `Field "${key}" must be a ${t}.` };
      }
    } else if (t === 'boolean') {
      if (typeof val === 'string') {
        if (val.toLowerCase() === 'true') out[key] = true;
        else if (val.toLowerCase() === 'false') out[key] = false;
        else return { ok: false, error: `Field "${key}" must be true or false.` };
      } else {
        out[key] = Boolean(val);
      }
    }
  }

  for (const reqKey of requiredList) {
    const val = out[reqKey];
    if (val === undefined || val === null || (typeof val === 'string' && !val.trim())) {
      return { ok: false, error: `Required field "${reqKey}" cannot be empty.` };
    }
  }

  return { ok: true, args: out };
}

export function buildEditableToolFields(schema, currentArgs = {}) {
  const props = schema && typeof schema.properties === 'object' ? schema.properties : {};
  const reqSet = new Set(Array.isArray(schema?.required) ? schema.required : []);
  const argObj = currentArgs && typeof currentArgs === 'object' ? currentArgs : {};
  const keys = Array.from(new Set([...Object.keys(props), ...Object.keys(argObj)]));
  return keys.map(name => {
    const def = props[name] && typeof props[name] === 'object' ? props[name] : {};
    const type = String(def.type || (typeof argObj[name] === 'number' ? 'number' : typeof argObj[name] === 'boolean' ? 'boolean' : typeof argObj[name] === 'object' ? 'json' : 'string')).toLowerCase();
    return {
      name,
      type,
      description: String(def.description || ''),
      required: reqSet.has(name),
      enumValues: Array.isArray(def.enum) ? def.enum : null,
      value: name in argObj ? argObj[name] : def.default ?? '',
    };
  });
}

export function summarizeTaskCounts(jobs = [], reminders = [], routines = []) {
  let needsApproval = 0;
  let running = 0;
  let completed = 0;
  for (const j of Array.isArray(jobs) ? jobs : []) {
    const status = String(j?.status || '').toLowerCase();
    if (status === 'waiting_approval' || status === 'paused_browser_takeover' || status === 'paused_resumable') needsApproval++;
    else if (status === 'running' || status === 'queued' || status === 'pending') running++;
    else if (status === 'completed' || status === 'done' || status === 'failed' || status === 'error') completed++;
  }
  const activeReminders = (Array.isArray(reminders) ? reminders : []).filter(
    r => String(r?.status || 'pending') === 'pending'
  ).length;
  const activeRoutines = (Array.isArray(routines) ? routines : []).filter(
    r => r && r.enabled !== false && r.enabled !== 0 && Number(r.nextRunMs || 0) > 0
  ).length;
  return {
    needsApproval,
    running,
    scheduled: activeReminders + activeRoutines,
    completed,
  };
}

// ---------------------------------------------------------------------------
// Least-Privilege Routine Connector Scoping & Rolling Quota Guard
// ---------------------------------------------------------------------------

export const DEFAULT_CONNECTOR_SCOPES = [
  { id: 'kb', label: 'Local Study KB', description: 'Search syllabus packs, Weak Radar & Topic Mastery' },
  { id: 'workspace', label: 'Google Workspace', description: 'Calendar, Gmail, Tasks & Drive notes' },
  { id: 'web', label: 'Web Browser', description: 'Public URL extraction & interactive steps' },
  { id: 'sandbox', label: 'Cloud VM & WASM Sandbox', description: 'Persistent workspace VM files, commands & isolated Python/JS runner' },
  { id: 'coding', label: 'Coding Worktree & LSP', description: 'Isolated git worktree sessions, dev toolchain, LSP diagnostics & PR creation' },
  { id: 'mcp', label: 'MCP Connectors', description: 'Connected external MCP tools' },
];

export function normalizeAllowedConnectors(raw) {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(',').map(s => s.trim())
      : [];
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    const clean = String(item || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_:*.-]/g, '')
      .slice(0, 64);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 16) break;
  }
  return out.includes('*') ? ['*'] : out;
}

export function isToolAllowedByConnectors(toolName = '', allowedConnectors = [], mcpBundle = null) {
  const cleanName = String(toolName || '').trim();
  if (!cleanName) return false;
  const scope = normalizeAllowedConnectors(allowedConnectors);
  if (!scope.length || scope.includes('*')) return true;

  const scopeSet = new Set(scope);
  if (scopeSet.has(cleanName.toLowerCase())) return true;

  if (cleanName.startsWith('ws_')) {
    return scopeSet.has('workspace') || scopeSet.has('workspace:*');
  }
  if (cleanName.startsWith('web_')) {
    return scopeSet.has('web') || scopeSet.has('browser') || scopeSet.has('web:*');
  }
  if (cleanName.startsWith('wasm_') || cleanName.startsWith('vm_')) {
    return scopeSet.has('sandbox') || scopeSet.has('wasm') || scopeSet.has('vm') || scopeSet.has('sandbox:*');
  }
  if (cleanName.startsWith('code_')) {
    return scopeSet.has('coding') || scopeSet.has('code') || scopeSet.has('sandbox') || scopeSet.has('coding:*');
  }
  if (cleanName === 'discover_mcp_tools') {
    if (scopeSet.has('mcp') || scopeSet.has('mcp:*')) return true;
    return scope.some(s => s.startsWith('mcp:'));
  }
  if (cleanName.startsWith('mcp__')) {
    if (scopeSet.has('mcp') || scopeSet.has('mcp:*')) return true;
    const mcpEntry = mcpBundle?.toolLookup?.get?.(cleanName);
    const serverId = String(
      mcpEntry?.connector?.id || mcpEntry?.connectorRow?.id || cleanName.split('__')[1] || ''
    )
      .trim()
      .toLowerCase();
    if (!serverId) return false;
    return scopeSet.has(`mcp:${serverId}`) || scopeSet.has(serverId);
  }
  return scopeSet.has('kb') || scopeSet.has('kb:*');
}

export function filterToolDeclarationsByScope({
  allowedConnectors = [],
  kbDeclarations = [],
  workspaceDeclarations = [],
  webDeclarations = [],
  sandboxDeclarations = [],
  codingDeclarations = [],
  mcpBundle = { declarations: [], toolLookup: new Map() },
} = {}) {
  const scope = normalizeAllowedConnectors(allowedConnectors);
  const unrestricted = !scope.length || scope.includes('*');
  if (unrestricted) {
    return {
      scope,
      unrestricted: true,
      kbDeclarations: Array.isArray(kbDeclarations) ? kbDeclarations : [],
      workspaceDeclarations: Array.isArray(workspaceDeclarations) ? workspaceDeclarations : [],
      webDeclarations: Array.isArray(webDeclarations) ? webDeclarations : [],
      sandboxDeclarations: Array.isArray(sandboxDeclarations) ? sandboxDeclarations : [],
      codingDeclarations: Array.isArray(codingDeclarations) ? codingDeclarations : [],
      mcpBundle: mcpBundle || { declarations: [], toolLookup: new Map() },
      allDeclarations: [
        ...(Array.isArray(kbDeclarations) ? kbDeclarations : []),
        ...(Array.isArray(workspaceDeclarations) ? workspaceDeclarations : []),
        ...(Array.isArray(webDeclarations) ? webDeclarations : []),
        ...(Array.isArray(sandboxDeclarations) ? sandboxDeclarations : []),
        ...(Array.isArray(codingDeclarations) ? codingDeclarations : []),
        ...(Array.isArray(mcpBundle?.declarations) ? mcpBundle.declarations : []),
      ],
    };
  }

  const nextKb = (Array.isArray(kbDeclarations) ? kbDeclarations : []).filter(d =>
    isToolAllowedByConnectors(d?.name, scope, mcpBundle)
  );
  const nextWs = (Array.isArray(workspaceDeclarations) ? workspaceDeclarations : []).filter(d =>
    isToolAllowedByConnectors(d?.name, scope, mcpBundle)
  );
  const nextWeb = (Array.isArray(webDeclarations) ? webDeclarations : []).filter(d =>
    isToolAllowedByConnectors(d?.name, scope, mcpBundle)
  );
  const nextSandbox = (Array.isArray(sandboxDeclarations) ? sandboxDeclarations : []).filter(d =>
    isToolAllowedByConnectors(d?.name, scope, mcpBundle)
  );
  const nextCoding = (Array.isArray(codingDeclarations) ? codingDeclarations : []).filter(d =>
    isToolAllowedByConnectors(d?.name, scope, mcpBundle)
  );
  const nextMcpDecls = (Array.isArray(mcpBundle?.declarations) ? mcpBundle.declarations : []).filter(d =>
    isToolAllowedByConnectors(d?.name, scope, mcpBundle)
  );
  const nextLookup = new Map();
  if (mcpBundle?.toolLookup instanceof Map) {
    for (const [k, v] of mcpBundle.toolLookup.entries()) {
      if (isToolAllowedByConnectors(k, scope, mcpBundle)) {
        nextLookup.set(k, v);
      }
    }
  }

  return {
    scope,
    unrestricted: false,
    kbDeclarations: nextKb,
    workspaceDeclarations: nextWs,
    webDeclarations: nextWeb,
    sandboxDeclarations: nextSandbox,
    codingDeclarations: nextCoding,
    mcpBundle: { declarations: nextMcpDecls, toolLookup: nextLookup },
    allDeclarations: [...nextKb, ...nextWs, ...nextWeb, ...nextSandbox, ...nextCoding, ...nextMcpDecls],
  };
}

export const DEFAULT_QUOTA_POLICY = {
  window5hMs: 5 * 60 * 60 * 1000,
  window24hMs: 24 * 60 * 60 * 1000,
  max5hTotal: 120,
  max24hTotal: 480,
  max5hAutonomous: 30,
  max24hAutonomous: 96,
  softWarnRatio: 0.7,
  throttleRatio: 0.9,
};

export function normalizeQuotaLog(rawEvents = [], nowMs = Date.now(), window24hMs = DEFAULT_QUOTA_POLICY.window24hMs) {
  const cutoff = Number(nowMs) - Math.max(60_000, Number(window24hMs) || DEFAULT_QUOTA_POLICY.window24hMs);
  const arr = Array.isArray(rawEvents) ? rawEvents : [];
  const out = [];
  for (const ev of arr) {
    if (!ev || typeof ev !== 'object') continue;
    const ts = Number(ev.ts || 0);
    if (!Number.isFinite(ts) || ts < cutoff || ts > Number(nowMs) + 60_000) continue;
    const creditKey = String(ev.creditKey || '').trim().slice(0, 96);
    out.push({
      ts: Math.trunc(ts),
      kind: ev.kind === 'autonomous' ? 'autonomous' : 'interactive',
      model: String(ev.model || '').slice(0, 64),
      routineId: String(ev.routineId || '').slice(0, 48),
      role: String(ev.role || '').slice(0, 24),
      ...(creditKey ? { creditKey } : {}),
    });
  }
  out.sort((a, b) => a.ts - b.ts);
  return out.slice(-600);
}

export function recordQuotaEventToLog(rawEvents = [], evt = {}, nowMs = Date.now()) {
  const list = normalizeQuotaLog(rawEvents, nowMs);
  const creditKey = String(evt?.creditKey || '').trim().slice(0, 96);
  if (creditKey && list.some(existing => existing.creditKey === creditKey)) {
    return list;
  }
  list.push({
    ts: Math.trunc(Number(evt?.ts || nowMs)),
    kind: evt?.kind === 'autonomous' ? 'autonomous' : 'interactive',
    model: String(evt?.model || '').slice(0, 64),
    routineId: String(evt?.routineId || '').slice(0, 48),
    role: String(evt?.role || '').slice(0, 24),
    ...(creditKey ? { creditKey } : {}),
  });
  return normalizeQuotaLog(list, nowMs);
}

export function summarizeQuotaUsage(rawEvents = [], policyInput = {}, nowMs = Date.now()) {
  const policy = { ...DEFAULT_QUOTA_POLICY, ...(policyInput || {}) };
  const events = normalizeQuotaLog(rawEvents, nowMs, policy.window24hMs);
  const cut5h = Number(nowMs) - policy.window5hMs;

  let used5hTotal = 0;
  let used5hAutonomous = 0;
  let used24hTotal = events.length;
  let used24hAutonomous = 0;
  let oldest5hTs = 0;

  for (const ev of events) {
    const isAuto = ev.kind === 'autonomous';
    if (isAuto) used24hAutonomous += 1;
    if (ev.ts >= cut5h) {
      used5hTotal += 1;
      if (isAuto) used5hAutonomous += 1;
      if (!oldest5hTs || ev.ts < oldest5hTs) oldest5hTs = ev.ts;
    }
  }

  const pct5hTotal = policy.max5hTotal > 0 ? used5hTotal / policy.max5hTotal : 0;
  const pct24hTotal = policy.max24hTotal > 0 ? used24hTotal / policy.max24hTotal : 0;
  const pct5hAutonomous = policy.max5hAutonomous > 0 ? used5hAutonomous / policy.max5hAutonomous : 0;
  const pct24hAutonomous = policy.max24hAutonomous > 0 ? used24hAutonomous / policy.max24hAutonomous : 0;
  const peakRatio = Math.max(pct5hTotal, pct24hTotal, pct5hAutonomous, pct24hAutonomous);

  const allowAutonomous =
    used5hAutonomous < policy.max5hAutonomous &&
    used24hAutonomous < policy.max24hAutonomous &&
    used5hTotal < policy.max5hTotal &&
    used24hTotal < policy.max24hTotal;

  let tier = 'nominal';
  if (!allowAutonomous || peakRatio >= 1) tier = 'exhausted';
  else if (peakRatio >= policy.throttleRatio) tier = 'throttled';
  else if (peakRatio >= policy.softWarnRatio) tier = 'conserving';

  return {
    used5hTotal,
    used5hAutonomous,
    used5hInteractive: Math.max(0, used5hTotal - used5hAutonomous),
    used24hTotal,
    used24hAutonomous,
    used24hInteractive: Math.max(0, used24hTotal - used24hAutonomous),
    max5hTotal: policy.max5hTotal,
    max24hTotal: policy.max24hTotal,
    max5hAutonomous: policy.max5hAutonomous,
    max24hAutonomous: policy.max24hAutonomous,
    pct5hTotal: Math.min(1, Number(pct5hTotal.toFixed(3))),
    pct5hAutonomous: Math.min(1, Number(pct5hAutonomous.toFixed(3))),
    pct24hTotal: Math.min(1, Number(pct24hTotal.toFixed(3))),
    pct24hAutonomous: Math.min(1, Number(pct24hAutonomous.toFixed(3))),
    allowAutonomous,
    tier,
    nextReset5hMs: oldest5hTs ? oldest5hTs + policy.window5hMs : 0,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

const THINKING_RANK = { LOW: 1, MEDIUM: 2, HIGH: 3, XHIGH: 4 };

export function resolveQuotaAdaptiveThinking(
  requestedLevel = 'HIGH',
  quotaSummary = null,
  { isAutonomous = false } = {}
) {
  const cleanReq = ['LOW', 'MEDIUM', 'HIGH', 'XHIGH'].includes(String(requestedLevel || '').toUpperCase())
    ? String(requestedLevel).toUpperCase()
    : 'HIGH';
  if (!quotaSummary || typeof quotaSummary !== 'object') {
    return { effectiveRequestedLevel: cleanReq, throttled: false, reason: '' };
  }

  let capLevel = 'XHIGH';
  let reason = '';
  const autoPressure = Math.max(Number(quotaSummary.pct5hAutonomous || 0), Number(quotaSummary.pct24hAutonomous || 0));
  const totalPressure = Math.max(Number(quotaSummary.pct5hTotal || 0), Number(quotaSummary.pct24hTotal || 0));

  if (isAutonomous) {
    if (autoPressure >= 0.9 || totalPressure >= 0.9) {
      capLevel = 'LOW';
      reason = 'Autonomous quota conservation (>=90%): stepped reasoning down to LOW.';
    } else if (autoPressure >= 0.7 || totalPressure >= 0.7) {
      capLevel = 'MEDIUM';
      reason = 'Autonomous quota conservation (>=70%): stepped reasoning down to MEDIUM.';
    }
  } else if (totalPressure >= 0.9) {
    capLevel = 'MEDIUM';
    reason = 'Rolling quota conservation (>=90%): stepped reasoning down to MEDIUM.';
  }

  if (THINKING_RANK[cleanReq] > THINKING_RANK[capLevel]) {
    return { effectiveRequestedLevel: capLevel, throttled: true, reason };
  }
  return { effectiveRequestedLevel: cleanReq, throttled: false, reason: '' };
}

// ---------------------------------------------------------------------------
// P2: Asynchronous Outbox & Deliverables Queue (The 5th Always-On Primitive)
// ---------------------------------------------------------------------------

export const DEFAULT_OUTBOX_LIMIT = 50;

export function normalizeOutboxItem(raw = {}, nowIso = new Date().toISOString()) {
  const cleanId = String(raw?.id || '').trim() ||
    `ob_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const validKinds = ['brief', 'routine', 'synthesize', 'approval', 'followup', 'study', 'remediation', 'browser_takeover'];
  const kind = validKinds.includes(String(raw?.kind || '').toLowerCase())
    ? String(raw.kind).toLowerCase()
    : 'study';
  const validStatus = ['unread', 'read', 'dismissed'];
  const status = validStatus.includes(String(raw?.status || '').toLowerCase())
    ? String(raw.status).toLowerCase()
    : 'unread';
  const validPriorities = ['urgent', 'normal', 'low'];
  const priority = validPriorities.includes(String(raw?.priority || '').toLowerCase())
    ? String(raw.priority).toLowerCase()
    : 'normal';

  const rawArtifacts = Array.isArray(raw?.artifacts) ? raw.artifacts : [];
  const artifacts = rawArtifacts.slice(0, 6).map(a => {
    const id = String(a?.id || '').trim().slice(0, 64);
    const title = String(a?.title || (id ? 'Deliverable Artifact' : '')).trim().slice(0, 120);
    const type = String(a?.type || 'markdown').slice(0, 32);
    const content = typeof a?.content === 'string' && a.content ? a.content.slice(0, 48_000) : '';
    const artifactKey = String(a?.artifactKey || '').trim().slice(0, 64);
    const version = Number.isFinite(Number(a?.version)) && Number(a.version) >= 1 ? Math.trunc(Number(a.version)) : 0;
    const out = { id, title, type };
    if (content) out.content = content;
    if (artifactKey) out.artifactKey = artifactKey;
    if (version > 0) out.version = version;
    return out;
  }).filter(a => Boolean(a.id || a.title));

  return {
    id: cleanId.slice(0, 64),
    kind,
    title: String(raw?.title || 'Study Deliverable').slice(0, 140),
    summary: String(raw?.summary || '').slice(0, 480),
    threadId: String(raw?.threadId || '').slice(0, 80),
    jobId: String(raw?.jobId || '').slice(0, 64),
    routineId: String(raw?.routineId || '').slice(0, 48),
    sessionId: String(raw?.sessionId || rawArtifacts[0]?.sessionId || '').slice(0, 80),
    runId: String(raw?.runId || rawArtifacts[0]?.runId || '').slice(0, 80),
    url: String(raw?.url || rawArtifacts[0]?.url || '').slice(0, 320),
    contentPreview: String(raw?.contentPreview || raw?.text || '').slice(0, 2400),
    artifacts,
    status,
    priority,
    createdAt: String(raw?.createdAt || nowIso),
    readAt: raw?.readAt ? String(raw.readAt) : (status === 'read' ? nowIso : null),
  };
}

export function filterActiveOutboxItems(items = [], statusFilter = 'active') {
  const list = (Array.isArray(items) ? items : []).map(i => normalizeOutboxItem(i));
  if (statusFilter === 'unread') {
    return list.filter(i => i.status === 'unread');
  }
  if (statusFilter === 'read') {
    return list.filter(i => i.status === 'read');
  }
  if (statusFilter === 'dismissed') {
    return list.filter(i => i.status === 'dismissed');
  }
  // 'active' means not dismissed (unread or read)
  return list.filter(i => i.status !== 'dismissed');
}

export function buildOutboxDigestSummary(items = []) {
  const unread = filterActiveOutboxItems(items, 'unread');
  if (!unread.length) {
    return { count: 0, text: 'No pending deliverables.', titles: [] };
  }
  const titles = unread.slice(0, 3).map(i => i.title);
  const headline = unread.length === 1
    ? `1 new study deliverable: "${titles[0]}"`
    : `${unread.length} new study deliverables (${titles.slice(0, 2).join(', ')}${unread.length > 2 ? '…' : ''})`;
  return {
    count: unread.length,
    text: headline,
    titles,
  };
}

// ---------------------------------------------------------------------------
// P2: Event Inbox & Proactive Agent Follow-Up Timer Engine
// ---------------------------------------------------------------------------

export const DEFAULT_FOLLOWUP_DELAY_MIN = 60;
export const MAX_FOLLOWUP_DELAY_MIN = 7 * 24 * 60; // 7 days

export function normalizeFollowupItem(raw = {}, nowMs = Date.now()) {
  const cleanId = String(raw?.id || '').trim() ||
    `fu_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const delayMin = Math.max(1, Math.min(MAX_FOLLOWUP_DELAY_MIN, Number(raw?.delayMinutes || DEFAULT_FOLLOWUP_DELAY_MIN)));
  const dueAtMs = Number.isFinite(Number(raw?.dueAtMs)) && Number(raw.dueAtMs) > 0
    ? Math.trunc(Number(raw.dueAtMs))
    : nowMs + delayMin * 60_000;
  const validStatus = ['pending', 'running', 'completed', 'cancelled'];
  const status = validStatus.includes(String(raw?.status || '').toLowerCase())
    ? String(raw.status).toLowerCase()
    : 'pending';

  return {
    id: cleanId.slice(0, 64),
    threadId: String(raw?.threadId || 'thread-coordinator').slice(0, 80),
    targetRole: String(raw?.targetRole || 'coordinator').slice(0, 24),
    dueAtMs,
    prompt: String(raw?.prompt || '').trim().slice(0, 2000),
    reason: String(raw?.reason || 'Scheduled proactive check-in').slice(0, 200),
    status,
    createdAt: String(raw?.createdAt || new Date(nowMs).toISOString()),
  };
}

export function isFollowupDue(followup, nowMs = Date.now()) {
  if (!followup || typeof followup !== 'object') return false;
  return followup.status === 'pending' && Number(followup.dueAtMs || 0) <= nowMs;
}

// ---------------------------------------------------------------------------
// P2: Opt-In Local Companion Node Bridge (18-Hour Time-Bounded Authorization Lease)
// ---------------------------------------------------------------------------

export const LOCAL_NODE_DEFAULT_LEASE_MS = 18 * 60 * 60 * 1000; // 18 hours (Claude Duet GA specification)
export const LOCAL_NODE_ALLOWED_PLATFORMS = ['darwin', 'linux', 'win32'];
export const LOCAL_NODE_COMMAND_ALLOWLIST = new Set([
  'git', 'npm', 'node', 'ls', 'pwd', 'cat', 'echo', 'grep', 'mkdir', 'touch', 'head', 'tail', 'stat'
]);

const DANGEROUS_COMMAND_PATTERNS = [
  /\brm\s+-[rf]{1,2}\s+[/~]/i,
  /\bcurl\b.{0,60}\|\s*(?:bash|sh|zsh)/i,
  /\bwget\b.{0,60}\|\s*(?:bash|sh|zsh)/i,
  /:()\{\s*:\|:&\s*\};:/, // fork bomb
  /\bdd\s+if=.*of=\/dev\/(?:sd|hd|nvme)/i,
  /\bmkfs\b/i,
  /\bchmod\s+-[R\s]*777\s+[/~]/i,
];

export function createLocalNodeLease({
  nodeId = '',
  nodeName = 'My Mac',
  platform = 'darwin',
  capabilities = ['fs_read', 'terminal_exec'],
  nowMs = Date.now(),
  leaseMs = LOCAL_NODE_DEFAULT_LEASE_MS,
} = {}) {
  const cleanId = String(nodeId || '').trim() || `node_${randomTokenBase64Url(8).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12)}`;
  const cleanPlatform = LOCAL_NODE_ALLOWED_PLATFORMS.includes(String(platform || '').toLowerCase())
    ? String(platform).toLowerCase()
    : 'darwin';
  const cleanCapabilities = Array.isArray(capabilities)
    ? capabilities.map(c => String(c).trim()).filter(Boolean).slice(0, 8)
    : ['fs_read', 'terminal_exec'];

  return {
    nodeId: cleanId.slice(0, 48),
    nodeName: String(nodeName || 'Companion Node').trim().slice(0, 64),
    platform: cleanPlatform,
    status: 'active',
    capabilities: cleanCapabilities,
    leaseExpiresAtMs: nowMs + Math.max(60_000, Number(leaseMs) || LOCAL_NODE_DEFAULT_LEASE_MS),
    pairedAt: new Date(nowMs).toISOString(),
    lastHeartbeatAt: new Date(nowMs).toISOString(),
    leaseDurationMs: leaseMs,
  };
}

export function evaluateLocalNodeLease(nodeState, nowMs = Date.now()) {
  if (!nodeState || typeof nodeState !== 'object' || !nodeState.nodeId) {
    return { valid: false, status: 'unpaired', remainingMs: 0, reason: 'No companion node paired.' };
  }
  if (nodeState.status === 'revoked') {
    return { valid: false, status: 'revoked', remainingMs: 0, reason: 'Local companion node lease was revoked.' };
  }
  const exp = Number(nodeState.leaseExpiresAtMs || 0);
  if (nowMs >= exp) {
    return {
      valid: false,
      status: 'lease_expired',
      remainingMs: 0,
      reason: '18-hour companion node lease expired. Re-confirmation required.',
    };
  }
  return {
    valid: true,
    status: 'active',
    remainingMs: exp - nowMs,
    reason: '',
  };
}

export function validateLocalNodeCommand(commandInput = '', { allowDangerous = false } = {}) {
  const cmd = String(commandInput || '').trim();
  if (!cmd) return { safe: false, allowed: false, binary: '', requiresApproval: true, reason: 'Command cannot be empty.' };

  for (const pat of DANGEROUS_COMMAND_PATTERNS) {
    if (pat.test(cmd)) {
      return {
        safe: false,
        allowed: false,
        binary: cmd.split(/\s+/)[0] || '',
        requiresApproval: true,
        isDangerous: true,
        reason: 'Detected destructive command pattern.',
      };
    }
  }

  const parts = cmd.split(/\s+/);
  const binary = parts[0]?.replace(/^.*[/\\]/, '').toLowerCase() || '';

  if (!LOCAL_NODE_COMMAND_ALLOWLIST.has(binary)) {
    return {
      safe: false,
      allowed: false,
      binary,
      requiresApproval: true,
      reason: `Command binary "${binary}" is outside default companion allowlist. Human confirmation required.`,
    };
  }

  return {
    safe: true,
    allowed: true,
    binary,
    requiresApproval: false,
    reason: 'Approved command in allowlist.',
  };
}

// ---------------------------------------------------------------------------
// Scoped Web Push Action Tokens & Approval Notification Payloads
// ---------------------------------------------------------------------------

export const DEFAULT_PUSH_ACTION_TTL_MS = 15 * 60 * 1000;

export async function createPushActionToken(
  payload = {},
  secretInput,
  ttlMs = DEFAULT_PUSH_ACTION_TTL_MS,
  nowMs = Date.now()
) {
  const jobId = String(payload?.jobId || '').trim().slice(0, 80);
  if (!jobId) throw new Error('Push action token requires jobId.');
  const body = {
    kind: 'push_action',
    jti: String(payload?.jti || randomTokenBase64Url(16)).slice(0, 64),
    jobId,
    approvalId: String(payload?.approvalId || '').trim().slice(0, 80),
    runId: String(payload?.runId || '').trim().slice(0, 80),
    threadId: String(payload?.threadId || '').trim().slice(0, 80),
    iat: Number(nowMs),
    exp: Number(nowMs) + Math.max(30_000, Number(ttlMs || DEFAULT_PUSH_ACTION_TTL_MS)),
  };
  const encodedPayload = bytesToBase64Url(utf8ToBytes(JSON.stringify(body)));
  const key = await importHmacKey(secretInput);
  const sig = await globalThis.crypto.subtle.sign('HMAC', key, utf8ToBytes(encodedPayload));
  return `${encodedPayload}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

export async function verifyPushActionToken(
  token,
  secretInput,
  { expectedJobId = '', expectedApprovalId = '', nowMs = Date.now() } = {}
) {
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
    const valid = await globalThis.crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes,
      utf8ToBytes(encodedPayload)
    );
    if (!valid) return { ok: false, reason: 'invalid_signature' };
    const parsed = JSON.parse(bytesToUtf8(base64UrlToBytes(encodedPayload)));
    if (!parsed || typeof parsed !== 'object' || parsed.kind !== 'push_action' || !parsed.jti || !parsed.jobId) {
      return { ok: false, reason: 'invalid_payload' };
    }
    if (!Number.isFinite(parsed.exp) || parsed.exp <= Number(nowMs)) {
      return { ok: false, reason: 'expired' };
    }
    const cleanExpJob = String(expectedJobId || '').trim();
    if (cleanExpJob && parsed.jobId !== cleanExpJob) {
      return { ok: false, reason: 'job_mismatch' };
    }
    const cleanExpAppr = String(expectedApprovalId || '').trim();
    if (cleanExpAppr && String(parsed.approvalId || '').trim() !== cleanExpAppr) {
      return { ok: false, reason: 'approval_mismatch' };
    }
    return { ok: true, payload: parsed };
  } catch {
    return { ok: false, reason: 'invalid_token' };
  }
}

export function doesApprovalRequireInput(pendingAction = null, approval = null) {
  const act = pendingAction && typeof pendingAction === 'object' ? pendingAction : {};
  const appr = approval && typeof approval === 'object' ? approval : {};
  const kind = String(act.kind || '').toLowerCase();
  const cat = String(act.category || '').toLowerCase();
  if (kind === 'browser_takeover' || kind === 'sandbox_browser_exec' || kind === 'credential_injection' || cat === 'credential_injection') return true;
  if (cat === 'sandbox' || act.isClientSandbox === true) return true;
  if (act.dlpWarning || act.hardBlocked || act.tainted === true || act.requiresPasskey === true || act.requiresInput === true || appr.requiresInput === true) return true;
  const reqFields = Array.isArray(act.inputSchema?.required) ? act.inputSchema.required : [];
  if (reqFields.length > 0) {
    const args = act.args && typeof act.args === 'object' ? act.args : {};
    for (const field of reqFields) {
      const val = args[field];
      if (val === undefined || val === null || val === '') {
        return true;
      }
    }
  }
  return false;
}

export function buildApprovalPushPayload({
  title = 'Approval Needed',
  body = 'Review pending write action.',
  jobId = '',
  approvalId = '',
  runId = '',
  threadId = '',
  toolName = '',
  summary = '',
  pendingToolAction = null,
  approval = null,
  actionToken = '',
  resolveUrl = '',
  defaultUrl = '',
} = {}) {
  const act = pendingToolAction && typeof pendingToolAction === 'object' ? pendingToolAction : {};
  const cleanJobId = String(jobId || act.jobId || '').trim().slice(0, 80);
  const cleanApprovalId = String(approvalId || act.approvalId || '').trim().slice(0, 80);
  const cleanThreadId = String(threadId || '').trim().slice(0, 80);
  const cleanRunId = String(runId || act.runId || '').trim().slice(0, 80);
  const cleanToolName = String(toolName || act.rawToolName || act.toolName || '').trim().slice(0, 120);
  const requiresInput = doesApprovalRequireInput(act, approval);
  const focusKey = cleanApprovalId || cleanJobId;
  const fallbackUrl =
    defaultUrl ||
    (focusKey
      ? `/?mode=home&focusApproval=${encodeURIComponent(focusKey)}${cleanThreadId ? `&thread=${encodeURIComponent(cleanThreadId)}` : ''}`
      : '/?mode=home');

  return {
    title: String(title || 'Approval Needed').slice(0, 140),
    body: String(body || summary || act.summary || 'Review pending write action.').slice(0, 400),
    kind: 'worker_waiting',
    threadId: cleanThreadId,
    jobId: cleanJobId,
    approvalId: cleanApprovalId,
    runId: cleanRunId,
    toolName: cleanToolName,
    requiresInput,
    url: fallbackUrl,
    resolveUrl: resolveUrl || (cleanJobId ? `/api/project/jobs/${encodeURIComponent(cleanJobId)}/resolve-tool` : ''),
    ...(actionToken ? { actionToken: String(actionToken) } : {}),
    actions: cleanJobId
      ? [
          { action: 'approve', title: requiresInput ? 'Review & Approve' : 'Approve' },
          { action: 'deny', title: 'Deny' },
        ]
      : [],
  };
}
