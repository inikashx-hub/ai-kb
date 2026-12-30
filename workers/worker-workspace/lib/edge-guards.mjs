import { logSwallowed } from "./error-log.mjs";

const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export function classifyEdgeGuardPolicy(pathname, method = "GET") {
  if (method !== "POST") return null;
  if (pathname === "/api/edge/auth/login" || pathname === "/api/edge/auth/bootstrap") {
    return { bucket: "auth_mutation", limit: 15, windowMs: 60_000, requireTurnstile: true };
  }
  if (pathname === "/api/edge/auth/passkey/login-verify" || pathname === "/api/edge/auth/passkey/bootstrap-verify") {
    return { bucket: "auth_mutation", limit: 15, windowMs: 60_000, requireTurnstile: false };
  }
  if (pathname === "/api/edge/auth/passkey/login-options" || pathname === "/api/edge/auth/passkey/bootstrap-options") {
    return { bucket: "auth_options", limit: 30, windowMs: 60_000, requireTurnstile: false };
  }
  if (
    /^\/api\/edge\/webhooks\/[a-zA-Z0-9_-]{4,48}$/.test(pathname) ||
    /^\/api\/edge\/(?:proactive\/)?ingest\/(?:webhooks|webhook)\/[a-zA-Z0-9_-]{3,48}$/.test(pathname)
  ) {
    return { bucket: "webhook", limit: 30, windowMs: 60_000, requireTurnstile: false };
  }
  return null;
}

export function getClientIp(request) {
  const cfIp = request.headers.get("CF-Connecting-IP");
  if (cfIp) return cfIp.trim();
  const xff = request.headers.get("X-Forwarded-For");
  if (xff) return xff.split(",")[0].trim() || "unknown";
  return "unknown";
}

export function createEdgeRateLimiter({ maxEntries = 2048 } = {}) {
  const buckets = new Map();
  return {
    check(key, { limit = 15, windowMs = 60_000, nowMs = Date.now() } = {}) {
      const k = String(key || "unknown");
      let entry = buckets.get(k);
      if (!entry || nowMs >= entry.resetAtMs) {
        if (!entry && buckets.size >= maxEntries) {
          for (const [oldKey, oldVal] of buckets) {
            if (nowMs >= oldVal.resetAtMs) buckets.delete(oldKey);
          }
          if (buckets.size >= maxEntries) {
            const firstKey = buckets.keys().next().value;
            if (firstKey !== undefined) buckets.delete(firstKey);
          }
        }
        entry = { count: 0, resetAtMs: nowMs + windowMs };
        buckets.set(k, entry);
      }
      if (entry.count >= limit) {
        return {
          allowed: false,
          remaining: 0,
          retryAfterSec: Math.max(1, Math.ceil((entry.resetAtMs - nowMs) / 1000)),
        };
      }
      entry.count += 1;
      return {
        allowed: true,
        remaining: Math.max(0, limit - entry.count),
        retryAfterSec: 0,
      };
    },
    size() {
      return buckets.size;
    },
    clear() {
      buckets.clear();
    },
  };
}

export async function checkEdgeRateLimit(env, key, policy, fallbackLimiter) {
  if (env?.AUTH_RATE_LIMITER && typeof env.AUTH_RATE_LIMITER.limit === "function") {
    try {
      const res = await env.AUTH_RATE_LIMITER.limit({ key });
      return {
        allowed: Boolean(res?.success),
        remaining: res?.success ? 1 : 0,
        retryAfterSec: res?.success ? 0 : Math.ceil((policy.windowMs || 60_000) / 1000),
      };
    } catch (err) {
      logSwallowed("edge-guards:binding_limit", err);
    }
  }
  if (fallbackLimiter && typeof fallbackLimiter.check === "function") {
    return fallbackLimiter.check(key, {
      limit: policy.limit,
      windowMs: policy.windowMs,
    });
  }
  return { allowed: true, remaining: policy.limit, retryAfterSec: 0 };
}

export async function extractTurnstileToken(request) {
  const hdr = String(request.headers.get("X-Turnstile-Token") || "").trim();
  if (hdr) return hdr;
  const ct = String(request.headers.get("Content-Type") || "").toLowerCase();
  if (!ct.includes("application/json")) return "";
  try {
    const body = await request.clone().json();
    const raw = body?.["cf-turnstile-response"] ?? body?.turnstileToken ?? "";
    return String(raw || "").trim();
  } catch (err) {
    logSwallowed("edge-guards:extract_turnstile", err);
    return "";
  }
}

export async function verifyTurnstileToken(token, { secret, remoteIp = "", fetcher = fetch } = {}) {
  const cleanSecret = String(secret || "").trim();
  if (!cleanSecret) return { ok: true, skipped: true };
  const cleanToken = String(token || "").trim();
  if (!cleanToken) return { ok: false, reason: "missing_token" };
  try {
    const form = new URLSearchParams();
    form.set("secret", cleanSecret);
    form.set("response", cleanToken);
    if (remoteIp && remoteIp !== "unknown") form.set("remoteip", remoteIp);
    const resp = await fetcher(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    if (!resp?.ok) {
      return { ok: false, reason: "verify_unavailable", status: resp?.status || 502 };
    }
    const data = await resp.json().catch(() => null);
    if (data?.success === true) return { ok: true, reason: "ok" };
    return { ok: false, reason: "invalid_token", codes: Array.isArray(data?.["error-codes"]) ? data["error-codes"] : [] };
  } catch (err) {
    logSwallowed("edge-guards:verify_turnstile", err);
    return { ok: false, reason: "verify_error" };
  }
}
