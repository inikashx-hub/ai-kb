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

test("server-edge P1: allowedConnectors scoping, GET /api/edge/quota, and 429 autonomous quota gating with override", async () => {
  const dispatched = [];
  const ctx = await startTestApp({
    hasGeminiKeys: () => true,
    quotaPolicy: {
      max5hTotal: 5,
      max5hAutonomous: 1,
      max24hTotal: 10,
      max24hAutonomous: 4,
    },
    dispatchBackgroundTurn: payload => {
      dispatched.push(payload);
      return { jobId: `job-scoped-${dispatched.length}` };
    },
  });
  try {
    const boot = await fetch(`${ctx.baseUrl}/auth/bootstrap`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ctx.origin },
      body: JSON.stringify({ passcode: "p1-edge-pass" }),
    });
    const cookieHeader = extractCookieValue(boot.headers.get("set-cookie") || "");

    // Create scoped routine restricted to kb + workspace
    const createR = await fetch(`${ctx.baseUrl}/routines`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({
        title: "Scoped Quant Check",
        scheduleKind: "daily",
        scheduleValue: "08:00",
        targetRole: "quant",
        allowedConnectors: ["kb", "workspace"],
        goalPrompt: "Audit Ratio traps.",
      }),
    });
    assert.equal(createR.status, 201);
    const { routine } = await createR.json();
    assert.deepEqual(routine.allowedConnectors, ["kb", "workspace"]);

    // First manual run succeeds & forwards allowedConnectors + isAutonomous
    const run1 = await fetch(`${ctx.baseUrl}/routines/${routine.id}/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({}),
    });
    assert.equal(run1.status, 202);
    assert.deepEqual(dispatched[0].allowedConnectors, ["kb", "workspace"]);
    assert.equal(dispatched[0].isAutonomous, true);

    // Record usage so 5h autonomous budget (1) is exhausted, verify GET /api/edge/quota & 429 gate
    ctx.edge.recordQuotaUsage({ kind: "autonomous", model: "gemini-4-hydrogen", role: "worker" });
    const qRes = await fetch(`${ctx.baseUrl}/quota`, { headers: { Cookie: cookieHeader } });
    assert.equal(qRes.status, 200);
    const qJson = await qRes.json();
    assert.equal(qJson.quota.allowAutonomous, false);
    assert.equal(qJson.quota.tier, "exhausted");

    const blockedRun = await fetch(`${ctx.baseUrl}/routines/${routine.id}/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({}),
    });
    assert.equal(blockedRun.status, 429);
    const blockedJson = await blockedRun.json();
    assert.equal(blockedJson.quotaExceeded, true);

    // Explicit overrideQuota: true bypasses pause once
    const forcedRun = await fetch(`${ctx.baseUrl}/routines/${routine.id}/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({ overrideQuota: true }),
    });
    assert.equal(forcedRun.status, 202);
    assert.equal(dispatched.length, 2);
  } finally {
    await ctx.close();
  }
});

test("server-edge P2: Outbox queue CRUD, Follow-ups scheduling, and Local Node 18h lease renew/revoke", async () => {
  const ctx = await startTestApp({
    hasGeminiKeys: () => true,
  });

  try {
    const bootRes = await fetch(`${ctx.baseUrl}/auth/bootstrap`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ctx.origin },
      body: JSON.stringify({ passcode: "StudyPass2027!" }),
    });
    assert.equal(bootRes.status, 201);
    const setCookie = bootRes.headers.get("set-cookie") || "";
    const cookieHeader = setCookie.split(";")[0];

    // 1. Outbox REST CRUD
    const outboxPost = await fetch(`${ctx.baseUrl}/outbox`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({
        title: "SBI PO English Mastery Summary",
        summary: "15 high-frequency adjectives mastered.",
        kind: "study",
        threadId: "t-english",
        contentPreview: "Adjectives list...",
        artifacts: [{ id: "art-adj", title: "Adjectives Card", type: "markdown" }],
      }),
    });
    assert.equal(outboxPost.status, 201);
    const obPostJson = await outboxPost.json();
    assert.ok(obPostJson.item.id);
    assert.equal(obPostJson.item.status, "unread");

    const outboxGet = await fetch(`${ctx.baseUrl}/outbox`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(outboxGet.status, 200);
    const obGetJson = await outboxGet.json();
    assert.equal(obGetJson.items.length, 1);
    assert.equal(obGetJson.summary.count, 1);

    const markRead = await fetch(`${ctx.baseUrl}/outbox/${obPostJson.item.id}/read`, {
      method: "POST",
      headers: { Cookie: cookieHeader, Origin: ctx.origin },
    });
    assert.equal(markRead.status, 200);
    const markReadJson = await markRead.json();
    assert.equal(markReadJson.status, "read");

    const markDismiss = await fetch(`${ctx.baseUrl}/outbox/${obPostJson.item.id}/dismiss`, {
      method: "POST",
      headers: { Cookie: cookieHeader, Origin: ctx.origin },
    });
    assert.equal(markDismiss.status, 200);

    const outboxAfterDismiss = await fetch(`${ctx.baseUrl}/outbox`, {
      headers: { Cookie: cookieHeader },
    });
    const obAfterDismissJson = await outboxAfterDismiss.json();
    assert.equal(obAfterDismissJson.items.length, 0);

    // 2. Follow-Ups REST CRUD
    const fuPost = await fetch(`${ctx.baseUrl}/followups`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({
        prompt: "Review quadratic equations drill performance",
        reason: "Post-drill check",
        delayMinutes: 60,
        threadId: "t-quant",
      }),
    });
    assert.equal(fuPost.status, 201);
    const fuPostJson = await fuPost.json();
    assert.ok(fuPostJson.followup.id);
    assert.equal(fuPostJson.followup.reason, "Post-drill check");

    const fuGet = await fetch(`${ctx.baseUrl}/followups`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(fuGet.status, 200);
    const fuGetJson = await fuGet.json();
    assert.equal(fuGetJson.followups.length, 1);

    const fuDel = await fetch(`${ctx.baseUrl}/followups/${fuPostJson.followup.id}`, {
      method: "DELETE",
      headers: { Cookie: cookieHeader, Origin: ctx.origin },
    });
    assert.equal(fuDel.status, 200);

    // 3. Local Companion Node Lease & Command Validation
    const nodeStatusInitial = await fetch(`${ctx.baseUrl}/node/status`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(nodeStatusInitial.status, 200);
    const initNodeJson = await nodeStatusInitial.json();
    assert.equal(initNodeJson.lease.status, "unpaired");

    const nodePair = await fetch(`${ctx.baseUrl}/node/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({
        nodeName: "Study MacBook Air",
        platform: "darwin",
      }),
    });
    assert.equal(nodePair.status, 201);
    const nodePairJson = await nodePair.json();
    assert.equal(nodePairJson.node.nodeName, "Study MacBook Air");
    assert.equal(nodePairJson.lease.status, "active");
    assert.ok(nodePairJson.lease.remainingMs > 17 * 3600_000);

    const cmdCheckGit = await fetch(`${ctx.baseUrl}/node/validate-command`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({ command: "git diff" }),
    });
    assert.equal(cmdCheckGit.status, 200);
    const cmdGitJson = await cmdCheckGit.json();
    assert.equal(cmdGitJson.safe, true);

    const cmdCheckDangerous = await fetch(`${ctx.baseUrl}/node/validate-command`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({ command: "rm -rf /" }),
    });
    const cmdDangJson = await cmdCheckDangerous.json();
    assert.equal(cmdDangJson.safe, false);
    assert.equal(cmdDangJson.isDangerous, true);

    const nodeRenew = await fetch(`${ctx.baseUrl}/node/renew-lease`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({ nodeId: nodePairJson.node.nodeId }),
    });
    assert.equal(nodeRenew.status, 200);
    const nodeRenewJson = await nodeRenew.json();
    assert.equal(nodeRenewJson.lease.status, "active");

    const nodeRevoke = await fetch(`${ctx.baseUrl}/node/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({ nodeId: nodePairJson.node.nodeId }),
    });
    assert.equal(nodeRevoke.status, 200);

    // 4. Verify getFullState exposes outbox, followups, and companionNode
    const stateRes = await fetch(`${ctx.baseUrl}/state`, {
      headers: { Cookie: cookieHeader },
    });
    const stateJson = await stateRes.json();
    assert.ok(Array.isArray(stateJson.outbox));
    assert.ok(Array.isArray(stateJson.followups));
    assert.ok(stateJson.companionNode);
    assert.equal(stateJson.companionNode.lease.status, "revoked");
  } finally {
    await ctx.close();
  }
});

test("server-edge P0: ws-ticket single-use validation, onBroadcast events, and HTML DOM anchors parity", async () => {
  const events = [];
  const ctx = await startTestApp({
    onBroadcast: evt => events.push(evt),
  });
  try {
    const boot = await fetch(`${ctx.baseUrl}/auth/bootstrap`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ctx.origin },
      body: JSON.stringify({ passcode: "p0-ws-test-99" }),
    });
    assert.equal(boot.status, 201);
    const cookieHeader = extractCookieValue(boot.headers.get("set-cookie") || "");

    const unauthTicket = await fetch(`${ctx.baseUrl}/ws-ticket`, {
      method: "POST",
      headers: { Origin: ctx.origin },
    });
    assert.equal(unauthTicket.status, 401);

    const ticketRes = await fetch(`${ctx.baseUrl}/ws-ticket`, {
      method: "POST",
      headers: { Cookie: cookieHeader, Origin: ctx.origin },
    });
    assert.equal(ticketRes.status, 200);
    const ticketJson = await ticketRes.json();
    assert.ok(ticketJson.ticket);
    assert.equal(ctx.edge.consumeWsTicket(ticketJson.ticket), true);
    assert.equal(ctx.edge.consumeWsTicket(ticketJson.ticket), false);
    assert.equal(ctx.edge.consumeWsTicket("bad-ticket"), false);

    await fetch(`${ctx.baseUrl}/outbox`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({ title: "Quant Brief", summary: "Summary text", kind: "study" }),
    });
    await fetch(`${ctx.baseUrl}/followups`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({ prompt: "Check DI set", reason: "Check-in", delayMinutes: 15 }),
    });
    await fetch(`${ctx.baseUrl}/node/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin },
      body: JSON.stringify({ nodeName: "Test Laptop", platform: "linux" }),
    });

    const types = new Set(events.map(e => e.type));
    assert.equal(types.has("outbox_updated"), true);
    assert.equal(types.has("followup_updated"), true);
    assert.equal(types.has("node_updated"), true);

    const fsMod = await import("node:fs");
    const pathMod = await import("node:path");
    for (const rel of ["web/template.html", "index.html"]) {
      const html = fsMod.readFileSync(pathMod.resolve(process.cwd(), rel), "utf8");
      for (const anchor of [
        'id="tasksQuotaBanner"',
        'id="tasksOutboxList"',
        'id="tasksFollowupsList"',
        'id="tasksFollowupForm"',
        'id="makeRoutineScopeConnectors"',
        'name="makeRoutineConnector"',
        'id="authCompanionNodePanel"',
        'id="nodePairBtn"',
        'id="tasksStandingRulesBlock"',
        'id="tasksStandingSaveBtn"',
        'id="tutorMcpOpenStandingRulesBtn"',
      ]) {
        assert.ok(html.includes(anchor), `${rel} missing ${anchor}`);
      }
    }
  } finally {
    await ctx.close();
  }
});

