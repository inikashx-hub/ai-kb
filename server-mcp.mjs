import fs from "fs";
import path from "path";
import crypto from "node:crypto";
import { spawn } from "child_process";
import { DatabaseSync } from "node:sqlite";
import { makeThreadUid } from "./web/lib/project-core.mjs";
import {
  classifyMcpToolAccess,
  normalizeMcpConnectorPublic,
  parseStreamableHttpMcpBody,
  sanitizeMcpServerId,
  validateMcpEndpointUrl,
  validateStdioCommand,
} from "./web/lib/mcp-core.mjs";

const SEAL_PREFIX = "enc:v1:";

function resolveMcpSealKeyBytes({ encryptionSecret = "", persistDir = "" } = {}) {
  const envSecret = String(
    encryptionSecret ||
      process.env.MCP_ENCRYPTION_SECRET ||
      process.env.WORKSPACE_AUTH_SECRET ||
      process.env.SESSION_SIGNING_SECRET ||
      ""
  ).trim();
  if (envSecret) {
    return crypto.createHash("sha256").update(envSecret, "utf8").digest();
  }
  const keyFile = persistDir ? path.join(persistDir, ".mcp-seal.key") : "";
  if (keyFile) {
    try {
      if (fs.existsSync(keyFile)) {
        const existing = fs.readFileSync(keyFile, "utf8").trim();
        if (/^[0-9a-f]{64}$/i.test(existing)) {
          return Buffer.from(existing, "hex");
        }
      }
      if (!fs.existsSync(persistDir)) fs.mkdirSync(persistDir, { recursive: true });
      const rawHex = crypto.randomBytes(32).toString("hex");
      fs.writeFileSync(keyFile, rawHex, { encoding: "utf8", mode: 0o600 });
      return Buffer.from(rawHex, "hex");
    } catch {}
  }
  return crypto.randomBytes(32);
}

function sealSecretObjectSync(obj, keyBytes) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyBytes, iv);
  const plain = Buffer.from(JSON.stringify(obj), "utf8");
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  const combined = Buffer.concat([encrypted, tag]);
  return `${SEAL_PREFIX}${iv.toString("base64")}:${combined.toString("base64")}`;
}

function unsealSecretObjectSync(sealed, keyBytes) {
  if (typeof sealed !== "string" || !sealed.startsWith(SEAL_PREFIX)) return null;
  const parts = sealed.split(":");
  if (parts.length !== 4) return null;
  try {
    const iv = Buffer.from(parts[2], "base64");
    const combined = Buffer.from(parts[3], "base64");
    if (iv.length !== 12 || combined.length < 17) return null;
    const ct = combined.subarray(0, combined.length - 16);
    const tag = combined.subarray(combined.length - 16);
    const decipher = crypto.createDecipheriv("aes-256-gcm", keyBytes, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(plain);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

const BUILTIN_STUDY_CONNECTOR_ID = "study-actions";

const BUILTIN_TOOLS = [
  {
    name: "list_study_backlog",
    description: "List SBI PO tracker files, mistake log counts, and mock study summaries from local tracker storage.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        subject: { type: "string", description: "Optional subject filter (Quant, Reasoning, English, GA)" },
      },
    },
  },
  {
    name: "read_study_log",
    description: "Read recorded mistakes and verified mock score entries from local tracker notes and MCP study log.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional keyword or topic filter" },
        limit: { type: "integer", description: "Maximum number of entries to return (default 15)" },
      },
    },
  },
  {
    name: "log_mock_scorecard",
    description: "Record a verified SBI PO mock score or sectional score breakdown to tracker/mcp-study-log.json.",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Mock test or sectional quiz title" },
        section: { type: "string", description: "Exam section (Prelims, Mains, Quant, Reasoning, English, GA)" },
        score: { type: "number", description: "Obtained marks" },
        maxScore: { type: "number", description: "Maximum possible marks" },
        accuracyPct: { type: "number", description: "Accuracy percentage (0-100)" },
        note: { type: "string", description: "Optional takeaway or weak area focus" },
      },
      required: ["title", "section", "score", "maxScore"],
    },
  },
  {
    name: "log_study_action",
    description: "Schedule or log a focused revision action item into tracker/mcp-study-log.json.",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: {
      type: "object",
      properties: {
        subject: { type: "string", description: "Subject (Quant, Reasoning, English, GA, Interview)" },
        topic: { type: "string", description: "Target topic" },
        action: { type: "string", description: "Concrete drill or revision task" },
        targetDate: { type: "string", description: "Optional YYYY-MM-DD target date" },
      },
      required: ["subject", "topic", "action"],
    },
  },
  {
    name: "schedule_duet_checkin",
    description: "Schedule a proactive Duet study reminder check-in notification (after delayMinutes or at fireAtIso).",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: {
      type: "object",
      properties: {
        message: { type: "string", description: "Check-in reminder message shown in notification & Tasks" },
        threadId: { type: "string", description: "Optional thread ID to open when clicked" },
        delayMinutes: { type: "integer", description: "Minutes from now to fire (default 60)" },
      },
      required: ["message"],
    },
  },
  {
    name: "upsert_study_routine",
    description: "Create or update a recurring autonomous SBI PO study routine (daily HH:MM or interval minutes).",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Routine name" },
        scheduleKind: { type: "string", enum: ["daily", "interval", "webhook"], description: "Schedule trigger type" },
        scheduleValue: { type: "string", description: "HH:MM for daily or minutes for interval" },
        goalPrompt: { type: "string", description: "Autonomous instruction executed when triggered" },
        topicScope: { type: "string", description: "Optional subject or topic scope" },
      },
      required: ["title", "goalPrompt"],
    },
  },
  {
    name: "schedule_duet_followup",
    description: "Schedule a proactive agent follow-up run after delayMinutes (or at dueAtMs). Dispatches background agent check-in and queues a finished deliverable into Outbox.",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Agent prompt or instruction to execute during the follow-up" },
        reason: { type: "string", description: "Reason for follow-up (e.g., 'Review Quant Sectional errors', 'Post-drill mock review')" },
        delayMinutes: { type: "integer", description: "Minutes from now to trigger follow-up run (default 60, max 10080)" },
        threadId: { type: "string", description: "Optional thread ID to run in (default 'thread-coordinator')" },
        targetRole: { type: "string", description: "Agent role ('coordinator' or 'worker', default 'coordinator')" },
      },
      required: ["prompt"],
    },
  },
];

