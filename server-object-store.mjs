import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function sanitizeSegment(raw = '', fallback = 'item') {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._/-]/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^\/+|\/+$/g, '');
  return clean || fallback;
}

export function createTenantObjectStore({ env = process.env, dataDir = '', fetchImpl = globalThis.fetch } = {}) {
  const s3Endpoint = String(env?.AIKB_OBJECT_STORE_ENDPOINT || env?.B2_S3_ENDPOINT || env?.S3_ENDPOINT || '').trim();
  const s3Bucket = String(env?.AIKB_OBJECT_STORE_BUCKET || env?.B2_BUCKET_NAME || env?.S3_BUCKET || '').trim();
  const accessKeyId = String(env?.AIKB_OBJECT_STORE_KEY_ID || env?.B2_KEY_ID || env?.AWS_ACCESS_KEY_ID || env?.S3_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = String(env?.AIKB_OBJECT_STORE_SECRET || env?.B2_APP_KEY || env?.AWS_SECRET_ACCESS_KEY || env?.S3_SECRET_ACCESS_KEY || '').trim();
  const s3Region = String(env?.AIKB_OBJECT_STORE_REGION || env?.AWS_REGION || env?.S3_REGION || 'us-east-1').trim();
  const fetchFn = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch;

  const useS3 = Boolean(s3Endpoint && s3Bucket && accessKeyId && secretAccessKey);
  const rootDir = path.resolve(String(dataDir || path.join(process.cwd(), '.data')), 'object-store');
  if (!useS3) {
    try {
      fs.mkdirSync(rootDir, { recursive: true });
    } catch {}
  }

  const buildObjectKey = (workspaceId, namespace, key) => {
    const ws = sanitizeSegment(workspaceId, 'default').replace(/\//g, '_');
    const ns = sanitizeSegment(namespace, 'artifacts').replace(/\//g, '_');
    const cleanKey = sanitizeSegment(key, 'object.bin');
    return `tenants/${ws}/${ns}/${cleanKey}`;
  };

  const resolveDiskPath = relKey => {
    const full = path.resolve(rootDir, relKey);
    if (full !== rootDir && !full.startsWith(rootDir + path.sep)) {
      throw new Error('Object path traversal rejected.');
    }
    return full;
  };

  const sha256Hex = data => crypto.createHash('sha256').update(data).digest('hex');
  const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

  const signS3Request = ({ method, objectKey, payloadHash, contentType = '' }) => {
    const url = new URL(`${s3Endpoint.replace(/\/+$/, '')}/${s3Bucket}/${objectKey}`);
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const host = url.host;
    const headerEntries = [
      ['host', host],
      ['x-amz-content-sha256', payloadHash],
      ['x-amz-date', amzDate],
    ];
    if (contentType) headerEntries.push(['content-type', contentType]);
    headerEntries.sort((a, b) => a[0].localeCompare(b[0]));

    const canonicalHeaders = headerEntries.map(([k, v]) => `${k}:${v}\n`).join('');
    const signedHeaders = headerEntries.map(([k]) => k).join(';');
    const canonicalRequest = [
      method.toUpperCase(),
      url.pathname,
      '',
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');

    const scope = `${dateStamp}/${s3Region}/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      scope,
      sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
    const kRegion = hmac(kDate, s3Region);
    const kService = hmac(kRegion, 's3');
    const kSigning = hmac(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

    const headers = {
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
    if (contentType) headers['content-type'] = contentType;
    return { url: url.toString(), headers };
  };

  const putObject = async (workspaceId, namespace, key, bodyBytes, contentTypeOrOpts = 'application/octet-stream') => {
    const objectKey = buildObjectKey(workspaceId, namespace, key);
    const buf = Buffer.isBuffer(bodyBytes)
      ? bodyBytes
      : (typeof bodyBytes === 'string' ? Buffer.from(bodyBytes, 'utf8') : Buffer.from(bodyBytes || []));
    const contentType = typeof contentTypeOrOpts === 'string'
      ? contentTypeOrOpts
      : String(contentTypeOrOpts?.contentType || 'application/octet-stream');

    if (useS3) {
      const payloadHash = sha256Hex(buf);
      const signed = signS3Request({ method: 'PUT', objectKey, payloadHash, contentType });
      const res = await fetchFn(signed.url, { method: 'PUT', headers: signed.headers, body: buf });
      if (!res.ok) {
        throw new Error(`Object store PUT failed (${res.status})`);
      }
      return { ok: true, key: objectKey, byteLength: buf.length, contentType };
    }

    const diskPath = resolveDiskPath(objectKey);
    fs.mkdirSync(path.dirname(diskPath), { recursive: true });
    fs.writeFileSync(diskPath, buf);
    fs.writeFileSync(
      `${diskPath}.meta.json`,
      JSON.stringify({ key: objectKey, contentType, byteLength: buf.length, updatedAt: new Date().toISOString() }),
      'utf8'
    );
    return { ok: true, key: objectKey, byteLength: buf.length, contentType };
  };

  const getObject = async (workspaceId, namespace, key) => {
    const objectKey = buildObjectKey(workspaceId, namespace, key);
    if (useS3) {
      const payloadHash = sha256Hex('');
      const signed = signS3Request({ method: 'GET', objectKey, payloadHash });
      const res = await fetchFn(signed.url, { method: 'GET', headers: signed.headers });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Object store GET failed (${res.status})`);
      const bytes = Buffer.from(await res.arrayBuffer());
      return {
        ok: true,
        key: objectKey,
        bytes,
        contentType: res.headers.get('content-type') || 'application/octet-stream',
      };
    }

    const diskPath = resolveDiskPath(objectKey);
    if (!fs.existsSync(diskPath)) return null;
    const bytes = fs.readFileSync(diskPath);
    let contentType = 'application/octet-stream';
    try {
      const meta = JSON.parse(fs.readFileSync(`${diskPath}.meta.json`, 'utf8'));
      if (meta?.contentType) contentType = String(meta.contentType);
    } catch {}
    return { ok: true, key: objectKey, bytes, contentType };
  };

  const deleteObject = async (workspaceId, namespace, key) => {
    const objectKey = buildObjectKey(workspaceId, namespace, key);
    if (useS3) {
      const payloadHash = sha256Hex('');
      const signed = signS3Request({ method: 'DELETE', objectKey, payloadHash });
      await fetchFn(signed.url, { method: 'DELETE', headers: signed.headers }).catch(() => {});
      return { ok: true, key: objectKey };
    }

    const diskPath = resolveDiskPath(objectKey);
    try { fs.rmSync(diskPath, { force: true }); } catch {}
    try { fs.rmSync(`${diskPath}.meta.json`, { force: true }); } catch {}
    return { ok: true, key: objectKey };
  };

  return {
    mode: useS3 ? 's3' : 'local_disk',
    rootDir,
    putObject,
    getObject,
    deleteObject,
  };
}