test("server-edge: Standing Rules CRUD, hard-block 403 enforcement, taint suspension, and evaluate endpoint", async () => {
  const ctx = await startTestApp();
  try {
    const boot = await fetch(`${ctx.baseUrl}/auth/bootstrap`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ctx.origin },
      body: JSON.stringify({ passcode: "standing-rules-pass", label: "Desk" }),
    });
    assert.equal(boot.status, 201);
    const cookieHeader = extractCookieValue(boot.headers.get("set-cookie") || "");
    const headers = { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin };

    // 1. Reject hard-blocked categories with 403 (financial, destructive, credential, external_send)
    for (const badRule of [
      { toolName: "ws_gmail_send_draft", category: "workspace", workspaceSlot: "misc" },
      { toolName: "mcp__stripe__stripe_charge", category: "mcp", connectorId: "stripe" },
      { toolName: "mcp__notion__delete_page", category: "mcp", connectorId: "notion", predicates: { argEquals: { page_id: "p1" } } },
      { toolName: "web_interactive_step", category: "browser", predicates: { urlOrigin: "https://auth.example.com", argPrefix: { selector: "input[type=\"password\"]" } } },
    ]) {
      const rej = await fetch(`${ctx.baseUrl}/standing-rules`, {
        method: "POST",
        headers,
        body: JSON.stringify(badRule),
      });
      assert.equal(rej.status, 403, `Expected 403 for ${badRule.toolName}`);
      const rejJson = await rej.json();
      assert.equal(rejJson.hardBlocked, true);
    }

    // 2. Create a scoped rule for ws_drive_save_note in maths slot
    const createRes = await fetch(`${ctx.baseUrl}/standing-rules`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        label: "Maths Drive Notes",
        category: "workspace",
        toolName: "ws_drive_save_note",
        workspaceSlot: "maths",
        predicates: { argPrefix: { folder: "SBI PO" } },
        ttlMode: "permanent",
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.ok, true);
    assert.equal(created.rule.toolName, "ws_drive_save_note");
    const ruleId = created.rule.id;

    // 3. Evaluate matching clean action -> auto_approve
    const cleanEval = await fetch(`${ctx.baseUrl}/standing-rules/evaluate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        toolName: "ws_drive_save_note",
        workspaceSlot: "maths",
        args: { slot: "maths", folder: "SBI PO/Quant", title: "Ratio" },
        taintedReasons: [],
      }),
    });
    assert.equal(cleanEval.status, 200);
    const cleanJson = await cleanEval.json();
    assert.equal(cleanJson.evaluation.decision, "auto_approve");
    assert.equal(cleanJson.evaluation.matchedRule.id, ruleId);

    // 4. Evaluate same action on tainted turn -> require_hitl + taintedSuspended
    const taintedEval = await fetch(`${ctx.baseUrl}/standing-rules/evaluate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        toolName: "ws_drive_save_note",
        workspaceSlot: "maths",
        args: { slot: "maths", folder: "SBI PO/Quant", title: "Ratio" },
        taintedReasons: ["web_browse_extract: https://untrusted.example.com"],
      }),
    });
    assert.equal(taintedEval.status, 200);
    const taintedJson = await taintedEval.json();
    assert.equal(taintedJson.evaluation.decision, "require_hitl");
    assert.equal(taintedJson.evaluation.taintedSuspended, true);

    // 5. Toggle pause, verify state includes standingRules, and delete
    const toggleRes = await fetch(`${ctx.baseUrl}/standing-rules/${encodeURIComponent(ruleId)}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(toggleRes.status, 200);
    const toggled = await toggleRes.json();
    assert.equal(toggled.rule.enabled, false);

    const stateRes = await fetch(`${ctx.baseUrl}/state`, { headers: { Cookie: cookieHeader } });
    assert.equal(stateRes.status, 200);
    const stateJson = await stateRes.json();
    assert.ok(Array.isArray(stateJson.standingRules?.rules));
    assert.equal(stateJson.standingRules.rules.length, 1);

    const delRes = await fetch(`${ctx.baseUrl}/standing-rules/${encodeURIComponent(ruleId)}`, {
      method: "DELETE",
      headers,
    });
    assert.equal(delRes.status, 200);
    const listAfter = await (await fetch(`${ctx.baseUrl}/standing-rules`, { headers: { Cookie: cookieHeader } })).json();
    assert.equal(listAfter.rules.length, 0);
  } finally {
    await ctx.close();
  }
});

test("server-edge: encrypted Workspace token vault, autonomous routine hydration, zero secret leakage, and 401 expiry notification", async () => {
  const dispatched = [];
  const events = [];
  const ctx = await startTestApp({
    hasGeminiKeys: () => true,
    onBroadcast: evt => events.push(evt),
    dispatchBackgroundTurn: payload => {
      dispatched.push(payload);
      return { jobId: `job-vault-${dispatched.length}` };
    },
    fetchImpl: async (url, init = {}) => {
      // Mock Google Workspace endpoint: 401 unauthorized to verify authExpired detection
      if (String(url).includes("googleapis.com")) {
        return new Response(JSON.stringify({
          error: { code: 401, message: "Invalid Credentials: token has been expired or revoked" }
        }), { status: 401, headers: { "Content-Type": "application/json" } });
      }
      return new Response("{}", { status: 200 });
    },
  });

  try {
    const boot = await fetch(`${ctx.baseUrl}/auth/bootstrap`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ctx.origin },
      body: JSON.stringify({ passcode: "vault-edge-pass-2027", label: "DevLab" }),
    });
    assert.equal(boot.status, 201);
    const cookieHeader = extractCookieValue(boot.headers.get("set-cookie") || "");
    const headers = { "Content-Type": "application/json", Cookie: cookieHeader, Origin: ctx.origin };

    // 1. Unauthenticated or cross-origin access rejected
    const unauthPost = await fetch(`${ctx.baseUrl}/workspace/tokens`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slot: "maths", accessToken: "ya29.unauth-token-12345678" }),
    });
    assert.equal(unauthPost.status, 401);

    const evilOriginPost = await fetch(`${ctx.baseUrl}/workspace/tokens`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader, Origin: "https://evil.attacker.com" },
      body: JSON.stringify({ slot: "maths", accessToken: "ya29.evil-token-12345678" }),
    });
    assert.equal(evilOriginPost.status, 403);

    // 2. Authenticated POST /workspace/tokens stores encrypted token
    const postRes = await fetch(`${ctx.baseUrl}/workspace/tokens`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        syncDigest: false,
        slots: [
          {
            slot: "maths",
            accessToken: "ya29.maths-vaulted-token-abcdef123456",
            expiresInSec: 3500,
            email: "maths.prof@gmail.com",
            displayName: "Maths Professor",
          },
          {
            slot: "english",
            accessToken: "ya29.english-vaulted-token-ghijkl789012",
            expiresInSec: 3500,
            email: "english.prof@gmail.com",
            displayName: "English Professor",
          },
        ],
      }),
    });
    assert.equal(postRes.status, 200);
    const postJson = await postRes.json();
    assert.equal(postJson.ok, true);
    assert.deepEqual(postJson.updatedSlots, ["maths", "english"]);

    // 3. Status endpoint and state endpoint NEVER expose accessToken
    const statusRes = await fetch(`${ctx.baseUrl}/workspace/tokens/status`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    const rawStatusText = JSON.stringify(statusJson);
    assert.equal(rawStatusText.includes("ya29.maths-vaulted"), false);
    assert.equal(rawStatusText.includes("ya29.english-vaulted"), false);
    assert.equal(rawStatusText.includes("accessToken"), false);

    const mathsSlot = statusJson.slots.find(s => s.slot === "maths");
    assert.equal(mathsSlot.connected, true);
    assert.equal(mathsSlot.vaultBacked, true);
    assert.equal(mathsSlot.email, "maths.prof@gmail.com");

    const stateRes = await fetch(`${ctx.baseUrl}/state`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(stateRes.status, 200);
    const stateJson = await stateRes.json();
    const rawStateText = JSON.stringify(stateJson);
    assert.equal(rawStateText.includes("ya29.maths-vaulted"), false);
    assert.ok(Array.isArray(stateJson.workspaceVault));
    assert.equal(stateJson.workspaceVault.find(s => s.slot === "maths")?.connected, true);

    // 4. Inspect raw SQLite table: must be encrypted ciphertext enc:v1:
    const metaRow = ctx.edge.db.prepare("SELECT value FROM workspace_meta WHERE key = ?").get("workspaceTokenVaultEnc");
    assert.ok(metaRow?.value);
    assert.match(metaRow.value, /^enc:v1:/);
    assert.equal(metaRow.value.includes("ya29.maths-vaulted"), false);

    // 5. Create a routine and trigger it without any HTTP headers -> vault tokens must hydrate into background turn
    const createR = await fetch(`${ctx.baseUrl}/routines`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "Autonomous Quant Sync",
        scheduleKind: "daily",
        scheduleValue: "09:00",
        targetRole: "quant",
        goalPrompt: "Analyze quant blocks.",
      }),
    });
    assert.equal(createR.status, 201);
    const { routine } = await createR.json();

    const runRes = await fetch(`${ctx.baseUrl}/routines/${routine.id}/run`, {
      method: "POST",
      headers: { Cookie: cookieHeader, Origin: ctx.origin },
      // Notice: NO X-Google-Workspace-Tokens header sent!
    });
    assert.equal(runRes.status, 202);
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0].workspaceTokens?.maths, "ya29.maths-vaulted-token-abcdef123456");
    assert.equal(dispatched[0].workspaceTokens?.english, "ya29.english-vaulted-token-ghijkl789012");

    // 6. Test sync-digest with mock Google 401 -> automatically marks expired and dispatches workspace_auth_expired notification
    const syncDigRes = await fetch(`${ctx.baseUrl}/workspace/sync-digest`, {
      method: "POST",
      headers,
      body: JSON.stringify({ force: true }),
    });
    assert.equal(syncDigRes.status, 200);

    const statusAfter401 = await (await fetch(`${ctx.baseUrl}/workspace/tokens/status`, {
      headers: { Cookie: cookieHeader },
    })).json();
    const mathsAfter401 = statusAfter401.slots.find(s => s.slot === "maths");
    assert.equal(mathsAfter401.connected, false);
    assert.equal(mathsAfter401.needsReconnect, true);
    assert.equal(mathsAfter401.email, "maths.prof@gmail.com");

    const stateAfter401 = await (await fetch(`${ctx.baseUrl}/state`, {
      headers: { Cookie: cookieHeader },
    })).json();
    const notif = stateAfter401.notifications.find(n => n.kind === "workspace_auth_expired");
    assert.ok(notif, "Expected workspace_auth_expired notification");
    assert.match(notif.title, /Reconnect Google Workspace/);

    // 7. DELETE /workspace/tokens/:slot removes slot
    const delRes = await fetch(`${ctx.baseUrl}/workspace/tokens/english`, {
      method: "DELETE",
      headers: { Cookie: cookieHeader, Origin: ctx.origin },
    });
    assert.equal(delRes.status, 200);
    const delJson = await delRes.json();
    assert.equal(delJson.removed, true);
    const engAfterDel = delJson.slots.find(s => s.slot === "english");
    assert.equal(engAfterDel.connected, false);
    assert.equal(engAfterDel.vaultBacked, false);
  } finally {
    await ctx.close();
  }
});



