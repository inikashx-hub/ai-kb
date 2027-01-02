const EMPTY_HASH = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const MAX_KV_BYTES = 20 * 1024 * 1024; // stay safely under KV's 25 MiB limit
const MAX_PUT_BYTES = 32 * 1024 * 1024;

const DEFAULT_ALLOWED_ORIGINS = [
  "https://ai-kb.inikashx.workers.dev",
  "https://inikashx-hub.github.io",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];

const PUBLIC_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range, Content-Type, If-None-Match, If-Modified-Since",
  "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges, ETag, X-KB-Cache",
};

const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function sha256HexBytes(bytes) {
  return toHex(await crypto.subtle.digest("SHA-256", bytes));
}

async function sha256Hex(text) {
  return sha256HexBytes(enc.encode(text));
}

async function hmac(key, msg) {
  const rawKey = typeof key === "string" ? enc.encode(key) : key;
  const cryptoKey = await crypto.subtle.importKey("raw", rawKey, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", cryptoKey, enc.encode(msg));
}

async function constantTimeEqual(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (!sa || !sb) return false;
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(sa)),
    crypto.subtle.digest("SHA-256", enc.encode(sb)),
  ]);
  const ua = new Uint8Array(da);
  const ub = new Uint8Array(db);
  let diff = sa.length ^ sb.length;
  for (let i = 0; i < ua.length; i++) {
    diff |= ua[i] ^ ub[i];
  }
  return diff === 0;
}

