import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createMcpRegistry } from "../server-mcp.mjs";
import { createBackgroundJobStore } from "../server-jobs.mjs";

function makeTempWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aikb-mcp-test-"));
  fs.mkdirSync(path.join(dir, "tracker"), { recursive: true });
  fs.writeFileSync(path.join(dir, "tracker", "mistakes.md"), "# Mistake Notes\n- Watch denominator in Ratio DI.", "utf8");
  return dir;
}

test("server-mcp: built-in study-actions discovers tools/resources, writes safely inside tracker/, and reads resources", async (t) => {
  const tmpDir = makeTempWorkspace();
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const reg = createMcpRegistry({ rootDir: tmpDir, persistRelPath: ".data/mcp.json" });
  const initial = reg.listPublic();
  const builtin = initial.find(c => c.id === "study-actions");
  assert.ok(builtin);
  assert.equal(builtin.builtIn, true);
  assert.equal(builtin.tools.length, 7);
  assert.equal(builtin.resources.length, 2);

  let hookedReminder = null;
  let hookedRoutine = null;
  let hookedFollowup = null;
  reg.setDuetHooks({
    createReminder: p => { hookedReminder = p; return { id: "rem-1", ...p, fireAtMs: Date.now() + 60000 }; },
    upsertRoutine: p => { hookedRoutine = p; return { id: "rtn-1", ...p }; },
    scheduleFollowup: p => { hookedFollowup = p; return { id: "fu-1", ...p, dueAtMs: Date.now() + 1800000 }; },
  });

  // Built-in write tool persists inside tracker/mcp-study-log.json
  const writeScore = await reg.executeTool("study-actions", "log_mock_scorecard", {
    title: "Oliveboard Prelims #4",
    section: "Quant",
    score: 26.25,
    maxScore: 35,
    note: "Review boat & stream relative speed",
  });
  assert.match(writeScore.content[0].text, /26\.25\/35/);

  const writeAction = await reg.executeTool("study-actions", "log_study_action", {
    subject: "Quant",
    topic: "Time & Distance",
    action: "Solve 15 downstream trap sets under 10m",
  });
  assert.match(writeAction.content[0].text, /Time & Distance/);

  await reg.executeTool("study-actions", "schedule_duet_checkin", {
    message: "Revise boat speed traps",
    delayMinutes: 30,
  });
  assert.equal(hookedReminder?.message, "Revise boat speed traps");

  await reg.executeTool("study-actions", "schedule_duet_followup", {
    prompt: "Review Quant Sectional errors",
    reason: "Post-drill mock review",
    delayMinutes: 45,
  });
  assert.equal(hookedFollowup?.reason, "Post-drill mock review");
  assert.equal(hookedFollowup?.delayMinutes, 45);

  await reg.executeTool("study-actions", "upsert_study_routine", {
    title: "Evening Quant",
    goalPrompt: "Drill 5 DI tables",
    scheduleKind: "daily",
    scheduleValue: "20:00",
  });
  assert.equal(hookedRoutine?.title, "Evening Quant");

  // Read tool & resource inspection reflect persisted entries
  const backlog = await reg.executeTool("study-actions", "list_study_backlog", { subject: "Quant" });
  assert.match(backlog.content[0].text, /"mockScoresCount": 1/);
  assert.match(backlog.content[0].text, /"studyActionsCount": 1/);

  const resScores = await reg.readResource("study-actions", "study://mock-scores");
  assert.match(resScores.contents[0].text, /Oliveboard Prelims #4/);

  const resRadar = await reg.readResource("study-actions", "study://weak-radar");
  assert.match(resRadar.contents[0].text, /Watch denominator in Ratio DI/);

  // Toggle writePolicy=deny blocks write tools cleanly
  reg.toggleConnector("study-actions", { writePolicy: "deny" });
  await assert.rejects(
    () => reg.executeTool("study-actions", "log_study_action", { subject: "English", topic: "Tenses", action: "Drill" }),
    /blocked by connector policy/i
  );

  // Built-in connector cannot be removed
  assert.throws(() => reg.removeConnector("study-actions"), /cannot be deleted/i);
});

test("server-mcp: Streamable HTTP connector discovers tools/resources and executes tool calls over local test HTTP server", async (t) => {
  const tmpDir = makeTempWorkspace();
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const mockServer = http.createServer((req, res) => {
    let raw = "";
    req.on("data", chunk => { raw += chunk; });
    req.on("end", () => {
      const msg = JSON.parse(raw || "{}");
      res.setHeader("Mcp-Session-Id", "sess-test-42");
      if (msg.method === "notifications/initialized") {
        res.writeHead(202);
        res.end();
        return;
      }
      if (msg.method === "initialize") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-03-26", serverInfo: { name: "MockHttpMcp" } } }));
        return;
      }
      if (msg.method === "tools/list") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            tools: [
              {
                name: "fetch_rbi_circular",
                description: "Fetch mock RBI circular summary",
                annotations: { readOnlyHint: true },
                inputSchema: { type: "object", properties: { topic: { type: "string" } }, required: ["topic"] },
              },
            ],
          },
        }));
        return;
      }
      if (msg.method === "resources/list") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { resources: [{ uri: "rbi://circulars/2026", name: "2026 Circulars", mimeType: "text/markdown" }] },
        }));
        return;
      }
      if (msg.method === "tools/call") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.end(`data: ${JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { content: [{ type: "text", text: `Circular summary for ${msg.params?.arguments?.topic}` }] },
        })}\n\n`);
        return;
      }
      if (msg.method === "resources/read") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { contents: [{ uri: msg.params?.uri, mimeType: "text/markdown", text: "# Priority Sector 2026" }] },
        }));
      }
    });
  });

  await new Promise(resolve => mockServer.listen(0, "127.0.0.1", resolve));
  t.after(() => mockServer.close());
  const port = mockServer.address().port;

  const reg = createMcpRegistry({ rootDir: tmpDir, persistRelPath: ".data/mcp.json", allowLocalhost: true });
  const added = await reg.upsertConnector({
    name: "RBI Circular Feed",
    transport: "streamable_http",
    endpoint: `http://127.0.0.1:${port}/mcp`,
    authToken: "top-secret-token",
  });
  assert.equal(added.discoveryError, "");
  assert.equal(added.connector.status, "connected");
  assert.equal(added.connector.hasAuth, true);
  assert.equal("authToken" in added.connector, false);
  assert.equal(added.connector.tools[0].name, "fetch_rbi_circular");
  assert.equal(added.connector.resources[0].uri, "rbi://circulars/2026");

  const toolOut = await reg.executeTool(added.connector.id, "fetch_rbi_circular", { topic: "PSL" });
  assert.match(toolOut.content[0].text, /Circular summary for PSL/);

  const resOut = await reg.readResource(added.connector.id, "rbi://circulars/2026");
  assert.match(resOut.contents[0].text, /Priority Sector 2026/);
});

