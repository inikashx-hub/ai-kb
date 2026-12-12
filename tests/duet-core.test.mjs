import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  SESSION_COOKIE_NAME,
  base64UrlToBytes,
  buildEditableToolFields,
  buildVapidAuthHeader,
  bytesToBase64,
  bytesToBase64Url,
  computeNextRoutineRunMs,
  concatBytes,
  createSignedSessionToken,
  encryptWebPushPayload,
  formatSessionCookieHeader,
  generateVapidKeyPair,
  hashPasscode,
  normalizeRoutineRecord,
  parseCookieHeader,
  sha256Bytes,
  shouldDeliverRoutineResult,
  summarizeTaskCounts,
  utf8ToBytes,
  validateEditedToolArgs,
  verifyCookieRequestOrigin,
  verifyPasscodeHash,
  verifyPasskeyAssertionResponse,
  verifyPasskeyRegistrationResponse,
  verifySignedSessionToken,
} from '../web/lib/duet-core.mjs';

function encodeCborSimple(val) {
  if (typeof val === 'number' && val >= 0) {
    if (val < 24) return Uint8Array.of(val);
    if (val < 256) return Uint8Array.of(24, val);
    return Uint8Array.of(25, val >> 8, val & 0xff);
  }
  if (typeof val === 'number' && val < 0) {
    const enc = -1 - val;
    if (enc < 24) return Uint8Array.of(0x20 | enc);
    return Uint8Array.of(0x20 | 24, enc);
  }
  if (val instanceof Uint8Array) {
    const hdr =
      val.length < 24
        ? Uint8Array.of(0x40 | val.length)
        : val.length < 256
        ? Uint8Array.of(0x40 | 24, val.length)
        : Uint8Array.of(0x40 | 25, val.length >> 8, val.length & 0xff);
    return concatBytes(hdr, val);
  }
  if (typeof val === 'string') {
    const bytes = utf8ToBytes(val);
    const hdr =
      bytes.length < 24
        ? Uint8Array.of(0x60 | bytes.length)
        : Uint8Array.of(0x60 | 24, bytes.length);
    return concatBytes(hdr, bytes);
  }
  if (val && typeof val === 'object') {
    const entries = val instanceof Map ? Array.from(val.entries()) : Object.entries(val);
    const hdr =
      entries.length < 24
        ? Uint8Array.of(0xa0 | entries.length)
        : Uint8Array.of(0xa0 | 24, entries.length);
    const chunks = [hdr];
    for (const [k, v] of entries) {
      chunks.push(encodeCborSimple(k));
      chunks.push(encodeCborSimple(v));
    }
    return concatBytes(...chunks);
  }
  throw new Error('Unsupported test CBOR value');
}

function p1363ToDerEcdsa(sigBytes) {
  const r = sigBytes.slice(0, 32);
  const s = sigBytes.slice(32, 64);
  const encInt = b => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    const t = b.slice(i);
    const body = t[0] >= 0x80 ? concatBytes(Uint8Array.of(0), t) : t;
    return concatBytes(Uint8Array.of(0x02, body.length), body);
  };
  const rDer = encInt(r);
  const sDer = encInt(s);
  return concatBytes(Uint8Array.of(0x30, rDer.length + sDer.length), rDer, sDer);
}

test('signed session tokens verify, detect tampering, and expire cleanly', async () => {
  const secret = 'super-secret-signing-key-for-tests';
  const now = 1_700_000_000_000;
  const token = await createSignedSessionToken(
    { sid: 'sess_1', sub: 'owner', method: 'passkey', label: 'MacBook' },
    secret,
    60_000,
    now
  );
  const ok = await verifySignedSessionToken(token, secret, now + 1_000);
  assert.equal(ok.ok, true);
  assert.equal(ok.payload.sid, 'sess_1');
  assert.equal(ok.payload.method, 'passkey');

  const tampered = token.slice(0, -3) + 'abc';
  const bad = await verifySignedSessionToken(tampered, secret, now + 1_000);
  assert.equal(bad.ok, false);

  const expired = await verifySignedSessionToken(token, secret, now + 120_000);
  assert.equal(expired.ok, false);
  assert.equal(expired.reason, 'expired');
});

test('cookie formatting, parsing, and origin verification honor iframe security', () => {
  const hdr = formatSessionCookieHeader('tok+1/2=3', { maxAgeSec: 3600, isSecure: true });
  assert.match(hdr, /^ai_kb_session=/);
  assert.match(hdr, /HttpOnly/);
  assert.match(hdr, /SameSite=None/);
  assert.match(hdr, /Secure/);
  assert.match(hdr, /Partitioned/);

  const parsed = parseCookieHeader(`${SESSION_COOKIE_NAME}=tok%2B1%2F2%3D3; theme=dark`);
  assert.equal(parsed[SESSION_COOKIE_NAME], 'tok+1/2=3');
  assert.equal(parsed.theme, 'dark');

  assert.equal(
    verifyCookieRequestOrigin({ origin: 'http://localhost:3000', host: 'localhost:3000' }).ok,
    true
  );
  assert.equal(
    verifyCookieRequestOrigin(
      { origin: 'https://evil.example', host: 'localhost:3000' },
      ['https://allowed.example']
    ).ok,
    false
  );
});

