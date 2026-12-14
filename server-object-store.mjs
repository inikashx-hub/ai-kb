/**
 * server-object-store.mjs
 *
 * Tenant-prefixed object storage client (`tenants/<workspaceId>/<category>/...`)
 * supporting:
 * 1. Direct S3/Backblaze B2 SigV4 endpoints (S3_ENDPOINT / B2_ENDPOINT)
 * 2. Cloudflare Worker-B2 HTTP proxy (KB_B2_BASE_URL / B2_VAULT_URL)
 * 3. Local filesystem fallback (.data/object-store/tenants/<workspaceId>/...)
 */

import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { buildTenantObjectKey, sanitizeTenantId } from "./web/lib/tenancy-core.mjs";

const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

function sha256Hex(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function hmacSha256(key, msg) {
  return crypto.createHmac("sha256", key).update(msg).digest();
}

function encodeAwsPath(key) {
  return String(key || "")
    .split("/")
    .filter(Boolean)
    .map(seg => encodeURIComponent(seg).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase()))
    .join("/");
}

function signS3Request({
  method,
  endpointUrl,
  bucket,
  key,
  region,
  accessKeyId,
  secretAccessKey,
  bodyBuf = null,
  contentType = "",
}) {
  const base = new URL(endpointUrl.startsWith("http") ? endpointUrl : `https://${endpointUrl}`);
  const host = base.host;
  const encodedKey = encodeAwsPath(key);
  const basePath = base.pathname.replace(/\/+$/, "");
  const canonicalUri = `${basePath}/${encodeURIComponent(bucket)}/${encodedKey}`;

  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = bodyBuf ? sha256Hex(bodyBuf) : EMPTY_SHA256;

  const headerPairs = [];
  if (contentType) headerPairs.push(["content-type", contentType]);
  headerPairs.push(["host", host]);
  headerPairs.push(["x-amz-content-sha256", payloadHash]);
  headerPairs.push(["x-amz-date", amzDate]);
  headerPairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const canonicalHeaders = headerPairs.map(([k, v]) => `${k}:${v}\n`).join("");
  const signedHeaders = headerPairs.map(([k]) => k).join(";");
  const canonicalRequest = `${method}\n${canonicalUri}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;

  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256Hex(canonicalRequest)}`;
  const kDate = hmacSha256("AWS4" + secretAccessKey, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, "s3");
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = hmacSha256(kSigning, stringToSign).toString("hex");

  const headers = {
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (contentType) headers["Content-Type"] = contentType;

  return {
    url: `${base.origin}${canonicalUri}`,
    headers,
  };
}

export function createTenantObjectStore({
  env = process.env,
  dataDir = path.join(process.cwd(), ".data"),
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  const s3Endpoint = String(env.S3_ENDPOINT || env.B2_ENDPOINT || "").trim();
  const s3Bucket = String(env.S3_BUCKET || env.B2_BUCKET || "").trim();
  const s3AccessKey = String(env.S3_ACCESS_KEY_ID || env.B2_KEY_ID || "").trim();
  const s3SecretKey = String(env.S3_SECRET_ACCESS_KEY || env.B2_APP_KEY || "").trim();
  const s3Region = String(env.S3_REGION || env.B2_REGION || "us-east-1").trim();

  const b2WorkerBaseUrl = String(env.B2_VAULT_URL || env.KB_B2_BASE_URL || "").trim().replace(/\/+$/, "");
  const vaultSecret = String(env.VAULT_SECRET || env.WORKSPACE_AUTH_SECRET || "").trim();

  const useS3 = Boolean(s3Endpoint && s3Bucket && s3AccessKey && s3SecretKey);
  const useWorkerB2 = !useS3 && Boolean(b2WorkerBaseUrl && vaultSecret);
  const mode = useS3 ? "s3" : useWorkerB2 ? "worker_b2" : "local_disk";
  const localRoot = path.join(dataDir, "object-store");

  const resolveKey = (workspaceId, category, name) => {
    const cleanWs = sanitizeTenantId(workspaceId, "default");
    return buildTenantObjectKey(cleanWs, category, name);
  };

  const resolveLocalPath = key => {
    const abs = path.resolve(localRoot, key);
    if (!abs.startsWith(path.resolve(localRoot) + path.sep)) {
      throw new Error("Invalid object storage path");
    }
    return abs;
  };

  async function putObject(workspaceId, category, name, body, { contentType = "application/octet-stream" } = {}) {
    const key = resolveKey(workspaceId, category, name);
    const buf = Buffer.isBuffer(body)
      ? body
      : body instanceof Uint8Array
        ? Buffer.from(body)
        : Buffer.from(String(body ?? ""), "utf8");

    if (useS3) {
      const signed = signS3Request({
        method: "PUT",
        endpointUrl: s3Endpoint,
        bucket: s3Bucket,
        key,
        region: s3Region,
        accessKeyId: s3AccessKey,
        secretAccessKey: s3SecretKey,
        bodyBuf: buf,
        contentType,
      });
      const resp = await fetchImpl(signed.url, {
        method: "PUT",
        headers: signed.headers,
        body: buf,
      });
      if (!resp.ok) {
        const text = await resp.text().catch(() => "");
        throw new Error(`S3 PUT ${key} failed (${resp.status}): ${text.slice(0, 200)}`);
      }
      return { ok: true, mode, key, bytes: buf.byteLength, etag: resp.headers.get("ETag") || "" };
    }

    if (useWorkerB2) {
      const resp = await fetchImpl(`${b2WorkerBaseUrl}/${encodeAwsPath(key)}`, {
        method: "PUT",
        headers: {
          "X-Vault-Token": vaultSecret,
          "X-Workspace-Id": sanitizeTenantId(workspaceId, "default"),
          "Content-Type": contentType,
        },
        body: buf,
      });
      if (!resp.ok) {
        const text = await resp.text().catch(() => "");
        throw new Error(`B2 Worker PUT ${key} failed (${resp.status}): ${text.slice(0, 200)}`);
      }
      return { ok: true, mode, key, bytes: buf.byteLength };
    }

    const filePath = resolveLocalPath(key);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, buf);
    return { ok: true, mode, key, bytes: buf.byteLength };
  }

  async function getObject(workspaceId, category, name) {
    const key = resolveKey(workspaceId, category, name);

    if (useS3) {
      const signed = signS3Request({
        method: "GET",
        endpointUrl: s3Endpoint,
        bucket: s3Bucket,
        key,
        region: s3Region,
        accessKeyId: s3AccessKey,
        secretAccessKey: s3SecretKey,
      });
      const resp = await fetchImpl(signed.url, { method: "GET", headers: signed.headers });
      if (resp.status === 404) return null;
      if (!resp.ok) throw new Error(`S3 GET ${key} failed (${resp.status})`);
      return {
        key,
        bytes: Buffer.from(await resp.arrayBuffer()),
        contentType: resp.headers.get("Content-Type") || "application/octet-stream",
      };
    }

    if (useWorkerB2) {
      const resp = await fetchImpl(`${b2WorkerBaseUrl}/${encodeAwsPath(key)}`, {
        method: "GET",
        headers: {
          "X-Vault-Token": vaultSecret,
          "X-Workspace-Id": sanitizeTenantId(workspaceId, "default"),
        },
      });
      if (resp.status === 404) return null;
      if (!resp.ok) throw new Error(`B2 Worker GET ${key} failed (${resp.status})`);
      return {
        key,
        bytes: Buffer.from(await resp.arrayBuffer()),
        contentType: resp.headers.get("Content-Type") || "application/octet-stream",
      };
    }

    const filePath = resolveLocalPath(key);
    try {
      const bytes = await fs.readFile(filePath);
      return { key, bytes, contentType: "application/octet-stream" };
    } catch (err) {
      if (err?.code === "ENOENT") return null;
      throw err;
    }
  }

  async function deleteObject(workspaceId, category, name) {
    const key = resolveKey(workspaceId, category, name);
    if (useS3) {
      const signed = signS3Request({
        method: "DELETE",
        endpointUrl: s3Endpoint,
        bucket: s3Bucket,
        key,
        region: s3Region,
        accessKeyId: s3AccessKey,
        secretAccessKey: s3SecretKey,
      });
      const resp = await fetchImpl(signed.url, { method: "DELETE", headers: signed.headers });
      if (!resp.ok && resp.status !== 404) throw new Error(`S3 DELETE ${key} failed (${resp.status})`);
      return { ok: true, key };
    }
    if (useWorkerB2) {
      const resp = await fetchImpl(`${b2WorkerBaseUrl}/${encodeAwsPath(key)}`, {
        method: "DELETE",
        headers: {
          "X-Vault-Token": vaultSecret,
          "X-Workspace-Id": sanitizeTenantId(workspaceId, "default"),
        },
      });
      if (!resp.ok && resp.status !== 404) throw new Error(`B2 Worker DELETE ${key} failed (${resp.status})`);
      return { ok: true, key };
    }
    const filePath = resolveLocalPath(key);
    await fs.unlink(filePath).catch(err => {
      if (err?.code !== "ENOENT") throw err;
    });
    return { ok: true, key };
  }

  async function putJson(workspaceId, category, name, data) {
    return putObject(workspaceId, category, name, JSON.stringify(data), {
      contentType: "application/json; charset=utf-8",
    });
  }

  async function getJson(workspaceId, category, name) {
    const obj = await getObject(workspaceId, category, name);
    if (!obj) return null;
    try {
      return JSON.parse(obj.bytes.toString("utf8"));
    } catch {
      return null;
    }
  }

  return {
    mode,
    isRemote: useS3 || useWorkerB2,
    resolveKey,
    putObject,
    getObject,
    deleteObject,
    putJson,
    getJson,
  };
}