test("server-mcp & server-jobs: stdio MCP connector handshake/execution and jobStore pause/resume approval lifecycle", async (t) => {
  const tmpDir = makeTempWorkspace();
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const fixtureScript = path.join(tmpDir, "fake-stdio-mcp.mjs");
  fs.writeFileSync(
    fixtureScript,
    `
    import readline from "readline";
    const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    rl.on("line", line => {
      if (!line.trim()) return;
      const msg = JSON.parse(line);
      if (msg.method === "initialize") {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-03-26" } }) + "\\n");
      } else if (msg.method === "tools/list") {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "get_flash_summary", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: { q: { type: "string" } } } }] } }) + "\\n");
      } else if (msg.method === "resources/list") {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { resources: [] } }) + "\\n");
      } else if (msg.method === "tools/call") {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "Stdio OK: " + (msg.params?.arguments?.q || "") }] } }) + "\\n");
      }
    });
    `,
    "utf8"
  );

  const reg = createMcpRegistry({ rootDir: tmpDir, persistRelPath: ".data/mcp.json" });
  const added = await reg.upsertConnector({
    name: "Local Stdio Test",
    transport: "stdio",
    command: "node",
    args: [fixtureScript],
  });
  assert.equal(added.discoveryError, "");
  assert.equal(added.connector.status, "connected");
  assert.equal(added.connector.tools[0].name, "get_flash_summary");

  const execRes = await reg.executeTool(added.connector.id, "get_flash_summary", { q: "Basel III" });
  assert.equal(execRes.content[0].text, "Stdio OK: Basel III");

  // Pending approval one-time consumption
  reg.savePendingApproval("appr-99", { kind: "chat", round: 1 });
  assert.equal(reg.consumePendingApproval("appr-99")?.round, 1);
  assert.equal(reg.consumePendingApproval("appr-99"), null);

  // server-jobs pause / resume approval state
  const jobStore = createBackgroundJobStore();
  jobStore.createJob({ jobId: "job-pause-1", kind: "chat" });
  const pausedSnap = jobStore.pauseJobForApproval("job-pause-1", {
    pendingToolAction: { approvalId: "appr-1", rawToolName: "log_mock_scorecard" },
    pausedLoopState: { round: 2 },
    meta: { model: "gemini-4-hydrogen" },
  });
  assert.equal(pausedSnap.status, "waiting_approval");
  assert.equal(pausedSnap.pendingToolAction.rawToolName, "log_mock_scorecard");

  const resumed = jobStore.resumeJobFromPause("job-pause-1");
  assert.equal(resumed.job.status, "running");
  assert.equal(resumed.pausedLoopState.round, 2);
});

