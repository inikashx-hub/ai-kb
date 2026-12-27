import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import {
  buildOutOfBandCredentialPrompt,
  compareVisualCheckSnapshots,
  runVisualUiRegressionCheck,
} from "../server-browser.mjs";
import {
  buildCredentialPromptDescriptor,
  buildUnifiedTasksSnapshot,
} from "../web/lib/coding-session-core.mjs";
import { parseSlashCommand } from "../web/lib/project-core.mjs";
import { registerBrowserTakeoverRoutes } from "../dist/server/routes/browser-takeover.js";
import { registerSandboxCodingRoutes } from "../dist/server/routes/sandbox-coding.js";

test("phase-6(3): visual UI regression checks and out-of-band credential prompt helpers", async () => {
  const prompt = buildOutOfBandCredentialPrompt({
    sessionId: "bs_login 1",
    url: "https://app.example.com/login?next=/dashboard",
    allowedOrigins: ["javascript:alert(1)", "https://app.example.com"],
    fields: ["username", "password", "evil_field"],
    reason: "login_wall_detected",
  });
  assert.equal(prompt.sessionId, "bs_login_1");
  assert.equal(prompt.origin, "https://app.example.com");
  assert.deepEqual(prompt.allowedOrigins, ["https://app.example.com"]);
  assert.deepEqual(prompt.fields, ["username", "password"]);
  assert.equal(prompt.requiresOutOfBandForm, true);
  assert.equal(prompt.echoedToChat, false);

  const desc = buildCredentialPromptDescriptor({
    sessionId: "bs_2",
    url: "https://staging.example.com/mfa",
    fields: ["totp", "invalid"],
  });
  assert.equal(desc.origin, "https://staging.example.com");
  assert.deepEqual(desc.fields, ["totp"]);
  assert.equal(desc.echoedToChat, false);

  const noBase = compareVisualCheckSnapshots(null, {
    screenshotHash: "aaa",
    interactiveCount: 4,
    title: "Home",
    consoleErrors: [],
  });
  assert.equal(noBase.hasBaseline, false);
  assert.equal(noBase.regressionDetected, false);

  const same = compareVisualCheckSnapshots(
    { screenshotHash: "aaa", interactiveCount: 4, title: "Home", loginWallDetected: false },
    { screenshotHash: "aaa", interactiveCount: 4, title: "Home", loginWallDetected: false, consoleErrors: [] }
  );
  assert.equal(same.hasBaseline, true);
  assert.equal(same.regressionDetected, false);

  const drifted = compareVisualCheckSnapshots(
    { screenshotHash: "aaa", interactiveCount: 4, title: "Home", loginWallDetected: false },
    { screenshotHash: "bbb", interactiveCount: 2, title: "Error", loginWallDetected: false, consoleErrors: ["TypeError: x"] }
  );
  assert.equal(drifted.regressionDetected, true);
  assert.equal(drifted.screenshotChanged, true);
  assert.equal(drifted.domCountDelta, -2);
  assert.equal(drifted.titleChanged, true);
  assert.ok(drifted.reasons.includes("screenshot_hash_changed"));
  assert.ok(drifted.reasons.includes("console_errors:1"));

  const regOut = await runVisualUiRegressionCheck(
    {
      url: "https://portal.example.com/settings",
      sessionId: "bs_portal",
      baseline: { screenshotHash: "oldhash", interactiveCount: 5, title: "Settings", loginWallDetected: false },
    },
    {
      previewRunner: async () => ({
        ok: true,
        runner: "playwright",
        url: "https://portal.example.com/signin",
        title: "Sign in",
        sessionId: "bs_portal",
        screenshotDataUrl: "data:image/png;base64,iVBORw0KGgo=",
        interactiveElements: [{ somId: 1, label: "Password" }],
        loginWall: { detected: true, reason: "2fa_otp_required" },
      }),
    }
  );
  assert.equal(regOut.ok, true);
  assert.equal(regOut.comparison.regressionDetected, true);
  assert.ok(regOut.credentialPrompt);
  assert.equal(regOut.credentialPrompt.origin, "https://portal.example.com");
  assert.deepEqual(regOut.credentialPrompt.fields, ["totp"]);
  assert.equal(regOut.credentialPrompt.echoedToChat, false);
});