const BUILTIN_RESOURCES = [
  {
    uri: "study://weak-radar",
    name: "Weak Areas & Tracker Notes",
    description: "Aggregated mistakes, weak topics, and revision actions recorded in tracker/.",
    mimeType: "text/markdown",
  },
  {
    uri: "study://mock-scores",
    name: "Mock Scorecards & Actions Log",
    description: "Verified SBI PO mock scores and scheduled drills from tracker/mcp-study-log.json.",
    mimeType: "text/markdown",
  },
];

function safeReadTrackerDir(realRoot) {
  const trackerDir = path.resolve(realRoot, "tracker");
  if (!fs.existsSync(trackerDir)) return { trackerDir, files: [] };
  let realTracker;
  try {
    realTracker = fs.realpathSync(trackerDir);
  } catch {
    return { trackerDir, files: [] };
  }
  const entries = [];
  try {
    for (const name of fs.readdirSync(realTracker)) {
      const full = path.resolve(realTracker, name);
      try {
        const realFull = fs.realpathSync(full);
        if (!realFull.startsWith(realTracker + path.sep)) continue;
        const st = fs.statSync(realFull);
        if (!st.isFile() || st.size > 500_000) continue;
        if (!/\.(md|txt|json)$/i.test(name)) continue;
        entries.push({ name, path: realFull, size: st.size, mtime: st.mtime.toISOString() });
      } catch {}
    }
  } catch {}
  return { trackerDir: realTracker, files: entries };
}

function readStudyLogJson(realRoot) {
  const trackerDir = path.resolve(realRoot, "tracker");
  const logPath = path.resolve(trackerDir, "mcp-study-log.json");
  if (!fs.existsSync(logPath)) return { scores: [], actions: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(logPath, "utf8"));
    return {
      scores: Array.isArray(parsed?.scores) ? parsed.scores : [],
      actions: Array.isArray(parsed?.actions) ? parsed.actions : [],
    };
  } catch {
    return { scores: [], actions: [] };
  }
}

function writeStudyLogJson(realRoot, data) {
  const trackerDir = path.resolve(realRoot, "tracker");
  if (!fs.existsSync(trackerDir)) {
    fs.mkdirSync(trackerDir, { recursive: true });
  }
  const realTracker = fs.realpathSync(trackerDir);
  const target = path.resolve(realTracker, "mcp-study-log.json");
  if (!target.startsWith(realTracker + path.sep)) {
    throw new Error("Invalid tracker log path");
  }
  const payload = {
    updatedAt: new Date().toISOString(),
    scores: (Array.isArray(data?.scores) ? data.scores : []).slice(0, 200),
    actions: (Array.isArray(data?.actions) ? data.actions : []).slice(0, 200),
  };
  fs.writeFileSync(target, JSON.stringify(payload, null, 2), "utf8");
  return target;
}