test("server-mcp & server-jobs: AES-GCM encryption at rest for MCP tokens, SQLite approval state, and durable job survival across restarts", async (t) => {
  const tmpDir = makeTempWorkspace();
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  let seenAuthHeader = "";
  const mockServer = http.createServer((req, res) => {
    seenAuthHeader = String(req.headers.authorization || "");
    let raw = "";
    req.on("data", c => { raw += c; });
    req.on("end", () => {
      const msg = JSON.parse(raw || "{}");
      if (msg.method === "notifications/initialized") {
        res.writeHead(202);
        res.end();
        return;
      }
      if (msg.method === "initialize") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-03-26" } }));
        return;
      }
      if (msg.method === "tools/list") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "ping_secure", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: {} } }] } }));
        return;
      }
      if (msg.method === "resources/list") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { resources: [] } }));
        return;
      }
      if (msg.method === "tools/call") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "pong-authenticated" }] } }));
      }
    });
  });

  await new Promise(resolve => mockServer.listen(0, "127.0.0.1", resolve));
  t.after(() => mockServer.close());
  const port = mockServer.address().port;
  const dbPath = path.join(tmpDir, ".data", "workspace-local.sqlite");

  // 1. First instance saves HTTP connector with secret authToken & saves pending approval
  const reg1 = createMcpRegistry({
    rootDir: tmpDir,
    persistRelPath: ".data/mcp.json",
    approvalDbPath: dbPath,
    allowLocalhost: true,
  });
  const added = await reg1.upsertConnector({
    name: "Vaulted HTTP MCP",
    transport: "streamable_http",
    endpoint: `http://127.0.0.1:${port}/mcp`,
    authToken: "ultra-secret-bearer-token-8899",
  });
  assert.equal(added.connector.status, "connected");
  reg1.savePendingApproval("appr-persist-1", { kind: "chat", round: 3 });

  // Disk file MUST NOT contain plaintext token, MUST contain enc:v1: encryptedSecrets
  const persistedJsonRaw = fs.readFileSync(path.join(tmpDir, ".data", "mcp.json"), "utf8");
  assert.ok(!persistedJsonRaw.includes("ultra-secret-bearer-token-8899"), "Plaintext authToken leaked to disk!");
  assert.match(persistedJsonRaw, /"encryptedSecrets":\s*"enc:v1:/);
  reg1.close();

  // 2. Fresh instance (simulating server restart) decrypts secrets and retains SQLite pending approval
  seenAuthHeader = "";
  const reg2 = createMcpRegistry({
    rootDir: tmpDir,
    persistRelPath: ".data/mcp.json",
    approvalDbPath: dbPath,
    allowLocalhost: true,
  });
  t.after(() => reg2.close());
  const pubList = reg2.listPublic();
  const vaulted = pubList.find(c => c.id === added.connector.id);
  assert.equal(vaulted.hasAuth, true);
  assert.equal(vaulted.authHeaderName, "Authorization");

  const out = await reg2.executeTool(added.connector.id, "ping_secure", {});
  assert.equal(out.content[0].text, "pong-authenticated");
  assert.equal(seenAuthHeader, "Bearer ultra-secret-bearer-token-8899");

  assert.equal(reg2.consumePendingApproval("appr-persist-1")?.round, 3);
  assert.equal(reg2.consumePendingApproval("appr-persist-1"), null);

  // 3. Background job SQLite persistence & restart behavior
  const jobs1 = createBackgroundJobStore({ dbPath });
  jobs1.createJob({ jobId: "job-crashed-run", kind: "chat", threadId: "t1" });
  jobs1.createJob({ jobId: "job-paused-survive", kind: "chat", threadId: "t2" });
  jobs1.pauseJobForApproval("job-paused-survive", {
    pendingToolAction: { approvalId: "appr-job-2", rawToolName: "ws_tasks_upsert", dlpWarning: "UPI notice" },
    pausedLoopState: { round: 2, threadRole: "worker" },
    meta: { model: "gemini-4-hydrogen" },
  });
  jobs1.close();

  const jobs2 = createBackgroundJobStore({ dbPath });
  t.after(() => jobs2.close());
  const crashed = jobs2.getJob("job-crashed-run");
  assert.equal(crashed.status, "error");
  assert.match(crashed.error, /server restart/i);

  const waiting = jobs2.getJob("job-paused-survive");
  assert.equal(waiting.status, "waiting_approval");
  assert.equal(waiting.pendingToolAction.dlpWarning, "UPI notice");
  const resumed2 = jobs2.resumeJobFromPause("job-paused-survive");
  assert.equal(resumed2.job.status, "running");
  assert.equal(resumed2.pausedLoopState.round, 2);
});

