import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import { createLocalEdgeRouter } from "../server-edge.mjs";

async function startTestApp(opts = {}) {
  const edge = createLocalEdgeRouter({
    dbPath: ":memory:",
    startScheduler: false,
    ...opts,
  });
  const app = express();
  app.use(express.json());
  app.use("/api/edge", edge.router);

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/api/edge`;

  return {
    edge,
    baseUrl,
    origin: `http://127.0.0.1:${port}`,
    close: async () => {
      edge.close();
      await new Promise(resolve => server.close(resolve));
    },
  };
}

function extractCookieValue(setCookieHeader = "") {
  return String(setCookieHeader || "").split(";")[0] || "";
}

test("server-edge: bootstrap, session cookie persistence, CSRF origin check, login/logout", async () => {
  const ctx = await startTestApp();
  try {
    // 1. Initially needsBootstrap = true
    const s1 = await fetch(`${ctx.baseUrl}/auth/status`);
    assert.equal(s1.status, 200);
    const j1 = await s1.json();
    assert.equal(j1.needsBootstrap, true);
    assert.equal(j1.authenticated, false);

    // 2. Unauthenticated sync rejected 401
    const unauth = await fetch(`${ctx.baseUrl}/state`);
    assert.equal(unauth.status, 401);

    // 3. Bootstrap claims passcode and emits HttpOnly Secure SameSite=None Partitioned cookie
    const boot = await fetch(`${ctx.baseUrl}/auth/bootstrap`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ctx.origin },
      body: JSON.stringify({ passcode: "sbi-po-2027-secret", label: "Desk" }),
    });
    assert.equal(boot.status, 201);
    const setCookie = boot.headers.get("set-cookie") || "";
    assert.match(setCookie, /ai_kb_session=/);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=None/i);
    assert.match(setCookie, /Partitioned/i);
    const cookieHeader = extractCookieValue(setCookie);

    // 4. Second bootstrap must fail 409
    const boot2 = await fetch(`${ctx.baseUrl}/auth/bootstrap`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ctx.origin },
      body: JSON.stringify({ passcode: "another-secret" }),
    });
    assert.equal(boot2.status, 409);

    // 5. Status with cookie is authenticated
    const s2 = await fetch(`${ctx.baseUrl}/auth/status`, {
      headers: { Cookie: cookieHeader },
    });
    const j2 = await s2.json();
    assert.equal(j2.authenticated, true);
    assert.equal(j2.needsBootstrap, false);

    // 6. Cross-origin cookie mutation is rejected 403
    const evil = await fetch(`${ctx.baseUrl}/sync`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookieHeader,
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ instructions: "hijacked" }),
    });
    assert.equal(evil.status, 403);

    // 7. Same-origin sync succeeds
    const goodSync = await fetch(`${ctx.baseUrl}/sync`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookieHeader,
        Origin: ctx.origin,
      },
      body: JSON.stringify({
        instructions: "Focus DI & Puzzles",
        threads: [{ id: "t1", title: "Quant DI", role: "worker", status: "idle", nodes: [] }],
      }),
    });
    assert.equal(goodSync.status, 200);
    const stateRes = await fetch(`${ctx.baseUrl}/state`, { headers: { Cookie: cookieHeader } });
    const stateJson = await stateRes.json();
    assert.equal(stateJson.instructions, "Focus DI & Puzzles");
    assert.equal(stateJson.threads.length, 1);

    // 8. Wrong passcode login fails 401; correct passcode succeeds
    const badLogin = await fetch(`${ctx.baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ctx.origin },
      body: JSON.stringify({ passcode: "wrong-pass" }),
    });
    assert.equal(badLogin.status, 401);

    const okLogin = await fetch(`${ctx.baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ctx.origin },
      body: JSON.stringify({ passcode: "sbi-po-2027-secret" }),
    });
    assert.equal(okLogin.status, 200);
    const cookie2 = extractCookieValue(okLogin.headers.get("set-cookie") || "");

    // 9. Logout invalidates session
    await fetch(`${ctx.baseUrl}/auth/logout`, {
      method: "POST",
      headers: { Cookie: cookie2, Origin: ctx.origin },
    });
    const afterLogout = await fetch(`${ctx.baseUrl}/state`, { headers: { Cookie: cookie2 } });
    assert.equal(afterLogout.status, 401);
  } finally {
    await ctx.close();
  }
});