function executeBuiltinStudyTool(realRoot, toolName, args = {}, duetHooks = null) {
  const { files } = safeReadTrackerDir(realRoot);
  const studyLog = readStudyLogJson(realRoot);

  if (toolName === "list_study_backlog") {
    const subj = String(args?.subject || "").trim().toLowerCase();
    const trackerFiles = files.map(f => ({ name: f.name, sizeKb: Math.max(1, Math.round(f.size / 1024)), updatedAt: f.mtime }));
    const filteredActions = subj
      ? studyLog.actions.filter(a => String(a.subject || "").toLowerCase().includes(subj))
      : studyLog.actions;
    const filteredScores = subj
      ? studyLog.scores.filter(s => String(s.section || "").toLowerCase().includes(subj))
      : studyLog.scores;
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              trackerFiles,
              mockScoresCount: filteredScores.length,
              studyActionsCount: filteredActions.length,
              recentActions: filteredActions.slice(0, 8),
              recentScores: filteredScores.slice(0, 5),
            },
            null,
            2
          ),
        },
      ],
    };
  }

  if (toolName === "read_study_log") {
    const query = String(args?.query || "").trim().toLowerCase();
    const limit = Math.max(1, Math.min(30, Number(args?.limit) || 15));
    const lines = [];
    for (const sc of studyLog.scores) {
      const text = `[SCORE] ${sc.recordedAt?.slice(0, 10) || ""} | ${sc.section}: ${sc.title} = ${sc.score}/${sc.maxScore}${sc.accuracyPct !== undefined ? ` (${sc.accuracyPct}%)` : ""}${sc.note ? ` — ${sc.note}` : ""}`;
      if (!query || text.toLowerCase().includes(query)) lines.push(text);
    }
    for (const act of studyLog.actions) {
      const text = `[ACTION] ${act.targetDate || act.recordedAt?.slice(0, 10) || ""} | ${act.subject} · ${act.topic}: ${act.action}`;
      if (!query || text.toLowerCase().includes(query)) lines.push(text);
    }
    for (const f of files) {
      if (f.name === "mcp-study-log.json") continue;
      try {
        const raw = fs.readFileSync(f.path, "utf8");
        for (const ln of raw.split(/\r?\n/)) {
          const clean = ln.trim();
          if (!clean) continue;
          if (!query || clean.toLowerCase().includes(query)) {
            lines.push(`[${f.name}] ${clean.slice(0, 220)}`);
          }
          if (lines.length >= limit * 2) break;
        }
      } catch {}
    }
    return {
      content: [
        {
          type: "text",
          text: lines.slice(0, limit).join("\n") || "No matching study log entries found.",
        },
      ],
    };
  }

  if (toolName === "log_mock_scorecard") {
    const title = String(args?.title || "SBI PO Practice Set").trim().slice(0, 120);
    const section = String(args?.section || "General").trim().slice(0, 48);
    const score = Number(args?.score);
    const maxScore = Number(args?.maxScore);
    if (!Number.isFinite(score) || !Number.isFinite(maxScore) || maxScore <= 0) {
      return { isError: true, content: [{ type: "text", text: "Invalid score or maxScore value." }] };
    }
    const accuracyPct = Number.isFinite(Number(args?.accuracyPct))
      ? Math.max(0, Math.min(100, Number(args.accuracyPct)))
      : Math.max(0, Math.min(100, Number(((score / maxScore) * 100).toFixed(1))));
    const entry = {
      id: makeThreadUid("score"),
      title,
      section,
      score: Number(score.toFixed(2)),
      maxScore: Number(maxScore.toFixed(2)),
      accuracyPct,
      note: String(args?.note || "").trim().slice(0, 240),
      recordedAt: new Date().toISOString(),
    };
    studyLog.scores.unshift(entry);
    writeStudyLogJson(realRoot, studyLog);
    return {
      content: [
        {
          type: "text",
          text: `Saved mock scorecard "${entry.title}" (${entry.section}): ${entry.score}/${entry.maxScore} (${entry.accuracyPct}%).`,
        },
      ],
    };
  }

  if (toolName === "log_study_action") {
    const subject = String(args?.subject || "General").trim().slice(0, 48);
    const topic = String(args?.topic || "Practice").trim().slice(0, 80);
    const action = String(args?.action || "").trim().slice(0, 240);
    if (!action) {
      return { isError: true, content: [{ type: "text", text: "action description is required." }] };
    }
    const entry = {
      id: makeThreadUid("act"),
      subject,
      topic,
      action,
      targetDate: String(args?.targetDate || new Date().toISOString().slice(0, 10)).slice(0, 24),
      recordedAt: new Date().toISOString(),
    };
    studyLog.actions.unshift(entry);
    writeStudyLogJson(realRoot, studyLog);
    return {
      content: [
        {
          type: "text",
          text: `Logged revision action for ${entry.subject} · ${entry.topic}: "${entry.action}" (target ${entry.targetDate}).`,
        },
      ],
    };
  }

  if (toolName === "schedule_duet_checkin") {
    const message = String(args?.message || "").trim().slice(0, 240);
    if (!message) {
      return { isError: true, content: [{ type: "text", text: "Reminder message is required." }] };
    }
    const delayMinutes = Math.max(1, Math.min(43200, Number.parseInt(args?.delayMinutes ?? 60, 10) || 60));
    const threadId = String(args?.threadId || "thread-coordinator").trim().slice(0, 80);
    if (duetHooks && typeof duetHooks.createReminder === "function") {
      const rem = duetHooks.createReminder({ threadId, message, delayMs: delayMinutes * 60_000 });
      return {
        content: [{ type: "text", text: `Scheduled Duet check-in "${message}" in ${delayMinutes} min (id: ${rem?.id || "ok"}).` }],
      };
    }
    studyLog.actions.unshift({
      id: makeThreadUid("chk"),
      subject: "Check-in",
      topic: threadId,
      action: `${message} (in ${delayMinutes}m)`,
      targetDate: new Date(Date.now() + delayMinutes * 60_000).toISOString().slice(0, 10),
      recordedAt: new Date().toISOString(),
    });
    writeStudyLogJson(realRoot, studyLog);
    return { content: [{ type: "text", text: `Queued check-in "${message}" in ${delayMinutes} min.` }] };
  }

  if (toolName === "upsert_study_routine") {
    const title = String(args?.title || "").trim().slice(0, 120);
    const goalPrompt = String(args?.goalPrompt || "").trim().slice(0, 4000);
    if (!title || !goalPrompt) {
      return { isError: true, content: [{ type: "text", text: "Both title and goalPrompt are required." }] };
    }
    const input = {
      title,
      scheduleKind: String(args?.scheduleKind || "daily"),
      scheduleValue: String(args?.scheduleValue || "08:00"),
      goalPrompt,
      topicScope: String(args?.topicScope || "SBI PO 2027"),
      enabled: true,
    };
    if (duetHooks && typeof duetHooks.upsertRoutine === "function") {
      const rtn = duetHooks.upsertRoutine(input);
      return {
        content: [{ type: "text", text: `Saved autonomous routine "${rtn?.title || title}" (${rtn?.scheduleKind || input.scheduleKind} ${rtn?.scheduleValue || input.scheduleValue}).` }],
      };
    }
    return { content: [{ type: "text", text: `Routine specification captured for "${title}".` }] };
  }

  if (toolName === "schedule_duet_followup") {
    const prompt = String(args?.prompt || "").trim().slice(0, 2000);
    if (!prompt) {
      return { isError: true, content: [{ type: "text", text: "Followup prompt is required." }] };
    }
    const delayMinutes = Math.max(1, Math.min(10080, Number.parseInt(args?.delayMinutes ?? 60, 10) || 60));
    const reason = String(args?.reason || "Scheduled proactive agent check-in").trim().slice(0, 200);
    const threadId = String(args?.threadId || "thread-coordinator").trim().slice(0, 80);
    const targetRole = String(args?.targetRole || "coordinator").trim().slice(0, 24);
    if (duetHooks && typeof duetHooks.scheduleFollowup === "function") {
      const fu = duetHooks.scheduleFollowup({
        threadId,
        targetRole,
        delayMinutes,
        prompt,
        reason,
      });
      return {
        content: [{ type: "text", text: `Scheduled autonomous agent follow-up "${reason}" in ${delayMinutes} min (id: ${fu?.id || "ok"}).` }],
      };
    }
    return { content: [{ type: "text", text: `Queued agent follow-up "${reason}" in ${delayMinutes} min.` }] };
  }

  return { isError: true, content: [{ type: "text", text: `Unknown built-in tool: ${toolName}` }] };
}