test('PBKDF2 passcode hash verifies right passcode and rejects wrong one', async () => {
  const hash = await hashPasscode('study-secret-2027', 20_000);
  assert.equal(await verifyPasscodeHash('study-secret-2027', hash), true);
  assert.equal(await verifyPasscodeHash('wrong-secret', hash), false);
});

test('WebAuthn passkey registration and assertion cryptographic verification succeed', async () => {
  const kp = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const rawPub = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', kp.publicKey));
  const x = rawPub.slice(1, 33);
  const y = rawPub.slice(33, 65);
  const coseMap = new Map([
    [1, 2],
    [3, -7],
    [-1, 1],
    [-2, x],
    [-3, y],
  ]);
  const coseBytes = encodeCborSimple(coseMap);
  const rpId = 'localhost';
  const rpIdHash = await sha256Bytes(rpId);
  const credId = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
  const authDataReg = concatBytes(
    rpIdHash,
    Uint8Array.of(0x41), // UP + AT
    Uint8Array.of(0, 0, 0, 1),
    new Uint8Array(16), // AAGUID
    Uint8Array.of(0, credId.length),
    credId,
    coseBytes
  );
  const attObj = encodeCborSimple({ fmt: 'none', attStmt: {}, authData: authDataReg });
  const regChallenge = 'challenge-reg-123';
  const regClientData = bytesToBase64Url(
    utf8ToBytes(
      JSON.stringify({
        type: 'webauthn.create',
        challenge: regChallenge,
        origin: 'http://localhost:3000',
      })
    )
  );

  const reg = await verifyPasskeyRegistrationResponse({
    clientDataJSONB64U: regClientData,
    attestationObjectB64U: bytesToBase64Url(attObj),
    expectedChallenge: regChallenge,
    expectedOrigins: ['http://localhost:3000'],
    expectedRpIds: ['localhost'],
  });
  assert.equal(reg.ok, true);
  assert.equal(reg.credentialId, bytesToBase64Url(credId));
  assert.equal(reg.algorithm, -7);

  // Now perform assertion
  const assertChallenge = 'challenge-assert-456';
  const assertClientDataBytes = utf8ToBytes(
    JSON.stringify({
      type: 'webauthn.get',
      challenge: assertChallenge,
      origin: 'http://localhost:3000',
    })
  );
  const authDataAssert = concatBytes(
    rpIdHash,
    Uint8Array.of(0x01), // UP
    Uint8Array.of(0, 0, 0, 2) // signCount = 2
  );
  const signedBytes = concatBytes(authDataAssert, await sha256Bytes(assertClientDataBytes));
  const rawSig = new Uint8Array(
    await globalThis.crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      kp.privateKey,
      signedBytes
    )
  );
  const derSig = p1363ToDerEcdsa(rawSig);

  const asserted = await verifyPasskeyAssertionResponse({
    clientDataJSONB64U: bytesToBase64Url(assertClientDataBytes),
    authenticatorDataB64U: bytesToBase64Url(authDataAssert),
    signatureB64U: bytesToBase64Url(derSig),
    expectedChallenge: assertChallenge,
    expectedOrigins: ['http://localhost:3000'],
    expectedRpIds: ['localhost'],
    publicKeySpki: reg.publicKeySpki,
    algorithm: reg.algorithm,
    previousSignCount: 1,
  });
  assert.equal(asserted.ok, true);
  assert.equal(asserted.signCount, 2);

  // Reject replay with stale signCount
  const replay = await verifyPasskeyAssertionResponse({
    clientDataJSONB64U: bytesToBase64Url(assertClientDataBytes),
    authenticatorDataB64U: bytesToBase64Url(authDataAssert),
    signatureB64U: bytesToBase64Url(derSig),
    expectedChallenge: assertChallenge,
    expectedOrigins: ['http://localhost:3000'],
    expectedRpIds: ['localhost'],
    publicKeySpki: reg.publicKeySpki,
    algorithm: reg.algorithm,
    previousSignCount: 2,
  });
  assert.equal(replay.ok, false);
});