test("phase-6(3): unified /tasks snapshot and slash command aliases", () => {
  const nowMs = Date.UTC(2026, 11, 19, 12, 0, 0);
  const snap = buildUnifiedTasksSnapshot({
    workspaceId: "ws-alpha",
    backgroundTasks: [
      { taskId: "bg_1", sessionId: "cs_1", kind: "code_exec_bg", label: "npm test", status: "running" },
      { taskId: "bg_2", sessionId: "cs_1", kind: "async_mcp", label: "audit", status: "completed", exitCode: 0 },
    ],
    browserSessions: [
      { sessionId: "bs_auth", url: "https://idp.example.com/login", controller: "human", reason: "login_wall" },
      { sessionId: "bs_idle", url: "https://docs.example.com", controller: "agent", reason: "browse" },
    ],
    teleportBundles: [
      {
        bundleId: "tp_1",
        handoffCode: "AIKB-AAA111",
        sessionId: "cs_1",
        branch: "feat/x",
        sourceSurface: "web",
        targetSurface: "cli",
        digest: "0123456789abcdef0123456789abcdef",
        expiresAt: new Date(nowMs + 3_600_000).toISOString(),
      },
      {
        bundleId: "tp_old",
        handoffCode: "AIKB-OLD000",
        expiresAt: new Date(nowMs - 3_600_000).toISOString(),
      },
    ],
    codingSessions: [{ sessionId: "cs_1", title: "Fix auth", branch: "feat/x", worktreeEpoch: 4, isGitWorktree: true }],
    nowMs,
  });

  assert.equal(snap.counts.runningTasks, 1);
  assert.equal(snap.counts.totalTasks, 2);
  assert.equal(snap.counts.pendingCredentialPrompts, 1);
  assert.equal(snap.counts.teleportBundles, 1);
  assert.equal(snap.counts.activeSessions, 1);
  assert.equal(snap.tasks[0].canStop, true);
  assert.equal(snap.tasks[1].canStop, false);
  assert.equal(snap.credentialPrompts[0].sessionId, "bs_auth");
  assert.equal(snap.credentialPrompts[0].echoedToChat, false);
  assert.equal(snap.teleportBundles[0].cliResumeCommand, "node bin/aikb-cli.mjs resume AIKB-AAA111");
  assert.equal(snap.teleportBundles[1].expired, true);

  assert.equal(parseSlashCommand("/tasks").cmd, "tasks");
  assert.equal(parseSlashCommand("/bg").cmd, "tasks");
  assert.equal(parseSlashCommand("/jobs").cmd, "tasks");
});