function readBuiltinStudyResource(realRoot, uri) {
  const studyLog = readStudyLogJson(realRoot);
  const { files } = safeReadTrackerDir(realRoot);

  if (uri === "study://weak-radar") {
    const blocks = ["# Weak Areas & Tracker Notes"];
    if (studyLog.actions.length) {
      blocks.push("## Scheduled Study Actions");
      for (const act of studyLog.actions.slice(0, 20)) {
        blocks.push(`- **${act.subject} · ${act.topic}** (${act.targetDate || act.recordedAt?.slice(0, 10)}): ${act.action}`);
      }
    }
    for (const f of files) {
      if (f.name === "mcp-study-log.json") continue;
      try {
        const raw = fs.readFileSync(f.path, "utf8").trim();
        if (raw) blocks.push(`## ${f.name}\n${raw.slice(0, 6000)}`);
      } catch {}
    }
    if (blocks.length === 1) {
      blocks.push("No weak-area notes saved yet. Use [TRACK] tags or `log_study_action` to build your radar.");
    }
    return {
      contents: [{ uri, mimeType: "text/markdown", text: blocks.join("\n\n") }],
    };
  }

  if (uri === "study://mock-scores") {
    const blocks = ["# SBI PO Mock Scorecards"];
    if (studyLog.scores.length) {
      for (const sc of studyLog.scores.slice(0, 30)) {
        blocks.push(`- **${sc.title}** (${sc.section}): **${sc.score}/${sc.maxScore}** (${sc.accuracyPct}%)${sc.note ? ` — ${sc.note}` : ""} · _${sc.recordedAt?.slice(0, 10) || ""}_`);
      }
    } else {
      blocks.push("No mock scorecards logged yet via Study Actions MCP.");
    }
    return {
      contents: [{ uri, mimeType: "text/markdown", text: blocks.join("\n") }],
    };
  }

  return { contents: [] };
}

function buildSafeSubprocessEnv(extraEnv = {}) {
  const env = {
    PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
    HOME: process.env.HOME || "/tmp",
    NODE_ENV: process.env.NODE_ENV || "production",
  };
  if (extraEnv && typeof extraEnv === "object" && !Array.isArray(extraEnv)) {
    for (const [k, v] of Object.entries(extraEnv).slice(0, 12)) {
      if (!/^[A-Z0-9_]{2,48}$/i.test(k)) continue;
      if (/GEMINI|SECRET|TOKEN|KEY|PASSWORD/i.test(k)) continue;
      env[k] = String(v ?? "").slice(0, 300);
    }
  }
  return env;
}