test('routine scheduler computes daily IST/UTC and interval runs + notify modes accurately', () => {
  // 2026-06-01T01:00:00.000Z = 06:30 IST (+330m)
  const nowMs = Date.UTC(2026, 5, 1, 1, 0, 0, 0);
  const dailyToday = normalizeRoutineRecord(
    {
      id: 'rtn_1',
      title: 'Morning Brief',
      scheduleKind: 'daily',
      scheduleValue: '07:30',
      timezoneOffsetMin: 330,
      goalPrompt: 'Summarize',
    },
    nowMs
  );
  // 07:30 IST = 02:00 UTC -> +1 hour from nowMs
  assert.equal(dailyToday.nextRunMs, Date.UTC(2026, 5, 1, 2, 0, 0, 0));

  const dailyTomorrow = computeNextRoutineRunMs(
    { enabled: true, scheduleKind: 'daily', scheduleValue: '06:00', timezoneOffsetMin: 330 },
    nowMs
  );
  assert.equal(dailyTomorrow, Date.UTC(2026, 5, 2, 0, 30, 0, 0));

  const intervalNext = computeNextRoutineRunMs(
    { enabled: true, scheduleKind: 'interval', scheduleValue: '15' },
    nowMs
  );
  assert.equal(intervalNext, nowMs + 15 * 60_000);

  assert.equal(shouldDeliverRoutineResult('never', 'hello', []), false);
  assert.equal(shouldDeliverRoutineResult('if_findings', 'NO_ACTION_NEEDED', []), false);
  assert.equal(
    shouldDeliverRoutineResult('if_findings', 'Short', [{ name: 'calendar_list' }]),
    true
  );
});

test('VAPID JWT and RFC 8291 Web Push encryption produce valid push headers and decryptable aes128gcm', async () => {
  const vapid = await generateVapidKeyPair();
  const header = await buildVapidAuthHeader({
    endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-123',
    subject: 'mailto:study@localhost',
    publicKey: vapid.publicKey,
    privateKey: vapid.privateKey,
  });
  assert.match(header, /^vapid t=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+, k=/);

  // Simulate user-agent ECDH keypair + auth secret
  const uaKp = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const uaJwk = uaKp.privateKey.export({ format: 'jwk' });
  const uaPubRaw = concatBytes(
    Uint8Array.of(0x04),
    base64UrlToBytes(uaJwk.x),
    base64UrlToBytes(uaJwk.y)
  );
  const authSecret = crypto.randomBytes(16);

  const encrypted = await encryptWebPushPayload(
    {
      keys: {
        p256dh: bytesToBase64Url(uaPubRaw),
        auth: bytesToBase64Url(authSecret),
      },
    },
    { title: 'SBI PO Check-in', body: 'Time for Quant drill' }
  );

  // Decrypt RFC 8291 aes128gcm packet independently with Node crypto
  const salt = encrypted.slice(0, 16);
  const idLen = encrypted[20];
  const asPubRaw = encrypted.slice(21, 21 + idLen);
  const cipherAndTag = encrypted.slice(21 + idLen);

  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(base64UrlToBytes(uaJwk.d));
  const shared = ecdh.computeSecret(asPubRaw);

  const prkKey = crypto.createHmac('sha256', authSecret).update(shared).digest();
  const info = concatBytes(utf8ToBytes('WebPush: info\x00'), uaPubRaw, asPubRaw, Uint8Array.of(1));
  const ikm = crypto.createHmac('sha256', prkKey).update(info).digest();
  const prk = crypto.createHmac('sha256', salt).update(ikm).digest();
  const cek = crypto
    .createHmac('sha256', prk)
    .update(concatBytes(utf8ToBytes('Content-Encoding: aes128gcm\x00'), Uint8Array.of(1)))
    .digest()
    .subarray(0, 16);
  const nonce = crypto
    .createHmac('sha256', prk)
    .update(concatBytes(utf8ToBytes('Content-Encoding: nonce\x00'), Uint8Array.of(1)))
    .digest()
    .subarray(0, 12);

  const tag = cipherAndTag.subarray(cipherAndTag.length - 16);
  const encBody = cipherAndTag.subarray(0, cipherAndTag.length - 16);
  const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encBody), decipher.final()]);
  assert.equal(decrypted[decrypted.length - 1], 0x02);
  const parsedMsg = JSON.parse(decrypted.subarray(0, decrypted.length - 1).toString('utf8'));
  assert.equal(parsedMsg.title, 'SBI PO Check-in');
});

test('HITL editable argument validation and task counter summaries handle edge cases', () => {
  const schema = {
    type: 'object',
    required: ['title', 'limit'],
    properties: {
      title: { type: 'string', description: 'Event title' },
      limit: { type: 'integer', description: 'Duration mins' },
      notify: { type: 'boolean' },
    },
  };
  const valid = validateEditedToolArgs(schema, { title: 'Quant Mock', limit: '45', notify: 'true' });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.args, { title: 'Quant Mock', limit: 45, notify: true });

  const missingReq = validateEditedToolArgs(schema, '{"title":"","limit":10}');
  assert.equal(missingReq.ok, false);

  const fields = buildEditableToolFields(schema, { title: 'Quant Mock', limit: 45 });
  assert.equal(fields.length, 3);
  assert.equal(fields[0].required, true);

  const counts = summarizeTaskCounts(
    [{ status: 'waiting_approval' }, { status: 'running' }, { status: 'completed' }],
    [{ status: 'pending' }, { status: 'sent' }],
    [{ enabled: true, nextRunMs: 999999 }]
  );
  assert.deepEqual(counts, { needsApproval: 1, running: 1, scheduled: 2, completed: 1 });
  void bytesToBase64;
});