function awsEncodeSegment(seg) {
  return encodeURIComponent(seg).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

export function normalizeAndValidateKey(pathname) {
  const trimmed = String(pathname || "").replace(/^\/+/, "");
  if (!trimmed) return { status: "root" };
  const rawSegs = trimmed.split("/");
  const decodedSegs = [];
  for (const s of rawSegs) {
    let dec = s;
    try {
      dec = decodeURIComponent(s);
    } catch {
      return { status: "bad" };
    }
    if (!dec || dec === "." || dec === ".." || dec.includes("\\") || dec.includes("/") || /[\x00-\x1f]/.test(dec)) {
      return { status: "bad" };
    }
    decodedSegs.push(dec);
  }
  const key = decodedSegs.join("/");

  const isPublicBundle =
    /^_ai_bundles\/audio\/[a-zA-Z0-9._-]+\.(mp3|json)$/.test(key) ||
    /^_ai_bundles\/cold\/.+\.(md|txt|json)$/i.test(key) ||
    /^_ai_bundles\/packs\/.+\.(md|txt|json)$/i.test(key) ||
    /^_ai_bundles\/vecs\/.+\.(json|bin)$/i.test(key) ||
    /^(core|distilled)\/.+\.(md|txt|json|csv|ya?ml)$/i.test(key);

  if (isPublicBundle) {
    return { status: "ok", scope: "public_bundle", writable: false, key, segs: decodedSegs };
  }

  const isShare = /^shares\/[a-zA-Z0-9_-]{8,64}\.json$/.test(key);
  if (isShare) {
    return { status: "ok", scope: "share", writable: true, key, segs: decodedSegs };
  }

  const isPrivateWorkspace =
    /^workspace\/artifacts\/[a-zA-Z0-9._-]+\.(html|md|txt|json)$/i.test(key) ||
    /^(?:workspace\/)?runs\/artifacts\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+\.(txt|json|md)$/i.test(key) ||
    /^workspace\/snapshots\/[a-zA-Z0-9._-]+\.json$/i.test(key) ||
    /^workspace\/briefs\/[a-zA-Z0-9._-]+\.json$/i.test(key) ||
    /^workspace\/audio-notes\/[a-zA-Z0-9._-]+\.(mp3|webm|wav|json)$/i.test(key) ||
    /^workspace\/vm-snapshots\/[a-zA-Z0-9._-]+\.(tar\.gz\.enc|tar\.zst\.enc|json)$/i.test(key) ||
    /^workspace\/browser-profiles\/[a-zA-Z0-9._-]+\.(tar\.gz\.enc|tar\.zst\.enc|json)$/i.test(key) ||
    /^workspace\/(notes|tracks|state-backup|schedule_digest)\.json$/i.test(key) ||
    /^workspace\/token_vault\.enc\.json$/i.test(key);

  if (isPrivateWorkspace) {
    return { status: "ok", scope: "private_workspace", workspaceId: "default", writable: true, key, segs: decodedSegs };
  }

  const tenantMatch = key.match(/^tenants\/([a-zA-Z0-9_-]{1,48})\/(.+)$/);
  if (tenantMatch) {
    const [, workspaceId, subKey] = tenantMatch;
    const isTenantPrivate =
      /^artifacts\/[a-zA-Z0-9._-]+\.(html|md|txt|json)$/i.test(subKey) ||
      /^runs\/artifacts\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+\.(txt|json|md)$/i.test(subKey) ||
      /^snapshots\/[a-zA-Z0-9._-]+\.json$/i.test(subKey) ||
      /^briefs\/[a-zA-Z0-9._-]+\.json$/i.test(subKey) ||
      /^audio-notes\/[a-zA-Z0-9._-]+\.(mp3|webm|wav|json)$/i.test(subKey) ||
      /^vm-snapshots\/[a-zA-Z0-9._-]+\.(tar\.gz\.enc|tar\.zst\.enc|json)$/i.test(subKey) ||
      /^browser-profiles\/[a-zA-Z0-9._-]+\.(tar\.gz\.enc|tar\.zst\.enc|json)$/i.test(subKey) ||
      /^(notes|tracks|state-backup|schedule_digest)\.json$/i.test(subKey) ||
      /^token_vault\.enc\.json$/i.test(subKey);
    if (isTenantPrivate) {
      return { status: "ok", scope: "private_workspace", workspaceId, writable: true, key, segs: decodedSegs };
    }
  }

  return { status: "forbidden" };
}

function inferContentType(key, b2Type) {
  if (b2Type && b2Type !== "application/octet-stream") return b2Type;
  const low = key.toLowerCase();
  if (low.endsWith(".mp3")) return "audio/mpeg";
  if (low.endsWith(".webm")) return "audio/webm";
  if (low.endsWith(".wav")) return "audio/wav";
  if (low.endsWith(".html")) return "text/html; charset=utf-8";
  if (low.endsWith(".md")) return "text/markdown; charset=utf-8";
  if (low.endsWith(".txt")) return "text/plain; charset=utf-8";
  if (low.endsWith(".json")) return "application/json; charset=utf-8";
  if (low.endsWith(".csv")) return "text/csv; charset=utf-8";
  return b2Type || "application/octet-stream";
}

function cacheControlFor(key, scope) {
  const low = key.toLowerCase();
  if (
    low.endsWith(".mp3") ||
    scope === "share" ||
    low.startsWith("workspace/artifacts/") ||
    low.startsWith("workspace/snapshots/") ||
    /^tenants\/[^/]+\/(artifacts|snapshots)\//.test(low)
  ) {
    return scope === "private_workspace"
      ? "private, max-age=3600"
      : "public, max-age=604800, immutable";
  }
  if (
    scope === "public_bundle" &&
    (low.endsWith(".bin") || low.startsWith("_ai_bundles/vecs/"))
  ) {
    return "public, max-age=86400, stale-while-revalidate=604800";
  }
  return scope === "private_workspace" ? "private, max-age=60" : "public, max-age=3600";
}

function kvTtlFor(key, scope) {
  const low = key.toLowerCase();
  if (
    low.endsWith(".mp3") ||
    scope === "share" ||
    low.startsWith("workspace/artifacts/") ||
    low.startsWith("workspace/snapshots/") ||
    low.startsWith("workspace/briefs/") ||
    /^tenants\/[^/]+\/(artifacts|snapshots|briefs)\//.test(low)
  ) {
    return 604800; // 7 days
  }
  if (
    scope === "public_bundle" &&
    (low.endsWith(".bin") || low.startsWith("_ai_bundles/vecs/"))
  ) {
    return 86400; // 1 day
  }
  return 3600; // 1 hour
}

function shouldCacheInKv(key) {
  const low = key.toLowerCase();
  if (
    low.startsWith("workspace/vm-snapshots/") ||
    low.startsWith("workspace/browser-profiles/") ||
    /^tenants\/[^/]+\/(vm-snapshots|browser-profiles)\//.test(low) ||
    /^(?:workspace|tenants\/[^/]+)\/(token_vault\.enc\.json|schedule_digest\.json|tracks\.json)$/.test(low)
  ) {
    return false;
  }
  return true;
}

function getEdgeCache(env) {
  const c = env?.__CACHE || globalThis.caches?.default;
  if (c && typeof c.match === "function" && typeof c.put === "function") return c;
  return null;
}

function buildEdgeCacheKey(url) {
  return new Request(`${url.origin}${url.pathname}`, { method: "GET" });
}

function isPlaceholderBucket(bucket) {
  const b = String(bucket || "").trim();
  return !b || /^your-/i.test(b);
}

function isPublicEdgeCacheable(scope) {
  return scope === "public_bundle" || scope === "share";
}

function logEdgeError(scope, err) {
  if (globalThis.__AIKB_DEBUG_ERRORS === true && typeof console !== "undefined" && typeof console.debug === "function") {
    console.debug(`[worker-b2:${scope}]`, err instanceof Error ? err.message : String(err));
  }
}

function buildCorsHeaders(request, env, isPrivateOrWrite) {
  if (!isPrivateOrWrite) {
    return { ...PUBLIC_CORS_HEADERS };
  }
  const origin = request.headers.get("Origin");
  if (!origin) {
    return {
      "Access-Control-Allow-Methods": "GET, HEAD, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, X-Vault-Token, Content-Type, Range, If-None-Match",
      "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges, ETag, X-KB-Cache",
      "Vary": "Origin",
    };
  }
  const extra = String(env.ALLOWED_ORIGINS || "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const allowed = new Set([...DEFAULT_ALLOWED_ORIGINS, ...extra]);
  const headers = {
    "Access-Control-Allow-Methods": "GET, HEAD, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, X-Vault-Token, Content-Type, Range, If-None-Match",
    "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges, ETag, X-KB-Cache",
    "Vary": "Origin",
  };
  if (allowed.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

async function isAuthorizedVaultRequest(request, env) {
  const secret = String(env.VAULT_SECRET || "").trim();
  if (!secret) return { ok: false, reason: "missing_secret" };

  const headerToken = request.headers.get("X-Vault-Token");
  const authHeader = request.headers.get("Authorization") || "";
  const bearer = /^Bearer\s+(.+)$/i.test(authHeader) ? authHeader.replace(/^Bearer\s+/i, "").trim() : "";
  const provided = headerToken || bearer;
  if (!provided) return { ok: false, reason: "unauthorized" };

  const match = await constantTimeEqual(provided, secret);
  return { ok: match, reason: match ? "ok" : "unauthorized" };
}

function parseSingleRange(rangeHeader, totalLength) {
  if (!rangeHeader || !/^bytes=/i.test(rangeHeader)) return null;
  const spec = rangeHeader.replace(/^bytes=/i, "").trim();
  if (!spec || spec.includes(",")) return null;
  const [startStr, endStr] = spec.split("-");
  let start, end;
  if (startStr === "") {
    const suffix = Number(endStr);
    if (!Number.isFinite(suffix) || suffix <= 0) return { invalid: true };
    start = Math.max(0, totalLength - suffix);
    end = totalLength - 1;
  } else {
    start = Number(startStr);
    end = endStr === "" ? totalLength - 1 : Number(endStr);
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || start >= totalLength) {
    return { invalid: true };
  }
  return { start, end: Math.min(end, totalLength - 1) };
}

function serveFromBuffer(buf, meta, request, key, scope, cacheStatus, corsHeaders) {
  const total = buf.byteLength;
  const baseHeaders = new Headers({
    ...corsHeaders,
    "Content-Type": meta.contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": cacheControlFor(key, scope),
    "X-KB-Cache": cacheStatus,
  });
  if (meta.etag) baseHeaders.set("ETag", meta.etag);

  const inm = request.headers.get("If-None-Match");
  if (inm && meta.etag && inm === meta.etag) {
    return new Response(null, { status: 304, headers: baseHeaders });
  }

  if (request.method === "HEAD") {
    baseHeaders.set("Content-Length", String(total));
    return new Response(null, { status: 200, headers: baseHeaders });
  }

  const range = parseSingleRange(request.headers.get("Range"), total);
  if (range?.invalid) {
    baseHeaders.set("Content-Range", `bytes */${total}`);
    return new Response("Range Not Satisfiable", { status: 416, headers: baseHeaders });
  }
  if (range) {
    const slice = buf.slice(range.start, range.end + 1);
    baseHeaders.set("Content-Range", `bytes ${range.start}-${range.end}/${total}`);
    baseHeaders.set("Content-Length", String(slice.byteLength));
    return new Response(slice, { status: 206, headers: baseHeaders });
  }

  baseHeaders.set("Content-Length", String(total));
  return new Response(buf, { status: 200, headers: baseHeaders });
}

export async function fetchB2(method, segs, env, { rangeHeader = null, bodyBuf = null, contentType = "" } = {}) {
  const endpoint = String(env.B2_ENDPOINT || "").replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const region = (endpoint.match(/^s3\.([^.]+)\.backblazeb2\.com$/i) || [])[1] || env.B2_REGION || "us-west-004";
  const encodedKey = segs.map(awsEncodeSegment).join("/");
  const canonicalUri = `/${env.B2_BUCKET}/${encodedKey}`;

  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = bodyBuf ? await sha256HexBytes(bodyBuf) : EMPTY_HASH;

  // AWS SigV4 canonical headers must be sorted lexicographically by lowercase header name
  const headerEntries = [];
  if (contentType) {
    headerEntries.push(["content-type", contentType]);
  }
  headerEntries.push(["host", endpoint]);
  headerEntries.push(["x-amz-content-sha256", payloadHash]);
  headerEntries.push(["x-amz-date", amzDate]);
  headerEntries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const canonicalHeaders = headerEntries.map(([k, v]) => `${k}:${v}\n`).join("");
  const signedHeaders = headerEntries.map(([k]) => k).join(";");
  const canonicalRequest = `${method}\n${canonicalUri}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;

  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${await sha256Hex(canonicalRequest)}`;
  const kDate = await hmac("AWS4" + env.B2_APP_KEY, dateStamp);
  const kRegion = await hmac(kDate, region);
  const kService = await hmac(kRegion, "s3");
  const kSigning = await hmac(kService, "aws4_request");
  const signature = toHex(await hmac(kSigning, stringToSign));

  const headers = new Headers({
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    "Authorization": `AWS4-HMAC-SHA256 Credential=${env.B2_KEY_ID}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  });
  if (contentType) headers.set("Content-Type", contentType);
  if (rangeHeader) headers.set("Range", rangeHeader);

  const fetcher = typeof env.__FETCH_B2 === "function" ? env.__FETCH_B2 : fetch;
  return fetcher(`https://${endpoint}${canonicalUri}`, {
    method,
    headers,
    ...(bodyBuf ? { body: bodyBuf } : {}),
  });
}

function jsonResponse(obj, status, corsHeaders) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export default {
  async fetch(request, env, ctx = { waitUntil: () => {} }) {
    const url = new URL(request.url);
    const parsed = normalizeAndValidateKey(url.pathname);
    const isWriteMethod = request.method === "PUT" || request.method === "DELETE";
    const isPrivateOrWrite = isWriteMethod || parsed.scope === "private_workspace";
    const corsHeaders = buildCorsHeaders(request, env, isPrivateOrWrite);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (!["GET", "HEAD", "PUT", "DELETE"].includes(request.method)) {
      return new Response("Method Not Allowed", { status: 405, headers: corsHeaders });
    }

    if (url.searchParams.has("list-type") || url.searchParams.has("prefix")) {
      return new Response("Forbidden", { status: 403, headers: corsHeaders });
    }

    if (parsed.status === "root") {
      return jsonResponse(
        {
          ok: true,
          service: "ai-kb-b2",
          kvEnabled: Boolean(env.KB_CACHE),
          b2Configured: Boolean(env.B2_ENDPOINT && env.B2_KEY_ID && env.B2_APP_KEY && !isPlaceholderBucket(env.B2_BUCKET)),
          vaultAuthConfigured: Boolean(String(env.VAULT_SECRET || "").trim()),
        },
        200,
        corsHeaders
      );
    }
    if (parsed.status === "bad") {
      return new Response("Invalid path", { status: 400, headers: corsHeaders });
    }
    if (parsed.status === "forbidden") {
      return new Response("Forbidden", { status: 403, headers: corsHeaders });
    }

    if (!env.B2_ENDPOINT || !env.B2_BUCKET || !env.B2_KEY_ID || !env.B2_APP_KEY) {
      return new Response("Missing B2 environment variables", { status: 500, headers: corsHeaders });
    }
    if (isPlaceholderBucket(env.B2_BUCKET)) {
      return jsonResponse(
        { error: "B2_BUCKET is still set to a placeholder in workers/worker-b2/wrangler.toml" },
        503,
        corsHeaders
      );
    }

    const { key, segs, scope, writable } = parsed;

    // Enforce strict authentication for private workspace reads and all writes
    if (isWriteMethod || scope === "private_workspace") {
      const auth = await isAuthorizedVaultRequest(request, env);
      if (!auth.ok) {
        if (auth.reason === "missing_secret") {
          return jsonResponse({ error: "VAULT_SECRET is not configured on Worker 2" }, 503, corsHeaders);
        }
        return jsonResponse({ error: "Unauthorized vault access" }, 401, corsHeaders);
      }
      if (isWriteMethod && !writable) {
        return jsonResponse({ error: "Target path is read-only" }, 403, corsHeaders);
      }
    }

    const kvKey = `b2:${key}`;
    const canKv = Boolean(env.KB_CACHE) && kvKey.length <= 512 && shouldCacheInKv(key);
    const edgeCache = isPublicEdgeCacheable(scope) ? getEdgeCache(env) : null;
    const edgeCacheKey = edgeCache ? buildEdgeCacheKey(url) : null;
    const storeInEdgeCache = (buf, meta) => {
      if (!edgeCache || !edgeCacheKey || !isPublicEdgeCacheable(scope)) return;
      const cacheHeaders = new Headers({
        ...corsHeaders,
        "Content-Type": meta.contentType,
        "Accept-Ranges": "bytes",
        "Cache-Control": cacheControlFor(key, scope),
        "Content-Length": String(buf.byteLength),
      });
      if (meta.etag) cacheHeaders.set("ETag", meta.etag);
      const cacheResp = new Response(buf.slice(0), { status: 200, headers: cacheHeaders });
      ctx.waitUntil(
        Promise.resolve(edgeCache.put(edgeCacheKey, cacheResp)).catch((err) => logEdgeError("edge_put", err))
      );
    };

    if (request.method === "PUT") {
      const contentLenHdr = Number(request.headers.get("Content-Length") || 0);
      if (contentLenHdr > MAX_PUT_BYTES) {
        return jsonResponse({ error: `Payload exceeds max ${MAX_PUT_BYTES} bytes` }, 413, corsHeaders);
      }
      const buf = await request.arrayBuffer();
      if (buf.byteLength > MAX_PUT_BYTES) {
        return jsonResponse({ error: `Payload exceeds max ${MAX_PUT_BYTES} bytes` }, 413, corsHeaders);
      }
      const reqType = request.headers.get("Content-Type") || "";
      const contentType = inferContentType(key, reqType);

      const b2Resp = await fetchB2("PUT", segs, env, { bodyBuf: buf, contentType });
      if (!b2Resp.ok) {
        const errText = await b2Resp.text().catch(() => "");
        return jsonResponse(
          { error: `B2 PUT failed (${b2Resp.status})`, detail: errText.slice(0, 300) },
          b2Resp.status >= 400 ? b2Resp.status : 502,
          corsHeaders
        );
      }

      const etag = b2Resp.headers.get("ETag") || `"${await sha256HexBytes(buf)}"`;
      let kvCached = false;
      if (canKv && buf.byteLength <= MAX_KV_BYTES) {
        try {
          await env.KB_CACHE.put(kvKey, buf, {
            expirationTtl: kvTtlFor(key, scope),
            metadata: { contentType, etag },
          });
          kvCached = true;
        } catch (err) {
          logEdgeError("kv_put", err);
        }
      }
      if (edgeCache && edgeCacheKey && typeof edgeCache.delete === "function") {
        try {
          await edgeCache.delete(edgeCacheKey);
        } catch (err) {
          logEdgeError("edge_delete", err);
        }
      }

      return jsonResponse(
        {
          ok: true,
          key,
          scope,
          bytes: buf.byteLength,
          contentType,
          etag,
          kvCached,
        },
        200,
        corsHeaders
      );
    }

    if (request.method === "DELETE") {
      const b2Resp = await fetchB2("DELETE", segs, env);
      if (!b2Resp.ok && b2Resp.status !== 404) {
        const errText = await b2Resp.text().catch(() => "");
        return jsonResponse(
          { error: `B2 DELETE failed (${b2Resp.status})`, detail: errText.slice(0, 300) },
          b2Resp.status >= 400 ? b2Resp.status : 502,
          corsHeaders
        );
      }
      if (canKv) {
        try {
          await env.KB_CACHE.delete(kvKey);
        } catch (err) {
          logEdgeError("kv_delete", err);
        }
      }
      if (edgeCache && edgeCacheKey && typeof edgeCache.delete === "function") {
        try {
          await edgeCache.delete(edgeCacheKey);
        } catch (err) {
          logEdgeError("edge_delete", err);
        }
      }
      return jsonResponse({ ok: true, key, deleted: true }, 200, corsHeaders);
    }

    const rangeHeader = request.headers.get("Range");

    // Check Cloudflare Edge Cache (caches.default) for public full GETs before consuming KV read quota
    if (edgeCache && edgeCacheKey && request.method === "GET" && !rangeHeader) {
      try {
        const edgeHit = await edgeCache.match(edgeCacheKey);
        if (edgeHit) {
          const hitHeaders = new Headers(edgeHit.headers);
          for (const [k, v] of Object.entries(corsHeaders)) hitHeaders.set(k, v);
          if (!hitHeaders.get("Cache-Control")) hitHeaders.set("Cache-Control", cacheControlFor(key, scope));
          hitHeaders.set("X-KB-Cache", "EDGE-HIT");
          const etag = hitHeaders.get("ETag") || "";
          const inm = request.headers.get("If-None-Match");
          if (inm && etag && inm === etag) {
            edgeHit.body?.cancel?.().catch?.(() => {});
            return new Response(null, { status: 304, headers: hitHeaders });
          }
          return new Response(edgeHit.body, { status: 200, headers: hitHeaders });
        }
      } catch (err) {
        logEdgeError("edge_match", err);
      }
    }

    // GET read path with KV read-through cache (skip full-buffer KV reads for HEAD to save RAM/CPU)
    if (canKv && request.method === "GET") {
      try {
        const cached = await env.KB_CACHE.getWithMetadata(kvKey, { type: "arrayBuffer" });
        if (cached && cached.value && cached.metadata) {
          if (!rangeHeader) storeInEdgeCache(cached.value, cached.metadata);
          return serveFromBuffer(cached.value, cached.metadata, request, key, scope, "HIT", corsHeaders);
        }
      } catch (err) {
        logEdgeError("kv_get", err);
      }
    }

    // Forward Range directly to B2 on cache miss to avoid double-fetching >20 MiB files or buffering full blobs
    const fetchFullForKv = canKv && request.method === "GET" && !rangeHeader;
    const b2Resp = await fetchB2(request.method, segs, env, {
      rangeHeader: fetchFullForKv ? null : rangeHeader,
    });

    if (b2Resp.status === 200 && canKv && request.method === "GET") {
      const contentLen = Number(b2Resp.headers.get("Content-Length") || 0);
      if (contentLen > 0 && contentLen <= MAX_KV_BYTES) {
        const buf = await b2Resp.arrayBuffer();
        const meta = {
          contentType: inferContentType(key, b2Resp.headers.get("Content-Type")),
          etag: b2Resp.headers.get("ETag") || "",
        };
        ctx.waitUntil(
          env.KB_CACHE.put(kvKey, buf, { expirationTtl: kvTtlFor(key, scope), metadata: meta }).catch(() => {})
        );
        if (!rangeHeader) storeInEdgeCache(buf, meta);
        return serveFromBuffer(buf, meta, request, key, scope, "MISS", corsHeaders);
      }
    }

    const respHeaders = new Headers(b2Resp.headers);
    for (const [k, v] of Object.entries(corsHeaders)) respHeaders.set(k, v);
    respHeaders.set("Content-Type", inferContentType(key, b2Resp.headers.get("Content-Type")));
    respHeaders.set("X-KB-Cache", "BYPASS");
    if (b2Resp.ok) {
      respHeaders.set("Cache-Control", cacheControlFor(key, scope));
      const etag = b2Resp.headers.get("ETag") || "";
      const inm = request.headers.get("If-None-Match");
      if (inm && etag && inm === etag && b2Resp.status === 200) {
        b2Resp.body?.cancel?.().catch?.(() => {});
        return new Response(null, { status: 304, headers: respHeaders });
      }
      const bypassLen = Number(b2Resp.headers.get("Content-Length") || 0);
      if (edgeCache && edgeCacheKey && request.method === "GET" && b2Resp.status === 200 && !rangeHeader && bypassLen > 0 && bypassLen <= MAX_KV_BYTES) {
        const cacheCopy = new Response(b2Resp.body, { status: 200, headers: respHeaders });
        ctx.waitUntil(
          Promise.resolve(edgeCache.put(edgeCacheKey, cacheCopy.clone())).catch((err) => logEdgeError("edge_put_bypass", err))
        );
        return cacheCopy;
      }
    }

    return new Response(b2Resp.body, { status: b2Resp.status, statusText: b2Resp.statusText, headers: respHeaders });
  },
};