async function runStdioMcpSequence(command, args, requests = [], { envVars = {}, timeoutMs = 12_000 } = {}) {
  const check = validateStdioCommand(command, args);
  if (!check.ok) {
    throw new Error(check.error);
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawn(check.command, check.args, {
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      env: buildSafeSubprocessEnv(envVars),
    });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill("SIGKILL"); } catch {}
      reject(new Error(`stdio MCP command timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    const responsesById = new Map();
    const expectedIds = requests.filter(r => r.id !== undefined && r.id !== null).map(r => String(r.id));
    let stdoutBuf = "";
    let stderrBuf = "";

    const cleanup = () => {
      clearTimeout(timer);
      try { child.stdin.end(); } catch {}
      try { child.kill("SIGTERM"); } catch {}
    };

    const maybeFinish = () => {
      if (settled) return;
      if (expectedIds.every(id => responsesById.has(id))) {
        settled = true;
        cleanup();
        resolve(responsesById);
      }
    };

    child.stdout.on("data", chunk => {
      stdoutBuf += chunk.toString("utf8");
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || "";
      for (const ln of lines) {
        const clean = ln.trim();
        if (!clean) continue;
        try {
          const msg = JSON.parse(clean);
          if (msg && msg.id !== undefined && msg.id !== null) {
            responsesById.set(String(msg.id), msg);
          }
        } catch {}
      }
      maybeFinish();
    });

    child.stderr.on("data", chunk => {
      if (stderrBuf.length < 2000) stderrBuf += chunk.toString("utf8");
    });

    child.on("error", err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.on("close", code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (expectedIds.every(id => responsesById.has(id))) {
        resolve(responsesById);
      } else {
        reject(new Error(stderrBuf.trim() || `stdio MCP process exited (${code}) before responding`));
      }
    });

    for (const req of requests) {
      try {
        child.stdin.write(JSON.stringify(req) + "\n");
      } catch {}
    }
  });
}

async function callStreamableHttpRpc(connector, payload, { sessionId = "", timeoutMs = 12_000, allowLocalhost = true } = {}) {
  const urlCheck = validateMcpEndpointUrl(connector.endpoint, { allowLocalhost });
  if (!urlCheck.ok) {
    throw new Error(urlCheck.error);
  }
  const headers = new Headers({
    "Content-Type": "application/json",
    "Accept": "application/json, text/event-stream",
  });
  if (sessionId) {
    headers.set("Mcp-Session-Id", sessionId);
  }
  if (connector.headers && typeof connector.headers === "object") {
    for (const [k, v] of Object.entries(connector.headers)) {
      if (/^[a-zA-Z0-9-]+$/.test(k) && typeof v === "string" && v) {
        headers.set(k, v.slice(0, 2048));
      }
    }
  }
  if (connector.authToken && !headers.has("Authorization")) {
    headers.set("Authorization", connector.authToken.startsWith("Bearer ") ? connector.authToken : `Bearer ${connector.authToken}`);
  }

  const resp = await fetch(urlCheck.url, {
    method: "POST",
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify(payload),
  });
  const nextSessionId = resp.headers.get("Mcp-Session-Id") || resp.headers.get("mcp-session-id") || sessionId;
  const ct = resp.headers.get("content-type") || "";
  const rawText = await resp.text().catch(() => "");

  if (!resp.ok) {
    throw new Error(`MCP server HTTP ${resp.status}: ${rawText.slice(0, 240) || resp.statusText}`);
  }
  if (payload.id === undefined || payload.id === null) {
    return { ok: true, result: null, sessionId: nextSessionId };
  }
  const parsed = parseStreamableHttpMcpBody(ct, rawText, payload.id);
  if (!parsed.ok) {
    throw new Error(parsed.error || "Invalid MCP response");
  }
  return { ok: true, result: parsed.result, sessionId: nextSessionId };
}

export function createMcpRegistry({
  rootDir = process.cwd(),
  persistRelPath = ".data/mcp-connectors.json",
  allowLocalhost = true,
  approvalTtlMs = 20 * 60 * 1000,
  duetHooks = null,
  encryptionSecret = "",
  approvalDbPath = "",
} = {}) {
  const realRoot = fs.realpathSync(rootDir);
  const persistFile = path.resolve(realRoot, persistRelPath);
  const sealKeyBytes = resolveMcpSealKeyBytes({
    encryptionSecret,
    persistDir: path.dirname(persistFile),
  });
  const connectors = new Map();
  const pendingApprovals = new Map();
  let activeDuetHooks = duetHooks;

  let approvalDb = null;
  if (approvalDbPath) {
    try {
      if (approvalDbPath !== ":memory:") {
        const dbDir = path.dirname(approvalDbPath);
        if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });
      }
      approvalDb = new DatabaseSync(approvalDbPath);
      approvalDb.exec(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS pending_tool_approvals (
          approval_id TEXT PRIMARY KEY,
          state_json TEXT NOT NULL,
          created_at_ms INTEGER NOT NULL
        );
      `);
    } catch {
      approvalDb = null;
    }
  }

  const buildDefaultBuiltin = () => ({
    id: BUILTIN_STUDY_CONNECTOR_ID,
    name: "Study Actions MCP",
    transport: "builtin",
    builtIn: true,
    enabled: true,
    enabledRoles: ["coordinator", "worker"],
    writePolicy: "ask",
    status: "connected",
    lastError: "",
    lastSyncedAt: new Date().toISOString(),
    tools: BUILTIN_TOOLS,
    resources: BUILTIN_RESOURCES,
  });

  const stripSecretsForStorage = conn => {
    const secrets = {
      authToken: String(conn.authToken || ""),
      headers: conn.headers && typeof conn.headers === "object" ? conn.headers : {},
      envVars: conn.envVars && typeof conn.envVars === "object" ? conn.envVars : {},
    };
    const hasSecrets = Boolean(
      secrets.authToken ||
        Object.keys(secrets.headers).length > 0 ||
        Object.keys(secrets.envVars).length > 0
    );
    const { authToken: _at, headers: _hdr, envVars: _env, encryptedSecrets: _es, ...rest } = conn;
    return {
      ...rest,
      hasAuth: Boolean(hasSecrets),
      ...(hasSecrets ? { encryptedSecrets: sealSecretObjectSync(secrets, sealKeyBytes) } : {}),
    };
  };

  const persistToDisk = () => {
    try {
      const dir = path.dirname(persistFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const builtin = connectors.get(BUILTIN_STUDY_CONNECTOR_ID);
      const custom = Array.from(connectors.values())
        .filter(c => c.id !== BUILTIN_STUDY_CONNECTOR_ID)
        .map(stripSecretsForStorage);
      fs.writeFileSync(
        persistFile,
        JSON.stringify(
          {
            updatedAt: new Date().toISOString(),
            builtin: builtin
              ? { enabled: builtin.enabled, enabledRoles: builtin.enabledRoles, writePolicy: builtin.writePolicy }
              : null,
            connectors: custom,
          },
          null,
          2
        ),
        "utf8"
      );
    } catch {}
  };

  const loadFromDisk = () => {
    connectors.set(BUILTIN_STUDY_CONNECTOR_ID, buildDefaultBuiltin());
    if (!fs.existsSync(persistFile)) return;
    let migratedPlaintext = false;
    try {
      const saved = JSON.parse(fs.readFileSync(persistFile, "utf8"));
      if (saved?.builtin && typeof saved.builtin === "object") {
        const cur = connectors.get(BUILTIN_STUDY_CONNECTOR_ID);
        if (typeof saved.builtin.enabled === "boolean") cur.enabled = saved.builtin.enabled;
        if (Array.isArray(saved.builtin.enabledRoles)) cur.enabledRoles = saved.builtin.enabledRoles;
        if (saved.builtin.writePolicy === "deny" || saved.builtin.writePolicy === "ask") {
          cur.writePolicy = saved.builtin.writePolicy;
        }
      }
      for (const raw of Array.isArray(saved?.connectors) ? saved.connectors : []) {
        if (!raw || !raw.id || raw.id === BUILTIN_STUDY_CONNECTOR_ID) continue;
        const hydrated = { ...raw };
        if (typeof hydrated.encryptedSecrets === "string" && hydrated.encryptedSecrets.startsWith(SEAL_PREFIX)) {
          const decrypted = unsealSecretObjectSync(hydrated.encryptedSecrets, sealKeyBytes);
          delete hydrated.encryptedSecrets;
          if (decrypted) {
            hydrated.authToken = String(decrypted.authToken || "");
            hydrated.headers = decrypted.headers && typeof decrypted.headers === "object" ? decrypted.headers : {};
            hydrated.envVars = decrypted.envVars && typeof decrypted.envVars === "object" ? decrypted.envVars : {};
          }
        } else if (
          hydrated.authToken ||
          (hydrated.headers && Object.keys(hydrated.headers).length > 0) ||
          (hydrated.envVars && Object.keys(hydrated.envVars).length > 0)
        ) {
          // Legacy unencrypted record -> re-persist with AES-256-GCM encryption
          migratedPlaintext = true;
        }
        connectors.set(hydrated.id, hydrated);
      }
    } catch {}
    if (migratedPlaintext) {
      persistToDisk();
    }
  };

  loadFromDisk();

  const discoverConnector = async conn => {
    const nowIso = new Date().toISOString();
    if (conn.transport === "builtin") {
      conn.tools = BUILTIN_TOOLS;
      conn.resources = BUILTIN_RESOURCES;
      conn.status = "connected";
      conn.lastError = "";
      conn.lastSyncedAt = nowIso;
      return conn;
    }

    if (conn.transport === "stdio") {
      const reqs = [
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: { tools: {}, resources: {} },
            clientInfo: { name: "ai-kb-workspace", version: "1.0.0" },
          },
        },
        { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
        { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
        { jsonrpc: "2.0", id: 3, method: "resources/list", params: {} },
      ];
      const respMap = await runStdioMcpSequence(conn.command, conn.args || [], reqs, {
        envVars: conn.envVars || {},
      });
      const toolsMsg = respMap.get("2");
      if (toolsMsg?.error) throw new Error(toolsMsg.error.message || "stdio tools/list failed");
      const resMsg = respMap.get("3");
      conn.tools = Array.isArray(toolsMsg?.result?.tools) ? toolsMsg.result.tools : [];
      conn.resources = !resMsg?.error && Array.isArray(resMsg?.result?.resources) ? resMsg.result.resources : [];
      conn.status = "connected";
      conn.lastError = "";
      conn.lastSyncedAt = nowIso;
      return conn;
    }

    // Streamable HTTP
    let sessionId = "";
    const initResp = await callStreamableHttpRpc(
      conn,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {}, resources: {} },
          clientInfo: { name: "ai-kb-workspace", version: "1.0.0" },
        },
      },
      { allowLocalhost }
    );
    sessionId = initResp.sessionId || "";
    try {
      await callStreamableHttpRpc(
        conn,
        { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
        { sessionId, allowLocalhost }
      );
    } catch {}

    const toolsResp = await callStreamableHttpRpc(
      conn,
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      { sessionId, allowLocalhost }
    );
    let resources = [];
    try {
      const resResp = await callStreamableHttpRpc(
        conn,
        { jsonrpc: "2.0", id: 3, method: "resources/list", params: {} },
        { sessionId, allowLocalhost }
      );
      if (Array.isArray(resResp.result?.resources)) resources = resResp.result.resources;
    } catch {}

    conn.tools = Array.isArray(toolsResp.result?.tools) ? toolsResp.result.tools : [];
    conn.resources = resources;
    conn.status = "connected";
    conn.lastError = "";
    conn.lastSyncedAt = nowIso;
    return conn;
  };

  const listPublic = () => Array.from(connectors.values()).map(normalizeMcpConnectorPublic).filter(Boolean);

  const listEnabledForRole = (role = "worker") => {
    const cleanRole = role === "coordinator" ? "coordinator" : "worker";
    return Array.from(connectors.values()).filter(c => {
      if (!c || c.enabled === false) return false;
      const roles = Array.isArray(c.enabledRoles) ? c.enabledRoles : ["coordinator", "worker"];
      return roles.includes(cleanRole);
    });
  };

  const getConnector = id => connectors.get(sanitizeMcpServerId(id)) || null;

  const upsertConnector = async input => {
    const raw = input && typeof input === "object" ? input : {};
    const transport = raw.transport === "stdio" ? "stdio" : "streamable_http";
    const name = String(raw.name || "").trim().slice(0, 80);
    if (!name) throw new Error("Connector name is required.");

    const id = sanitizeMcpServerId(raw.id, name);
    if (id === BUILTIN_STUDY_CONNECTOR_ID) {
      throw new Error(`ID "${BUILTIN_STUDY_CONNECTOR_ID}" is reserved for Study Actions MCP.`);
    }

    let endpoint = "";
    let command = "";
    let args = [];
    if (transport === "streamable_http") {
      const urlCheck = validateMcpEndpointUrl(raw.endpoint || "", { allowLocalhost });
      if (!urlCheck.ok) throw new Error(urlCheck.error);
      endpoint = urlCheck.url;
    } else {
      const cmdCheck = validateStdioCommand(raw.command || "", raw.args || []);
      if (!cmdCheck.ok) throw new Error(cmdCheck.error);
      command = cmdCheck.command;
      args = cmdCheck.args;
    }

    const existing = connectors.get(id);
    const conn = {
      id,
      name,
      transport,
      endpoint,
      command,
      args,
      envVars: raw.envVars && typeof raw.envVars === "object" ? raw.envVars : {},
      authToken: String(raw.authToken || existing?.authToken || "").trim().slice(0, 2048),
      authHeaderName: String(raw.authHeaderName || existing?.authHeaderName || (raw.authToken ? "Authorization" : "")).slice(0, 48),
      headers: raw.headers && typeof raw.headers === "object" ? raw.headers : (existing?.headers || {}),
      enabled: raw.enabled !== false,
      builtIn: false,
      enabledRoles: Array.isArray(raw.enabledRoles)
        ? raw.enabledRoles.filter(r => r === "coordinator" || r === "worker")
        : ["coordinator", "worker"],
      writePolicy: raw.writePolicy === "deny" ? "deny" : "ask",
      status: "connecting",
      lastError: "",
      lastSyncedAt: "",
      tools: Array.isArray(existing?.tools) ? existing.tools : [],
      resources: Array.isArray(existing?.resources) ? existing.resources : [],
    };

    try {
      await discoverConnector(conn);
    } catch (err) {
      conn.status = "error";
      conn.lastError = String(err?.message || "MCP handshake failed").slice(0, 240);
      connectors.set(id, conn);
      persistToDisk();
      return { connector: normalizeMcpConnectorPublic(conn), discoveryError: conn.lastError };
    }

    connectors.set(id, conn);
    persistToDisk();
    return { connector: normalizeMcpConnectorPublic(conn), discoveryError: "" };
  };

  const refreshConnector = async id => {
    const conn = connectors.get(sanitizeMcpServerId(id));
    if (!conn) throw new Error("Connector not found.");
    try {
      await discoverConnector(conn);
      persistToDisk();
      return normalizeMcpConnectorPublic(conn);
    } catch (err) {
      conn.status = "error";
      conn.lastError = String(err?.message || "Refresh failed").slice(0, 240);
      persistToDisk();
      throw err;
    }
  };

  const toggleConnector = (id, patch = {}) => {
    const conn = connectors.get(sanitizeMcpServerId(id));
    if (!conn) throw new Error("Connector not found.");
    if (typeof patch.enabled === "boolean") conn.enabled = patch.enabled;
    if (Array.isArray(patch.enabledRoles)) {
      const cleanRoles = patch.enabledRoles.filter(r => r === "coordinator" || r === "worker");
      conn.enabledRoles = cleanRoles.length ? cleanRoles : ["coordinator", "worker"];
    }
    if (patch.writePolicy === "ask" || patch.writePolicy === "deny") {
      conn.writePolicy = patch.writePolicy;
    }
    persistToDisk();
    return normalizeMcpConnectorPublic(conn);
  };

  const removeConnector = id => {
    const cleanId = sanitizeMcpServerId(id);
    if (cleanId === BUILTIN_STUDY_CONNECTOR_ID) {
      throw new Error("Built-in Study Actions MCP cannot be deleted (toggle it off instead).");
    }
    const deleted = connectors.delete(cleanId);
    if (deleted) persistToDisk();
    return deleted;
  };

  const executeTool = async (serverId, rawToolName, args = {}) => {
    const conn = connectors.get(sanitizeMcpServerId(serverId));
    if (!conn) throw new Error(`MCP connector "${serverId}" not found.`);
    if (conn.enabled === false) throw new Error(`MCP connector "${conn.name}" is disabled.`);

    const toolMeta = (conn.tools || []).find(t => t.name === rawToolName) || { name: rawToolName };
    const accessLevel = classifyMcpToolAccess(toolMeta);
    if (accessLevel === "write" && conn.writePolicy === "deny") {
      throw new Error(`Write tool "${rawToolName}" is blocked by connector policy.`);
    }

    if (conn.transport === "builtin") {
      return executeBuiltinStudyTool(realRoot, rawToolName, args, activeDuetHooks);
    }

    if (conn.transport === "stdio") {
      const reqs = [
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "ai-kb-workspace", version: "1.0.0" },
          },
        },
        { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: rawToolName, arguments: args && typeof args === "object" ? args : {} },
        },
      ];
      const respMap = await runStdioMcpSequence(conn.command, conn.args || [], reqs, {
        envVars: conn.envVars || {},
      });
      const callMsg = respMap.get("2");
      if (callMsg?.error) throw new Error(callMsg.error.message || "stdio tools/call failed");
      return callMsg?.result || { content: [{ type: "text", text: "Completed." }] };
    }

    let sessionId = "";
    const initResp = await callStreamableHttpRpc(
      conn,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "ai-kb-workspace", version: "1.0.0" },
        },
      },
      { allowLocalhost }
    );
    sessionId = initResp.sessionId || "";
    try {
      await callStreamableHttpRpc(
        conn,
        { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
        { sessionId, allowLocalhost }
      );
    } catch {}
    const callResp = await callStreamableHttpRpc(
      conn,
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: rawToolName, arguments: args && typeof args === "object" ? args : {} },
      },
      { sessionId, allowLocalhost }
    );
    return callResp.result || { content: [{ type: "text", text: "Completed." }] };
  };

  const readResource = async (serverId, uri) => {
    const conn = connectors.get(sanitizeMcpServerId(serverId));
    if (!conn) throw new Error(`MCP connector "${serverId}" not found.`);
    const cleanUri = String(uri || "").trim();
    if (!cleanUri) throw new Error("Resource URI is required.");

    if (conn.transport === "builtin") {
      return readBuiltinStudyResource(realRoot, cleanUri);
    }

    if (conn.transport === "stdio") {
      const reqs = [
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "ai-kb-workspace", version: "1.0.0" },
          },
        },
        { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
        { jsonrpc: "2.0", id: 2, method: "resources/read", params: { uri: cleanUri } },
      ];
      const respMap = await runStdioMcpSequence(conn.command, conn.args || [], reqs, {
        envVars: conn.envVars || {},
      });
      const resMsg = respMap.get("2");
      if (resMsg?.error) throw new Error(resMsg.error.message || "stdio resources/read failed");
      return resMsg?.result || { contents: [] };
    }

    let sessionId = "";
    const initResp = await callStreamableHttpRpc(
      conn,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "ai-kb-workspace", version: "1.0.0" },
        },
      },
      { allowLocalhost }
    );
    sessionId = initResp.sessionId || "";
    const readResp = await callStreamableHttpRpc(
      conn,
      { jsonrpc: "2.0", id: 2, method: "resources/read", params: { uri: cleanUri } },
      { sessionId, allowLocalhost }
    );
    return readResp.result || { contents: [] };
  };

  const prunePendingApprovals = () => {
    const now = Date.now();
    for (const [k, v] of pendingApprovals.entries()) {
      if (now - Number(v.createdAtMs || 0) > approvalTtlMs) {
        pendingApprovals.delete(k);
      }
    }
    if (approvalDb) {
      try {
        approvalDb.prepare("DELETE FROM pending_tool_approvals WHERE created_at_ms < ?").run(now - approvalTtlMs);
      } catch {}
    }
  };

  const savePendingApproval = (approvalId, state) => {
    prunePendingApprovals();
    const nowMs = Date.now();
    if (pendingApprovals.size >= 64) {
      const firstKey = pendingApprovals.keys().next().value;
      if (firstKey) pendingApprovals.delete(firstKey);
    }
    const payload = { ...state, createdAtMs: nowMs };
    pendingApprovals.set(approvalId, payload);
    if (approvalDb) {
      try {
        approvalDb
          .prepare(
            "INSERT INTO pending_tool_approvals (approval_id, state_json, created_at_ms) VALUES (?, ?, ?) ON CONFLICT(approval_id) DO UPDATE SET state_json = excluded.state_json, created_at_ms = excluded.created_at_ms"
          )
          .run(String(approvalId), JSON.stringify(payload), nowMs);
      } catch {}
    }
  };

  const consumePendingApproval = approvalId => {
    prunePendingApprovals();
    const id = String(approvalId || "").trim();
    if (!id) return null;
    if (pendingApprovals.has(id)) {
      const state = pendingApprovals.get(id);
      pendingApprovals.delete(id);
      if (approvalDb) {
        try {
          approvalDb.prepare("DELETE FROM pending_tool_approvals WHERE approval_id = ?").run(id);
        } catch {}
      }
      return state;
    }
    if (approvalDb) {
      try {
        const row = approvalDb.prepare("SELECT state_json FROM pending_tool_approvals WHERE approval_id = ?").get(id);
        if (row?.state_json) {
          approvalDb.prepare("DELETE FROM pending_tool_approvals WHERE approval_id = ?").run(id);
          return JSON.parse(String(row.state_json));
        }
      } catch {}
    }
    return null;
  };

  return {
    listPublic,
    listEnabledForRole,
    getConnector,
    upsertConnector,
    refreshConnector,
    toggleConnector,
    removeConnector,
    executeTool,
    readResource,
    savePendingApproval,
    consumePendingApproval,
    setDuetHooks: hooks => { activeDuetHooks = hooks || null; },
    close: () => {
      try { approvalDb?.close?.(); } catch {}
    },
  };
}