test("phase-6(3): out-of-band credential endpoint never echoes secrets and /api/coding/tasks/unified isolates tenants", async () => {
  const appendedSteps = [];
  const resumedJobs = [];
  const injectedCalls = [];
  const sessions = new Map([
    [
      "bs_ws1",
      {
        sessionId: "bs_ws1",
        workspaceId: "ws-1",
        url: "https://portal.example.com/login",
        controller: "human",
        reason: "login_wall",
        runId: "run_1",
        jobId: "job_1",
      },
    ],
    [
      "bs_ws2",
      {
        sessionId: "bs_ws2",
        workspaceId: "ws-2",
        url: "https://other.example.com/login",
        controller: "human",
        reason: "login_wall",
      },
    ],
  ]);

  const ctx = {
    resolveExpressTenantAuth: async (req) => ({
      ok: true,
      workspaceId: String(req.get("x-test-ws") || "ws-1"),
      userId: "user-1",
      role: "admin",
    }),
    authorizeExpressSandboxTenantRequest: async (req) => ({
      ok: true,
      workspaceId: String(req.get("x-test-ws") || "ws-1"),
      userId: "user-1",
      role: "admin",
    }),
    verifyExpressSameOrigin: (req) => ({ ok: req.get("x-cross-site") !== "1" }),
    cacheBrowserPreview: () => {},
    resolveEffectiveGeminiKeysForWorkspace: async () => ({ keys: ["k"], hasByok: false, byokKey: "" }),
    serverRunStore: {
      appendStep: async (runId, step) => {
        appendedSteps.push({ runId, step });
      },
    },
    serverJobStore: {
      getJob: async (jobId) => ({ jobId, status: "paused_browser_takeover" }),
    },
    orchestrator: {
      launchResumedBackgroundJob: async (jobId, opts) => {
        resumedJobs.push({ jobId, opts });
        return { job: { jobId, status: "running" } };
      },
    },
    browserSessionRuntime: {
      listSessions: () => Array.from(sessions.values()),
      getSessionPublicState: (id) => sessions.get(id) || null,
      injectCredentialsIntoSession: async (id, payload) => {
        injectedCalls.push({ id, payload });
        return {
          ok: true,
          origin: payload.url,
          fieldsInjected: payload.fieldTypes,
        };
      },
    },
    codingManager: {
      getBackgroundTaskStatus: ({ workspaceId }) => ({
        ok: true,
        tasks: workspaceId === "ws-1" ? [{ taskId: "t1", sessionId: "cs_1", kind: "code_exec_bg", label: "test", status: "running" }] : [],
      }),
      listTeleportBundles: ({ workspaceId }) => ({
        ok: true,
        bundles: workspaceId === "ws-1"
          ? [{ bundleId: "tp_1", handoffCode: "AIKB-112233", branch: "main", expiresAt: new Date(Date.now() + 60_000).toISOString() }]
          : [],
      }),
      listSessions: (workspaceId) =>
        workspaceId === "ws-1" ? [{ sessionId: "cs_1", title: "Session 1", branch: "main", worktreeEpoch: 1 }] : [],
    },
  };

  const app = express();
  app.use(express.json());
  registerBrowserTakeoverRoutes(app, ctx);
  registerSandboxCodingRoutes(app, ctx);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    // 1. Cross-site rejected
    const csrfRes = await fetch(`${baseUrl}/api/browser/takeover/bs_ws1/credentials`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-cross-site": "1" },
      body: JSON.stringify({ url: "https://portal.example.com/login", allowedOrigins: ["https://portal.example.com"], password: "pw" }),
    });
    assert.equal(csrfRes.status, 403);

    // 2. Cross-tenant rejected
    const crossRes = await fetch(`${baseUrl}/api/browser/takeover/bs_ws2/credentials`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-test-ws": "ws-1" },
      body: JSON.stringify({ url: "https://other.example.com/login", allowedOrigins: ["https://other.example.com"], password: "pw" }),
    });
    assert.equal(crossRes.status, 403);

    // 3. Wildcard / mismatched allowedOrigins rejected
    const badOriginRes = await fetch(`${baseUrl}/api/browser/takeover/bs_ws1/credentials`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-test-ws": "ws-1" },
      body: JSON.stringify({ url: "https://portal.example.com/login", allowedOrigins: ["*"], password: "pw" }),
    });
    assert.equal(badOriginRes.status, 403);

    // 4. Valid out-of-band submission injects, resumes job, and NEVER echoes secrets
    const secretPassword = "SUPER_SECRET_VALUE_98765";
    const secretTotp = "654321";
    const okRes = await fetch(`${baseUrl}/api/browser/takeover/bs_ws1/credentials`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-test-ws": "ws-1" },
      body: JSON.stringify({
        url: "https://portal.example.com/login",
        allowedOrigins: ["https://portal.example.com"],
        username: "alice@example.com",
        password: secretPassword,
        totp: secretTotp,
        resumeJob: true,
      }),
    });
    assert.equal(okRes.status, 200);
    const okRaw = await okRes.text();
    assert.equal(okRaw.includes(secretPassword), false);
    assert.equal(okRaw.includes(secretTotp), false);
    assert.equal(okRaw.includes("alice@example.com"), false);
    const okJson = JSON.parse(okRaw);
    assert.equal(okJson.injected, true);
    assert.equal(okJson.echoedToChat, false);
    assert.equal(okJson.privacyMode, true);
    assert.deepEqual(okJson.fieldsInjected, ["username", "password", "totp"]);

    // Verify run logs and resumed job prompt contain ZERO secret values
    const serializedSteps = JSON.stringify(appendedSteps);
    assert.equal(serializedSteps.includes(secretPassword), false);
    assert.equal(serializedSteps.includes(secretTotp), false);
    assert.equal(resumedJobs.length, 1);
    assert.equal(JSON.stringify(resumedJobs).includes(secretPassword), false);

    // 5. Unified /tasks endpoint merges tenant-scoped tasks, prompts, sessions, and teleport bundles
    const unifiedWs1 = await (await fetch(`${baseUrl}/api/coding/tasks/unified`, { headers: { "x-test-ws": "ws-1" } })).json();
    assert.equal(unifiedWs1.ok, true);
    assert.equal(unifiedWs1.counts.runningTasks, 1);
    assert.equal(unifiedWs1.counts.pendingCredentialPrompts, 1);
    assert.equal(unifiedWs1.counts.teleportBundles, 1);
    assert.equal(unifiedWs1.credentialPrompts[0].sessionId, "bs_ws1");
    assert.equal(unifiedWs1.teleportBundles[0].handoffCode, "AIKB-112233");

    const unifiedWs2 = await (await fetch(`${baseUrl}/api/coding/tasks/unified`, { headers: { "x-test-ws": "ws-2" } })).json();
    assert.equal(unifiedWs2.counts.totalTasks, 0);
    assert.equal(unifiedWs2.counts.teleportBundles, 0);
    assert.equal(unifiedWs2.counts.pendingCredentialPrompts, 1);
    assert.equal(unifiedWs2.credentialPrompts[0].sessionId, "bs_ws2");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
