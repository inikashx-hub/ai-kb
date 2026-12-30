import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyEdgeGuardPolicy,
  createEdgeRateLimiter,
  verifyTurnstileToken,
} from "../workers/worker-workspace/lib/edge-guards.mjs";

test("edge-guards: classifies auth and webhook policies accurately", () => {
  assert.deepEqual(classifyEdgeGuardPolicy("/api/edge/auth/login", "POST"), {
    bucket: "auth_mutation",
    limit: 15,
    windowMs: 60_000,
    requireTurnstile: true,
  });
  assert.equal(classifyEdgeGuardPolicy("/api/edge/auth/login", "GET"), null);
  assert.equal(classifyEdgeGuardPolicy("/api/edge/auth/status", "GET"), null);
  assert.deepEqual(classifyEdgeGuardPolicy("/api/edge/auth/bootstrap", "POST"), {
    bucket: "auth_mutation",
    limit: 15,
    windowMs: 60_000,
    requireTurnstile: true,
  });
  assert.deepEqual(classifyEdgeGuardPolicy("/api/edge/auth/passkey/bootstrap-verify", "POST"), {
    bucket: "auth_mutation",
    limit: 15,
    windowMs: 60_000,
    requireTurnstile: false,
  });
  assert.deepEqual(classifyEdgeGuardPolicy("/api/edge/auth/passkey/bootstrap-options", "POST"), {
    bucket: "auth_options",
    limit: 30,
    windowMs: 60_000,
    requireTurnstile: false,
  });
  assert.equal(classifyEdgeGuardPolicy("/api/edge/webhooks/my-hook", "POST")?.bucket, "webhook");
  assert.equal(classifyEdgeGuardPolicy("/api/edge/state", "GET"), null);
});

test("edge-guards: fixed-window rate limiter blocks excess hits, resets after window, and bounds memory", () => {
  const limiter = createEdgeRateLimiter({ maxEntries: 2 });
  assert.equal(limiter.check("k1", { limit: 2, windowMs: 1000, nowMs: 100 }).allowed, true);
  assert.equal(limiter.check("k1", { limit: 2, windowMs: 1000, nowMs: 200 }).allowed, true);
  const blocked = limiter.check("k1", { limit: 2, windowMs: 1000, nowMs: 300 });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSec, 1);

  assert.equal(limiter.check("k1", { limit: 2, windowMs: 1000, nowMs: 1200 }).allowed, true);
  limiter.check("k2", { limit: 2, windowMs: 1000, nowMs: 1200 });
  limiter.check("k3", { limit: 2, windowMs: 1000, nowMs: 1200 });
  assert.ok(limiter.size() <= 2);
});

test("edge-guards: verifyTurnstileToken handles skip, missing, success, and invalid cases", async () => {
  assert.equal((await verifyTurnstileToken("", { secret: "" })).skipped, true);
  assert.equal((await verifyTurnstileToken("", { secret: "sec" })).reason, "missing_token");
  const okRes = await verifyTurnstileToken("tok", {
    secret: "sec",
    remoteIp: "198.51.100.1",
    fetcher: async () => new Response(JSON.stringify({ success: true }), { status: 200 }),
  });
  assert.equal(okRes.ok, true);
  const badRes = await verifyTurnstileToken("tok", {
    secret: "sec",
    fetcher: async () => new Response(JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] }), { status: 200 }),
  });
  assert.equal(badRes.ok, false);
  assert.equal(badRes.reason, "invalid_token");
});