test("server-edge: routines CRUD, webhook auth, reminders, and schedule digest", async () => {
  const dispatched = [];
  const ctx = await startTestApp({
    hasGeminiKeys: () => true,
    dispatchBackgroundTurn: payload => {
      dispatched.push(payload);
      return { jobId: "job-test-123" };
    },
  });
  try {
    const boot = await fetch(`${ctx.baseUrl}/auth/bootstrap`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ctx.origin },
      body: JSON.stringify({ passcode: "pass-999999" }),
    });
    const cookieHeader = extractCookieValue(boot.headers.get("set-cookie") || "");

    const createR = await fetch(`${ctx.baseUrl}/routines`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({
        title: "Morning CA Quiz",
        scheduleKind: "daily",
        scheduleValue: "07:30",
        targetRole: "quant",
        notifyMode: "non_empty",
        goalPrompt: "Summarize RBI circulars and give 5 MCQs.",
      }),
    });
    assert.equal(createR.status, 201);
    const { routine } = await createR.json();
    assert.equal(routine.title, "Morning CA Quiz");
    assert.ok(routine.nextRunMs > Date.now());
    assert.ok(routine.webhookSecret);

    // Partial PUT { enabled: false } preserves existing fields and pauses
    const pauseR = await fetch(`${ctx.baseUrl}/routines/${routine.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(pauseR.status, 200);
    const { routine: paused } = await pauseR.json();
    assert.equal(paused.enabled, false);
    assert.equal(paused.title, "Morning CA Quiz");
    assert.equal(paused.targetRole, "quant");
    assert.equal(paused.notifyMode, "non_empty");
    assert.equal(paused.goalPrompt, "Summarize RBI circulars and give 5 MCQs.");

    const missingPut = await fetch(`${ctx.baseUrl}/routines/nonexistent_rtn`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(missingPut.status, 404);

    // Webhook rejects bad secret
    const badHook = await fetch(`${ctx.baseUrl}/webhooks/${routine.id}`, {
      method: "POST",
      headers: { Authorization: "Bearer wrong-secret" },
    });
    assert.equal(badHook.status, 401);

    // Webhook runs with valid secret
    const okHook = await fetch(`${ctx.baseUrl}/webhooks/${routine.id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${routine.webhookSecret}` },
    });
    assert.equal(okHook.status, 202);
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0].routineId, routine.id);

    // Schedule digest round-trip (verifies forbidden secret fields are stripped & injected into routine prompt)
    const digPut = await fetch(`${ctx.baseUrl}/workspace/schedule-digest`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({
        upcomingEvents: [{ summary: "Quant Mock", start: "2026-12-13T10:00:00Z", slot: "maths" }],
        dueTasks: [{ title: "Drill Ratio", slot: "maths" }],
        accessToken: "must-never-persist",
      }),
    });
    assert.equal(digPut.status, 200);
    const digGet = await fetch(`${ctx.baseUrl}/workspace/schedule-digest`, {
      headers: { Cookie: cookieHeader },
    });
    const digJson = await digGet.json();
    assert.equal(digJson.digest.upcomingEvents.length, 1);
    assert.equal(digJson.digest.dueTasks.length, 1);
    assert.equal(digJson.digest.accessToken, undefined);

    // Run routine manually and verify digest is injected into dispatched goalPrompt
    const runRes = await fetch(`${ctx.baseUrl}/routines/${routine.id}/run`, {
      method: "POST",
      headers: { Cookie: cookieHeader, Origin: ctx.origin },
    });
    assert.equal(runRes.status, 202);
    assert.equal(dispatched.length, 2);
    assert.match(dispatched[1].goalPrompt, /Quant Mock/);
    assert.match(dispatched[1].goalPrompt, /Drill Ratio/);

    // VAPID public key generation
    const vapidRes = await fetch(`${ctx.baseUrl}/push/vapid-public-key`, {
      headers: { Cookie: cookieHeader },
    });
    const vapidJson = await vapidRes.json();
    assert.equal(vapidRes.status, 200);
    assert.ok(vapidJson.publicKey.length > 40);

    // Reminders POST, GET, and DELETE round-trip
    const remPost = await fetch(`${ctx.baseUrl}/reminders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({ threadId: "t-quant", message: "Review DI Speed Drills", delayMs: 120_000 }),
    });
    assert.equal(remPost.status, 201);
    const remPostJson = await remPost.json();
    assert.equal(remPostJson.reminder.message, "Review DI Speed Drills");

    const remGet = await fetch(`${ctx.baseUrl}/reminders`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(remGet.status, 200);
    const remGetJson = await remGet.json();
    assert.ok(Array.isArray(remGetJson.reminders));
    assert.ok(remGetJson.reminders.some(r => r.id === remPostJson.reminder.id && r.message === "Review DI Speed Drills"));

    const remDel = await fetch(`${ctx.baseUrl}/reminders/${remPostJson.reminder.id}`, {
      method: "DELETE",
      headers: { Cookie: cookieHeader, Origin: ctx.origin },
    });
    assert.equal(remDel.status, 200);

    const remGetAfter = await fetch(`${ctx.baseUrl}/reminders`, {
      headers: { Cookie: cookieHeader },
    });
    const remGetAfterJson = await remGetAfter.json();
    assert.ok(!remGetAfterJson.reminders.some(r => r.id === remPostJson.reminder.id));
  } finally {
    await ctx.close();
  }
});
