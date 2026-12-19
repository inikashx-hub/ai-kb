import fs from "fs";
import path from "path";
import crypto from "node:crypto";
import { spawn } from "child_process";
import { DatabaseSync } from "node:sqlite";
import { makeThreadUid } from "./web/lib/project-core.mjs";
import {
  auditMcpConnectorSecurity,
  buildMcpGeminiToolDeclarations,
  buildMcpToolCanonicalText,
  buildMcpToolQualifiedName,
  classifyMcpToolAccess,
  computeMcpManifestDigest,
  deriveDefaultMcpPrompts,
  deriveMcpToolsFromOpenApiSpec,
  MCP_DISCOVER_TOOL_NAME,
  normalizeMcpConnectorPublic,
  normalizeMcpPromptDefinitions,
  parseStreamableHttpMcpBody,
  pinDiscoveredToolsInCache,
  resolveMcpPromptGet,
  sanitizeMcpServerId,
  selectCoarseMcpConnectorsDetailed,
  validateMcpEndpointUrl,
  validateStdioCommand,
  verifyToolAgainstEtdiPin,
} from "./web/lib/mcp-core.mjs";
import {
  evaluateSafeMcpLookahead,
  inspectOutboundPayloadDlp,
  scanAndSanitizeInboundContent,
  scrubSecretsFromText,
} from "./web/lib/security-core.mjs";
import {
  buildRacInspectionReport,
  commitRacStepOutcome,
  createInitialRacState,
  evaluateAndRecordDdgInvocation,
  evaluateRacStepAuthorization,
  reanchorRacLineage,
  recordDdgObservation,
} from "./web/lib/rac-lineage-core.mjs";
import {
  evaluateInjectedMcpFault,
  normalizeFaultInjectionConfig,
  runMcpConnectorReliabilityBenchmark,
  summarizeConnectorMetrics,
  validateMcpToolOutputContract,
} from "./web/lib/mcp-eval-core.mjs";
import {
  analyzeMcpInterfaceDesign,
  normalizeInterfaceDesignConfig,
} from "./web/lib/mcp-design-core.mjs";
import {
  analyzeMcpEcosystem,
  buildScaleMcpSyncLedger,
  diffScaleMcpConnectorManifest,
  normalizeEcosystemRoutingConfig,
  retrieveMcpToolsForIntent,
} from "./web/lib/mcp-routing-core.mjs";
import {
  buildMcpInitializeParams,
  buildMcpRequestHeaders,
  DEFAULT_MCP_WEB_SURFACES,
  enforceAttestedExtensionPolicy,
  executeWithAsyncTaskPolling,
  isProtocolVersionMismatchError,
  isValidMcpTaskId,
  MCP_APP_JSON_MIME,
  MCP_PROTOCOL_LATEST,
  MCP_PROTOCOL_LEGACY,
  normalizeMcpProtocolProfile,
  normalizeMcpProtocolVersion,
  normalizeMcpTaskRecord,
  parseInitializeProtocolProfile,
  shouldSkipInitializePerCall,
} from "./web/lib/mcp-protocol-core.mjs";
import {
  getCuratedDirectorySpec,
  normalizeCuratedExecutionMode,
} from "./web/lib/mcp-directory-core.mjs";
import {
  buildGatewayAssertionClaims,
  buildRfc8693TokenExchangeParams,
  evaluateGatewayDelegationPolicy,
  normalizeGatewayAuthPolicy,
  normalizeGatewayPersona,
  summarizeGatewayAuthPosture,
} from "./web/lib/mcp-identity-gateway-core.mjs";
import {
  appendBoundedTwoWayEvent,
  createJsonRpcIdMultiplexer,
  formatUnifiedProxyResponse,
  MAX_PENDING_ELICITATIONS,
  MAX_TWO_WAY_EVENTS,
  normalizeInboundTwoWayEvent,
  normalizeProxyExecutionTier,
  normalizeSiteOriginUrl,
  normalizeTwoWayChannelConfig,
  parseUnifiedProxyRequest,
  parseWebMcpManifest,
  resolveProxyExecutionPlan,
  summarizeTwoWayBridgeOverview,
  synthesizeWebSiteConnectorSpec,
  TWO_WAY_ELICITATION_ACTIONS,
  upsertPendingElicitation,
} from "./web/lib/mcp-bidirectional-bridge-core.mjs";
import {
  buildOriginIsolatedSamplingPrompt,
  buildSamplingResultPayload,
  matchReverseSubscriptions,
  MAX_REVERSE_SUBSCRIPTIONS,
  MAX_SAMPLING_HISTORY,
  normalizeReverseElicitationParams,
  normalizeReverseSamplingRequest,
  normalizeReverseSubscription,
  normalizeServerInitiatedCheckpointEnvelope,
  parseReverseJsonRpcEnvelope,
  summarizeReversePrimitivesOverview,
  validateElicitationResponseContent,
} from "./web/lib/mcp-reverse-primitives-core.mjs";
import {
  detectMidSessionToolInjection,
  evaluateCrossSiteTrustBoundary,
  issueOriginAttestationEnvelope,
  resolveVerifiedConnectorOrigin,
  summarizeCrossSiteTrustPosture,
  verifyOriginAttestationEnvelope,
} from "./web/lib/mcp-cross-site-trust-core.mjs";
import {
  exchangeRfc8693DelegatedToken,
  executeCuratedProviderApiTool,
  mintSignedGatewayAssertionToken,
  readCuratedProviderResource,
  refreshOAuthAccessToken,
  verifySignedGatewayAssertionToken,
} from "./server-oauth-mcp.mjs";
import { convertQuestionPlaceholdersToDollar } from "./server-postgres.mjs";
import { resolveSandboxIsolationPolicy } from "./server-sandbox.mjs";
import {
  BUILTIN_WEB_SEARCH_CONNECTOR_ID,
  BUILTIN_WEB_SEARCH_CONNECTOR_NAME,
  REALTIME_WEB_SEARCH_RESOURCES,
  REALTIME_WEB_SEARCH_TOOLS,
  WEB_SEARCH_RESOURCES_LIST_TTL_MS,
  WEB_SEARCH_TOOLS_LIST_TTL_MS,
} from "./web/lib/web-search-mcp-core.mjs";
import { createRealtimeWebSearchExecutor } from "./server-web-search-mcp.mjs";
import {
  createSharedContextStore,
  formatScsPointerMarker,
  isScsUri,
} from "./web/lib/mcp-shared-context-core.mjs";

export { validateStdioCommand };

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
    description: "List domain tracker files, logged issue/mistake counts, and scorecard summaries from local tracker storage.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        subject: { type: "string", description: "Optional subject or slot filter" },
      },
    },
  },
  {
    name: "read_study_log",
    description: "Read recorded mistakes/issues and verified score or metric entries from local tracker notes and MCP log.",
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
    description: "Record a verified evaluation, benchmark, or mock score breakdown to tracker/mcp-study-log.json.",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Evaluation, benchmark, or mock title" },
        section: { type: "string", description: "Section or category label" },
        score: { type: "number", description: "Obtained score" },
        maxScore: { type: "number", description: "Maximum possible score" },
        accuracyPct: { type: "number", description: "Accuracy percentage (0-100)" },
        note: { type: "string", description: "Optional takeaway or weak area focus" },
      },
      required: ["title", "section", "score", "maxScore"],
    },
  },
  {
    name: "log_study_action",
    description: "Schedule or log a focused follow-up action item into tracker/mcp-study-log.json.",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: {
      type: "object",
      properties: {
        subject: { type: "string", description: "Subject or domain category" },
        topic: { type: "string", description: "Target topic" },
        action: { type: "string", description: "Concrete drill, fix, or verification task" },
        targetDate: { type: "string", description: "Optional YYYY-MM-DD target date" },
      },
      required: ["subject", "topic", "action"],
    },
  },
  {
    name: "schedule_duet_checkin",
    description: "Schedule a proactive Duet reminder check-in notification (after delayMinutes or at fireAtIso).",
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
    description: "Create or update a recurring autonomous domain routine (daily HH:MM or interval minutes).",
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
        reason: { type: "string", description: "Reason for follow-up (e.g., 'Review recent gaps', 'Post-check follow-up')" },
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
    description: "Aggregated tracked items, gaps, and follow-up actions recorded in tracker/.",
    mimeType: "text/markdown",
  },
  {
    uri: "study://mock-scores",
    name: "Scorecards & Actions Log",
    description: "Verified evaluation scores and scheduled actions from tracker/mcp-study-log.json.",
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

  const matchedUiSurface = (Array.isArray(DEFAULT_MCP_WEB_SURFACES) ? DEFAULT_MCP_WEB_SURFACES : []).find(
    s => s.uiUri === uri || s.surfaceId === uri
  );
  if (matchedUiSurface) {
    return {
      contents: [
        {
          uri: matchedUiSurface.uiUri,
          mimeType: MCP_APP_JSON_MIME,
          text: JSON.stringify(
            {
              ...matchedUiSurface,
              state: matchedUiSurface.defaultState,
            },
            null,
            2
          ),
        },
      ],
    };
  }

  return { contents: [] };
}

export function buildSafeSubprocessEnv(extraEnv = {}) {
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

function computeStdioConfigFingerprint(command = "", args = [], envVars = {}) {
  const payload = JSON.stringify({
    command: String(command || ""),
    args: Array.isArray(args) ? args : [],
    envVars: envVars && typeof envVars === "object" ? Object.entries(envVars).sort() : [],
  });
  return crypto.createHash("sha1").update(payload).digest("hex").slice(0, 16);
}

async function callStreamableHttpRpc(
  connector,
  payload,
  {
    sessionId = "",
    protocolVersion = MCP_PROTOCOL_LEGACY,
    timeoutMs = 12_000,
    allowLocalhost = true,
    signal = null,
    credentialBroker = null,
  } = {}
) {
  const urlCheck = validateMcpEndpointUrl(connector.endpoint, { allowLocalhost });
  if (!urlCheck.ok) {
    throw new Error(urlCheck.error);
  }
  if (connector?.authHandle && credentialBroker?.isReady?.()) {
    if (signal?.aborted) {
      throw new Error("MCP request aborted.");
    }
    const rpcPromise = credentialBroker.mcpHttpRpc({
      handle: connector.authHandle,
      endpoint: urlCheck.url,
      protocolVersion,
      sessionId,
      payload,
      timeoutMs,
      allowLocalhost,
    });
    if (!signal) {
      return await rpcPromise;
    }
    return await new Promise((resolve, reject) => {
      const onAbort = () => reject(new Error("MCP request aborted."));
      signal.addEventListener("abort", onAbort, { once: true });
      rpcPromise.then(
        val => {
          signal.removeEventListener("abort", onAbort);
          resolve(val);
        },
        err => {
          signal.removeEventListener("abort", onAbort);
          reject(err);
        }
      );
    });
  }
  const headers = buildMcpRequestHeaders({
    protocolVersion,
    sessionId,
    customHeaders: connector.headers,
    authToken: connector.authToken,
  });

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const fetchSignal = signal && typeof AbortSignal.any === "function"
    ? AbortSignal.any([signal, timeoutSignal])
    : (signal || timeoutSignal);

  const resp = await fetch(urlCheck.url, {
    method: "POST",
    headers,
    redirect: "error",
    signal: fetchSignal,
    body: JSON.stringify(payload),
  });
  const nextSessionId = resp.headers.get("Mcp-Session-Id") || resp.headers.get("mcp-session-id") || sessionId;
  const ct = resp.headers.get("content-type") || "";
  const rawText = await resp.text().catch(() => "");

  if (!resp.ok) {
    const err = new Error(`MCP server HTTP ${resp.status}: ${rawText.slice(0, 240) || resp.statusText}`);
    err.httpStatus = resp.status;
    throw err;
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
  stdioIdleTtlMs = 10 * 60 * 1000,
  httpSessionTtlMs = 10 * 60 * 1000,
  embedTextsFn = null,
  duetHooks = null,
  encryptionSecret = "",
  approvalDbPath = "",
  credentialBroker = null,
  tenantDb = null,
  pgPool = null,
  coordinator = null,
  workspaceId = "default",
  remoteRpcFn = null,
  sandboxAdapter = null,
  sandboxRuntime = null,
  allowUnisolatedStdio = undefined,
  webSearchExecutor = null,
} = {}) {
  const realRoot = fs.realpathSync(rootDir);
  const persistFile = path.resolve(realRoot, persistRelPath);
  const resolvePgPool = pgPool || (tenantDb?.mode === "postgres" ? tenantDb.pgPool : null);
  const hasPg = Boolean(resolvePgPool && typeof resolvePgPool.query === "function");
  const cleanWs = String(workspaceId || "default").trim() || "default";
  const sealKeyBytes = resolveMcpSealKeyBytes({
    encryptionSecret,
    persistDir: hasPg ? "" : path.dirname(persistFile),
  });
  const evalHistoryFile = path.resolve(path.dirname(persistFile), "mcp-eval-history.json");
  const connectors = new Map();
  const telemetryByConnector = new Map();
  const evalHistory = [];
  const reverseSubscriptions = [];
  const samplingHistory = [];
  const reverseSseListeners = new Set();
  const emitReverseStreamEvent = evt => {
    const payload = {
      id: `rev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      ...(evt && typeof evt === "object" ? evt : {}),
    };
    for (const fn of reverseSseListeners) {
      try {
        fn(payload);
      } catch {}
    }
    return payload;
  };
  const subscribeReverseEvents = listener => {
    if (typeof listener !== "function") return () => {};
    reverseSseListeners.add(listener);
    return () => {
      reverseSseListeners.delete(listener);
    };
  };
  const pendingApprovals = new Map();
  const activeAsyncTasks = new Map();
  const asyncTaskControllers = new Map();
  const stdioPool = new Map();
  const httpSessionPool = new Map();
  const toolVectorsCache = new Map();
  const transitionGraphCache = new Map();
  const queryVectorLru = new Map();
  const scsStore = createSharedContextStore({ workspaceId: cleanWs });
  const sessionRacStates = new Map();
  const MAX_RAC_SESSION_STATES = 200;
  const resolveRacSessionKey = (execOpts = {}) => {
    const sid = String(execOpts?.sessionId || execOpts?.runId || "").trim();
    return sid ? sid.slice(0, 80) : "";
  };
  const setSessionRacState = (sessionKey, nextState) => {
    if (!sessionKey) return;
    if (sessionRacStates.has(sessionKey)) {
      sessionRacStates.delete(sessionKey);
    } else if (sessionRacStates.size >= MAX_RAC_SESSION_STATES) {
      const oldest = sessionRacStates.keys().next().value;
      if (oldest !== undefined) sessionRacStates.delete(oldest);
    }
    sessionRacStates.set(sessionKey, nextState);
  };
  const getMcpLineageState = sessionId => {
    const key = resolveRacSessionKey({ sessionId });
    if (!key) return null;
    return sessionRacStates.get(key) || createInitialRacState({ sessionId: key, workspaceId: cleanWs });
  };
  const resetMcpLineageState = sessionId => {
    const key = resolveRacSessionKey({ sessionId });
    if (!key) return false;
    sessionOriginProvenance.delete(key);
    return sessionRacStates.delete(key);
  };
  const reanchorMcpLineageState = (sessionId, opts = {}) => {
    const key = resolveRacSessionKey({ sessionId });
    if (!key) return null;
    sessionOriginProvenance.delete(key);
    const cur = getMcpLineageState(key);
    const next = reanchorRacLineage(cur, opts);
    setSessionRacState(key, next);
    return next;
  };
  const sessionOriginProvenance = new Map();
  const crossSiteTrustStats = {
    gatesTriggered: 0,
    attestBlocks: 0,
    mstiDetections: 0,
  };
  const recordSessionOriginTouch = (sessionId, conn, accessLevel = "read") => {
    const key = resolveRacSessionKey({ sessionId });
    if (!key || !conn) return [];
    const origin = resolveVerifiedConnectorOrigin(conn);
    const existing = sessionOriginProvenance.get(key) || [];
    const filtered = existing.filter(item => item.connectorId !== conn.id);
    filtered.push({
      connectorId: conn.id,
      origin,
      accessLevel: accessLevel === "write" ? "write" : "read",
      touchedAt: new Date().toISOString(),
    });
    const bounded = filtered.slice(-16);
    if (sessionOriginProvenance.has(key)) sessionOriginProvenance.delete(key);
    else if (sessionOriginProvenance.size >= MAX_RAC_SESSION_STATES) {
      const oldest = sessionOriginProvenance.keys().next().value;
      if (oldest !== undefined) sessionOriginProvenance.delete(oldest);
    }
    sessionOriginProvenance.set(key, bounded);
    return bounded;
  };
  const getSessionOriginProvenance = sessionId => {
    const key = resolveRacSessionKey({ sessionId });
    if (!key) return [];
    return sessionOriginProvenance.get(key) || [];
  };
  const effectiveStdioIdleTtlMs = Math.max(50, Number(stdioIdleTtlMs) || 10 * 60 * 1000);
  const effectiveHttpSessionTtlMs = Math.max(50, Number(httpSessionTtlMs) || 10 * 60 * 1000);
  let activeEmbedTextsFn = typeof embedTextsFn === "function" ? embedTextsFn : null;
  let routingConfig = normalizeEcosystemRoutingConfig();
  let scaleMcpSyncMeta = {
    lastFullSyncAt: "",
    syncRunCount: 0,
    indexVersion: 1,
    lastSyncSummary: "",
  };
  let activeDuetHooks = duetHooks;
  let activeCredentialBroker = credentialBroker || null;
  let activeSandboxAdapter = sandboxAdapter || null;
  let activeSandboxRuntime = sandboxRuntime || null;
  const stdioIsolationPolicy = resolveSandboxIsolationPolicy({ allowUnisolatedDev: allowUnisolatedStdio });
  const activeRemoteRpcFn = typeof remoteRpcFn === "function" ? remoteRpcFn : null;
  let activeWebSearchExecutor = webSearchExecutor || null;
  const getWebSearchExecutor = () => {
    if (!activeWebSearchExecutor) {
      activeWebSearchExecutor = createRealtimeWebSearchExecutor({
        rootDir: realRoot,
        workspaceId: cleanWs,
        embedTextsImpl: activeEmbedTextsFn,
      });
    }
    return activeWebSearchExecutor;
  };

  let pgWriteQueue = Promise.resolve();
  const enqueuePgWrite = fn => {
    if (!hasPg) return Promise.resolve();
    pgWriteQueue = pgWriteQueue.then(() => fn()).catch(() => {});
    return pgWriteQueue;
  };
  const flushPendingWrites = async () => {
    await pgWriteQueue;
  };
  const pgQuery = async (sqlText, params = []) => {
    if (!hasPg) return [];
    const res = await resolvePgPool.query(convertQuestionPlaceholdersToDollar(sqlText), params);
    return res?.rows || [];
  };
  const pgExec = async (sqlText, params = []) => {
    if (!hasPg) return { changes: 0 };
    const res = await resolvePgPool.query(convertQuestionPlaceholdersToDollar(sqlText), params);
    return { changes: Number(res?.rowCount || 0) };
  };

  let approvalDb = null;
  if (!hasPg && approvalDbPath) {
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
        CREATE TABLE IF NOT EXISTS mcp_telemetry (
          server_id TEXT PRIMARY KEY,
          entries_json TEXT NOT NULL,
          updated_at_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS mcp_tool_vectors (
          tool_key TEXT PRIMARY KEY,
          server_id TEXT NOT NULL,
          manifest_digest TEXT NOT NULL,
          model_id TEXT NOT NULL,
          dims INTEGER NOT NULL,
          vector_json TEXT NOT NULL,
          updated_at_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS mcp_tool_transitions (
          role TEXT NOT NULL,
          prev_tool TEXT NOT NULL,
          next_tool TEXT NOT NULL,
          transition_count INTEGER NOT NULL,
          success_count INTEGER NOT NULL,
          last_used_at_ms INTEGER NOT NULL,
          PRIMARY KEY (role, prev_tool, next_tool)
        );
      `);
      try {
        const telRows = approvalDb.prepare("SELECT server_id, entries_json FROM mcp_telemetry").all();
        for (const r of telRows) {
          const id = sanitizeMcpServerId(r.server_id);
          const arr = JSON.parse(String(r.entries_json || "[]"));
          if (id && Array.isArray(arr)) telemetryByConnector.set(id, arr.slice(-200));
        }
      } catch {}
      try {
        const vecRows = approvalDb
          .prepare("SELECT tool_key, server_id, manifest_digest, model_id, dims, vector_json, updated_at_ms FROM mcp_tool_vectors")
          .all();
        for (const r of vecRows) {
          const vec = JSON.parse(String(r.vector_json || "[]"));
          if (r.tool_key && Array.isArray(vec) && vec.length > 0) {
            toolVectorsCache.set(String(r.tool_key), {
              toolKey: String(r.tool_key),
              serverId: String(r.server_id || ""),
              manifestDigest: String(r.manifest_digest || ""),
              modelId: String(r.model_id || "gemini-embedding-2"),
              vector: vec,
              updatedAtMs: Number(r.updated_at_ms || 0),
            });
          }
        }
      } catch {}
      try {
        const edgeRows = approvalDb
          .prepare("SELECT role, prev_tool, next_tool, transition_count, success_count, last_used_at_ms FROM mcp_tool_transitions")
          .all();
        for (const r of edgeRows) {
          const role = String(r.role || "worker");
          const prevTool = String(r.prev_tool || "");
          const nextTool = String(r.next_tool || "");
          if (prevTool && nextTool) {
            transitionGraphCache.set(`${role}::${prevTool}::${nextTool}`, {
              role,
              prevTool,
              nextTool,
              transitionCount: Number(r.transition_count || 0),
              successCount: Number(r.success_count || 0),
              lastUsedAtMs: Number(r.last_used_at_ms || 0),
            });
          }
        }
      } catch {}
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
    attestedDigest: computeMcpManifestDigest(BUILTIN_TOOLS, BUILTIN_RESOURCES),
    driftDetected: false,
    trustedTools: [],
    faultInjection: normalizeFaultInjectionConfig({ mode: "none" }),
    interfaceDesign: normalizeInterfaceDesignConfig({ interfaceProfile: "full", augmentDescriptions: false }),
    protocolProfile: normalizeMcpProtocolProfile({}, { transport: "builtin", attested: true }),
    tools: BUILTIN_TOOLS,
    resources: BUILTIN_RESOURCES,
  });

  const buildDefaultWebSearchBuiltin = () => {
    const nowMs = Date.now();
    return {
      id: BUILTIN_WEB_SEARCH_CONNECTOR_ID,
      name: BUILTIN_WEB_SEARCH_CONNECTOR_NAME,
      transport: "builtin",
      builtIn: true,
      untrustedExternalReads: true,
      enabled: true,
      enabledRoles: ["coordinator", "worker"],
      writePolicy: "deny",
      status: "connected",
      lastError: "",
      lastSyncedAt: new Date(nowMs).toISOString(),
      attestedDigest: computeMcpManifestDigest(REALTIME_WEB_SEARCH_TOOLS, REALTIME_WEB_SEARCH_RESOURCES),
      driftDetected: false,
      trustedTools: [],
      faultInjection: normalizeFaultInjectionConfig({ mode: "none" }),
      interfaceDesign: normalizeInterfaceDesignConfig({ interfaceProfile: "compact_4tool", augmentDescriptions: false }),
      protocolProfile: normalizeMcpProtocolProfile({}, { transport: "builtin", attested: true }),
      discoveryCache: {
        toolsTtlMs: WEB_SEARCH_TOOLS_LIST_TTL_MS,
        resourcesTtlMs: WEB_SEARCH_RESOURCES_LIST_TTL_MS,
        cachedAtMs: nowMs,
        toolsExpiresAtMs: nowMs + WEB_SEARCH_TOOLS_LIST_TTL_MS,
        resourcesExpiresAtMs: nowMs + WEB_SEARCH_RESOURCES_LIST_TTL_MS,
        cacheHits: 0,
      },
      tools: REALTIME_WEB_SEARCH_TOOLS,
      resources: REALTIME_WEB_SEARCH_RESOURCES,
    };
  };

  const generateWebhookSecret = () => `whsec_${crypto.randomBytes(24).toString("hex")}`;
  const maskWebhookSecret = secret => {
    const s = String(secret || "").trim();
    if (!s) return "";
    return s.length > 14 ? `${s.slice(0, 10)}...${s.slice(-4)}` : `${s.slice(0, 6)}****`;
  };

  const extractConnectorSecrets = conn => {
    if (!conn || typeof conn !== "object") {
      return { authToken: "", refreshToken: "", oauthClientSecret: "", webhookSecret: "", headers: {}, envVars: {} };
    }
    const sealed = conn.sealedSecrets ? unsealSecretObjectSync(conn.sealedSecrets, sealKeyBytes) : null;
    return {
      authToken: String(conn.authToken || sealed?.authToken || ""),
      refreshToken: String(conn.refreshToken || sealed?.refreshToken || ""),
      oauthClientSecret: String(conn.oauthClientSecret || sealed?.oauthClientSecret || ""),
      webhookSecret: String(conn.webhookSecret || sealed?.webhookSecret || ""),
      headers:
        conn.headers && typeof conn.headers === "object" && Object.keys(conn.headers).length > 0
          ? conn.headers
          : (sealed?.headers && typeof sealed.headers === "object" ? sealed.headers : {}),
      envVars:
        conn.envVars && typeof conn.envVars === "object" && Object.keys(conn.envVars).length > 0
          ? conn.envVars
          : (sealed?.envVars && typeof sealed.envVars === "object" ? sealed.envVars : {}),
    };
  };

  const collectSecretStrings = conn => {
    const sec = extractConnectorSecrets(conn);
    const out = [];
    if (sec.authToken) out.push(sec.authToken);
    if (sec.refreshToken) out.push(sec.refreshToken);
    if (sec.oauthClientSecret) out.push(sec.oauthClientSecret);
    if (sec.webhookSecret) out.push(sec.webhookSecret);
    for (const v of Object.values(sec.headers || {})) {
      if (typeof v === "string" && v.trim()) out.push(v);
    }
    return out;
  };

  const syncConnectorToBroker = async conn => {
    if (!conn || conn.builtIn || !activeCredentialBroker?.isReady?.()) return conn;
    const sec = extractConnectorSecrets(conn);
    const hasHttpSecrets = Boolean(sec.authToken || sec.refreshToken || sec.oauthClientSecret || Object.keys(sec.headers || {}).length > 0);
    if (!hasHttpSecrets) return conn;
    if (conn.transport !== "streamable_http" && conn.transport !== "curated_hybrid") {
      return conn;
    }
    try {
      const res = await activeCredentialBroker.syncMcpConnector({
        serverId: conn.id,
        endpoint: conn.endpoint || "",
        authToken: sec.authToken,
        headers: sec.headers,
      });
      if (res?.handle) {
        conn.authHandle = res.handle;
        conn.hasAuth = true;
        conn.sealedSecrets = sealSecretObjectSync(sec, sealKeyBytes);
        delete conn.authToken;
        delete conn.refreshToken;
        delete conn.oauthClientSecret;
        delete conn.headers;
      }
    } catch {}
    return conn;
  };

  const stripSecretsForStorage = conn => {
    const secrets = extractConnectorSecrets(conn);
    const hasSecrets = Boolean(
      secrets.authToken ||
        secrets.refreshToken ||
        secrets.oauthClientSecret ||
        secrets.webhookSecret ||
        Object.keys(secrets.headers).length > 0 ||
        Object.keys(secrets.envVars).length > 0
    );
    const {
      authToken: _at,
      refreshToken: _rt,
      oauthClientSecret: _ocs,
      webhookSecret: _ws,
      headers: _hdr,
      envVars: _env,
      encryptedSecrets: _es,
      sealedSecrets: _ss,
      authHandle: _ah,
      ...rest
    } = conn;
    return {
      ...rest,
      hasAuth: Boolean(hasSecrets || conn.transport === "webmcp_bridge"),
      hasWebhookSecret: Boolean(secrets.webhookSecret || conn.hasWebhookSecret),
      webhookSecretPreview: String(conn.webhookSecretPreview || (secrets.webhookSecret ? maskWebhookSecret(secrets.webhookSecret) : "")),
      ...(hasSecrets ? { encryptedSecrets: sealSecretObjectSync(secrets, sealKeyBytes) } : {}),
    };
  };

  const publishMcpSync = () => {
    if (!hasPg || !coordinator?.isRemoteEnabled?.()) return;
    void coordinator
      .publish?.(`mcp:sync:${cleanWs}`, {
        workspaceId: cleanWs,
        originReplicaId: coordinator.replicaId || "",
        updatedAtMs: Date.now(),
      })
      .catch(() => {});
  };

  const buildPersistSnapshot = () => {
    const builtin = connectors.get(BUILTIN_STUDY_CONNECTOR_ID);
    const webSearchBuiltin = connectors.get(BUILTIN_WEB_SEARCH_CONNECTOR_ID);
    const custom = Array.from(connectors.values())
      .filter(c => c.id !== BUILTIN_STUDY_CONNECTOR_ID && c.id !== BUILTIN_WEB_SEARCH_CONNECTOR_ID)
      .map(stripSecretsForStorage);
    return {
      updatedAt: new Date().toISOString(),
      routingConfig: normalizeEcosystemRoutingConfig(routingConfig),
      builtin: builtin
        ? {
            enabled: builtin.enabled,
            enabledRoles: builtin.enabledRoles,
            writePolicy: builtin.writePolicy,
            proxyExecutionTier: normalizeProxyExecutionTier(builtin.proxyExecutionTier, builtin),
            faultInjection: normalizeFaultInjectionConfig(builtin.faultInjection),
            interfaceDesign: normalizeInterfaceDesignConfig(builtin.interfaceDesign),
            gatewayAuthPolicy: normalizeGatewayAuthPolicy(builtin.gatewayAuthPolicy, builtin),
          }
        : null,
      webSearchBuiltin: webSearchBuiltin
        ? {
            enabled: webSearchBuiltin.enabled,
            enabledRoles: webSearchBuiltin.enabledRoles,
            writePolicy: "deny",
            proxyExecutionTier: normalizeProxyExecutionTier(webSearchBuiltin.proxyExecutionTier, webSearchBuiltin),
            faultInjection: normalizeFaultInjectionConfig(webSearchBuiltin.faultInjection),
            interfaceDesign: normalizeInterfaceDesignConfig(webSearchBuiltin.interfaceDesign),
            gatewayAuthPolicy: normalizeGatewayAuthPolicy(webSearchBuiltin.gatewayAuthPolicy, webSearchBuiltin),
          }
        : null,
      connectors: custom,
      evalHistory: evalHistory.slice(0, 25),
      reverseSubscriptions: reverseSubscriptions.slice(0, MAX_REVERSE_SUBSCRIPTIONS),
      samplingHistory: samplingHistory.slice(0, MAX_SAMPLING_HISTORY),
      scaleMcpSyncMeta: { ...scaleMcpSyncMeta },
    };
  };

  const syncSnapshotToPgNow = async snap => {
    if (!hasPg) return;
    const nowMs = Date.now();
    const builtinOverrides = {
      ...(snap.builtin || {}),
      ...(snap.webSearchBuiltin ? { webSearch: snap.webSearchBuiltin } : {}),
      ...(Array.isArray(snap.reverseSubscriptions) ? { reverseSubscriptions: snap.reverseSubscriptions } : {}),
      ...(Array.isArray(snap.samplingHistory) ? { samplingHistory: snap.samplingHistory } : {}),
      ...(snap.scaleMcpSyncMeta ? { scaleMcpSyncMeta: snap.scaleMcpSyncMeta } : {}),
    };
    await pgExec(
      `INSERT INTO mcp_registry_state (workspace_id, routing_config_json, builtin_overrides_json, eval_history_json, updated_at_ms)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id) DO UPDATE SET
         routing_config_json = excluded.routing_config_json,
         builtin_overrides_json = excluded.builtin_overrides_json,
         eval_history_json = excluded.eval_history_json,
         updated_at_ms = excluded.updated_at_ms`,
      [
        cleanWs,
        JSON.stringify(snap.routingConfig || {}),
        JSON.stringify(builtinOverrides),
        JSON.stringify(snap.evalHistory || []),
        nowMs,
      ]
    );
    const customIds = [];
    for (const rawConn of snap.connectors || []) {
      const { encryptedSecrets, ...cleanData } = rawConn;
      customIds.push(rawConn.id);
      await pgExec(
        `INSERT INTO mcp_connectors (workspace_id, id, label, transport, enabled, data_json, secrets_enc, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NOW())
         ON CONFLICT(workspace_id, id) DO UPDATE SET
           label = excluded.label,
           transport = excluded.transport,
           enabled = excluded.enabled,
           data_json = excluded.data_json,
           secrets_enc = excluded.secrets_enc,
           updated_at = NOW()`,
        [
          cleanWs,
          String(rawConn.id),
          String(rawConn.name || rawConn.id || ""),
          String(rawConn.transport || "streamable_http"),
          rawConn.enabled !== false ? 1 : 0,
          JSON.stringify(cleanData),
          String(encryptedSecrets || ""),
        ]
      );
    }
    if (customIds.length === 0) {
      await pgExec("DELETE FROM mcp_connectors WHERE workspace_id = ?", [cleanWs]);
    } else {
      const placeholders = customIds.map(() => "?").join(", ");
      await pgExec(
        `DELETE FROM mcp_connectors WHERE workspace_id = ? AND id NOT IN (${placeholders})`,
        [cleanWs, ...customIds]
      );
    }
    publishMcpSync();
  };

  const persistStateAsync = async () => {
    const snap = buildPersistSnapshot();
    if (hasPg) {
      await enqueuePgWrite(() => syncSnapshotToPgNow(snap));
      return;
    }
    try {
      const dir = path.dirname(persistFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        persistFile,
        JSON.stringify(
          {
            updatedAt: snap.updatedAt,
            routingConfig: snap.routingConfig,
            builtin: snap.builtin,
            webSearchBuiltin: snap.webSearchBuiltin,
            connectors: snap.connectors,
            reverseSubscriptions: snap.reverseSubscriptions,
            samplingHistory: snap.samplingHistory,
          },
          null,
          2
        ),
        "utf8"
      );
    } catch {}
  };

  const persistToDisk = () => {
    const snap = buildPersistSnapshot();
    if (hasPg) {
      enqueuePgWrite(() => syncSnapshotToPgNow(snap));
      return;
    }
    try {
      const dir = path.dirname(persistFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        persistFile,
        JSON.stringify(
          {
            updatedAt: snap.updatedAt,
            routingConfig: snap.routingConfig,
            builtin: snap.builtin,
            webSearchBuiltin: snap.webSearchBuiltin,
            connectors: snap.connectors,
            reverseSubscriptions: snap.reverseSubscriptions,
            samplingHistory: snap.samplingHistory,
            scaleMcpSyncMeta: snap.scaleMcpSyncMeta,
          },
          null,
          2
        ),
        "utf8"
      );
    } catch {}
  };

  const persistEvalHistoryAsync = async () => {
    const snap = buildPersistSnapshot();
    if (hasPg) {
      await enqueuePgWrite(async () => {
        await pgExec(
          `INSERT INTO mcp_registry_state (workspace_id, routing_config_json, builtin_overrides_json, eval_history_json, updated_at_ms)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(workspace_id) DO UPDATE SET
             eval_history_json = excluded.eval_history_json,
             updated_at_ms = excluded.updated_at_ms`,
          [
            cleanWs,
            JSON.stringify(snap.routingConfig || {}),
            JSON.stringify(snap.builtin || {}),
            JSON.stringify(snap.evalHistory || []),
            Date.now(),
          ]
        );
        publishMcpSync();
      });
      return;
    }
    try {
      const dir = path.dirname(evalHistoryFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(evalHistoryFile, JSON.stringify({ updatedAt: snap.updatedAt, runs: snap.evalHistory }, null, 2), "utf8");
    } catch {}
  };

  const persistEvalHistory = () => {
    if (hasPg) {
      void persistEvalHistoryAsync();
      return;
    }
    try {
      const dir = path.dirname(evalHistoryFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(evalHistoryFile, JSON.stringify({ updatedAt: new Date().toISOString(), runs: evalHistory.slice(0, 25) }, null, 2), "utf8");
    } catch {}
  };

  const loadEvalHistory = () => {
    if (hasPg || !fs.existsSync(evalHistoryFile)) return;
    try {
      const saved = JSON.parse(fs.readFileSync(evalHistoryFile, "utf8"));
      if (Array.isArray(saved?.runs)) {
        evalHistory.push(...saved.runs.slice(0, 25));
      }
    } catch {}
  };

  const recordToolTelemetry = (serverId, entry) => {
    const id = sanitizeMcpServerId(serverId);
    const arr = telemetryByConnector.get(id) || [];
    arr.push(entry);
    if (arr.length > 200) arr.splice(0, arr.length - 200);
    telemetryByConnector.set(id, arr);
    const nowMs = Date.now();
    const json = JSON.stringify(arr);
    if (hasPg) {
      enqueuePgWrite(() =>
        pgExec(
          `INSERT INTO mcp_telemetry (workspace_id, server_id, entries_json, updated_at_ms)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(workspace_id, server_id) DO UPDATE SET
             entries_json = excluded.entries_json,
             updated_at_ms = excluded.updated_at_ms`,
          [cleanWs, id, json, nowMs]
        )
      );
      return;
    }
    if (approvalDb) {
      try {
        approvalDb
          .prepare(
            `INSERT INTO mcp_telemetry (server_id, entries_json, updated_at_ms)
             VALUES (?, ?, ?)
             ON CONFLICT(server_id) DO UPDATE SET
               entries_json = excluded.entries_json,
               updated_at_ms = excluded.updated_at_ms`
          )
          .run(id, json, nowMs);
      } catch {}
    }
  };

  const getTelemetry = serverId => {
    const id = sanitizeMcpServerId(serverId);
    return summarizeConnectorMetrics(telemetryByConnector.get(id) || []);
  };

  const hydrateConnectorRecord = (raw, secretsEncOverride = "") => {
    if (!raw || !raw.id || raw.id === BUILTIN_STUDY_CONNECTOR_ID || raw.id === BUILTIN_WEB_SEARCH_CONNECTOR_ID) return null;
    const hydrated = { ...raw };
    hydrated.faultInjection = normalizeFaultInjectionConfig(hydrated.faultInjection);
    hydrated.interfaceDesign = normalizeInterfaceDesignConfig(hydrated.interfaceDesign);
    hydrated.proxyExecutionTier = normalizeProxyExecutionTier(hydrated.proxyExecutionTier, hydrated);
    hydrated.protocolProfile = normalizeMcpProtocolProfile(hydrated.protocolProfile, {
      transport: hydrated.transport || "streamable_http",
      attested: Boolean(hydrated.attestedDigest),
      driftDetected: Boolean(hydrated.driftDetected),
    });
    hydrated.gatewayAuthPolicy = normalizeGatewayAuthPolicy(hydrated.gatewayAuthPolicy, hydrated);
    if (hydrated.twoWayChannel && typeof hydrated.twoWayChannel === "object") {
      hydrated.twoWayChannel = normalizeTwoWayChannelConfig(hydrated.twoWayChannel, hydrated, allowLocalhost);
    }
    if (Array.isArray(hydrated.twoWayEvents)) {
      hydrated.twoWayEvents = hydrated.twoWayEvents.slice(0, MAX_TWO_WAY_EVENTS);
    }
    if (Array.isArray(hydrated.pendingElicitations)) {
      hydrated.pendingElicitations = hydrated.pendingElicitations.slice(0, MAX_PENDING_ELICITATIONS);
    }
    const sealed = String(secretsEncOverride || hydrated.encryptedSecrets || "");
    let migratedPlaintext = false;
    if (sealed && sealed.startsWith(SEAL_PREFIX)) {
      const decrypted = unsealSecretObjectSync(sealed, sealKeyBytes);
      delete hydrated.encryptedSecrets;
      if (decrypted) {
        hydrated.authToken = String(decrypted.authToken || "");
        hydrated.refreshToken = String(decrypted.refreshToken || "");
        hydrated.oauthClientSecret = String(decrypted.oauthClientSecret || "");
        hydrated.webhookSecret = String(decrypted.webhookSecret || "");
        hydrated.headers = decrypted.headers && typeof decrypted.headers === "object" ? decrypted.headers : {};
        hydrated.envVars = decrypted.envVars && typeof decrypted.envVars === "object" ? decrypted.envVars : {};
      }
    } else if (
      hydrated.authToken ||
      hydrated.oauthClientSecret ||
      hydrated.webhookSecret ||
      (hydrated.headers && Object.keys(hydrated.headers).length > 0) ||
      (hydrated.envVars && Object.keys(hydrated.envVars).length > 0)
    ) {
      migratedPlaintext = true;
    }
    hydrated.hasWebhookSecret = Boolean(hydrated.hasWebhookSecret || hydrated.webhookSecret);
    if (!hydrated.webhookSecretPreview && hydrated.webhookSecret) {
      hydrated.webhookSecretPreview = maskWebhookSecret(hydrated.webhookSecret);
    }
    return { hydrated, migratedPlaintext };
  };

  const loadFromDisk = () => {
    connectors.set(BUILTIN_STUDY_CONNECTOR_ID, buildDefaultBuiltin());
    connectors.set(BUILTIN_WEB_SEARCH_CONNECTOR_ID, buildDefaultWebSearchBuiltin());
    if (hasPg || !fs.existsSync(persistFile)) return;
    let migratedPlaintext = false;
    try {
      const saved = JSON.parse(fs.readFileSync(persistFile, "utf8"));
      if (saved?.routingConfig && typeof saved.routingConfig === "object") {
        routingConfig = normalizeEcosystemRoutingConfig(saved.routingConfig);
      }
      if (saved?.builtin && typeof saved.builtin === "object") {
        const cur = connectors.get(BUILTIN_STUDY_CONNECTOR_ID);
        if (typeof saved.builtin.enabled === "boolean") cur.enabled = saved.builtin.enabled;
        if (Array.isArray(saved.builtin.enabledRoles)) cur.enabledRoles = saved.builtin.enabledRoles;
        if (saved.builtin.writePolicy === "deny" || saved.builtin.writePolicy === "ask") {
          cur.writePolicy = saved.builtin.writePolicy;
        }
        if (saved.builtin.proxyExecutionTier) {
          cur.proxyExecutionTier = normalizeProxyExecutionTier(saved.builtin.proxyExecutionTier, cur);
        }
        if (saved.builtin.faultInjection) {
          cur.faultInjection = normalizeFaultInjectionConfig(saved.builtin.faultInjection);
        }
        if (saved.builtin.interfaceDesign) {
          cur.interfaceDesign = normalizeInterfaceDesignConfig(saved.builtin.interfaceDesign);
        }
        if (saved.builtin.gatewayAuthPolicy) {
          cur.gatewayAuthPolicy = normalizeGatewayAuthPolicy(saved.builtin.gatewayAuthPolicy, cur);
        }
      }
      if (saved?.webSearchBuiltin && typeof saved.webSearchBuiltin === "object") {
        const curWs = connectors.get(BUILTIN_WEB_SEARCH_CONNECTOR_ID);
        if (typeof saved.webSearchBuiltin.enabled === "boolean") curWs.enabled = saved.webSearchBuiltin.enabled;
        if (Array.isArray(saved.webSearchBuiltin.enabledRoles)) curWs.enabledRoles = saved.webSearchBuiltin.enabledRoles;
        if (saved.webSearchBuiltin.proxyExecutionTier) {
          curWs.proxyExecutionTier = normalizeProxyExecutionTier(saved.webSearchBuiltin.proxyExecutionTier, curWs);
        }
        if (saved.webSearchBuiltin.faultInjection) {
          curWs.faultInjection = normalizeFaultInjectionConfig(saved.webSearchBuiltin.faultInjection);
        }
        if (saved.webSearchBuiltin.interfaceDesign) {
          curWs.interfaceDesign = normalizeInterfaceDesignConfig(saved.webSearchBuiltin.interfaceDesign);
        }
        if (saved.webSearchBuiltin.gatewayAuthPolicy) {
          curWs.gatewayAuthPolicy = normalizeGatewayAuthPolicy(saved.webSearchBuiltin.gatewayAuthPolicy, curWs);
        }
      }
      for (const raw of Array.isArray(saved?.connectors) ? saved.connectors : []) {
        const res = hydrateConnectorRecord(raw);
        if (!res) continue;
        if (res.migratedPlaintext) migratedPlaintext = true;
        connectors.set(res.hydrated.id, res.hydrated);
      }
      if (Array.isArray(saved?.reverseSubscriptions)) {
        reverseSubscriptions.splice(
          0,
          reverseSubscriptions.length,
          ...saved.reverseSubscriptions.slice(0, MAX_REVERSE_SUBSCRIPTIONS)
        );
      }
      if (Array.isArray(saved?.samplingHistory)) {
        samplingHistory.splice(
          0,
          samplingHistory.length,
          ...saved.samplingHistory.slice(0, MAX_SAMPLING_HISTORY)
        );
      }
      if (saved?.scaleMcpSyncMeta && typeof saved.scaleMcpSyncMeta === "object") {
        scaleMcpSyncMeta = {
          lastFullSyncAt: String(saved.scaleMcpSyncMeta.lastFullSyncAt || ""),
          syncRunCount: Number(saved.scaleMcpSyncMeta.syncRunCount || 0),
          indexVersion: Math.max(1, Number(saved.scaleMcpSyncMeta.indexVersion || 1)),
          lastSyncSummary: String(saved.scaleMcpSyncMeta.lastSyncSummary || ""),
        };
      }
    } catch {}
    if (migratedPlaintext) {
      persistToDisk();
    }
  };

  let hydrateInFlight = null;
  const hydrateFromDb = async () => {
    if (!hasPg) return { hydrated: false, mode: "local" };
    if (hydrateInFlight) return hydrateInFlight;
    hydrateInFlight = (async () => {
      await flushPendingWrites();
      const [stateRows, connRows, telRows, vecRows, edgeRows, approvalRows] = await Promise.all([
        pgQuery(
          "SELECT routing_config_json, builtin_overrides_json, eval_history_json FROM mcp_registry_state WHERE workspace_id = ?",
          [cleanWs]
        ),
        pgQuery(
          "SELECT id, label, transport, enabled, data_json, secrets_enc FROM mcp_connectors WHERE workspace_id = ?",
          [cleanWs]
        ),
        pgQuery(
          "SELECT server_id, entries_json FROM mcp_telemetry WHERE workspace_id = ?",
          [cleanWs]
        ),
        pgQuery(
          "SELECT tool_key, server_id, manifest_digest, model_id, dims, vector_json, updated_at_ms FROM mcp_tool_vectors WHERE workspace_id = ?",
          [cleanWs]
        ),
        pgQuery(
          "SELECT role, prev_tool, next_tool, transition_count, success_count, last_used_at_ms FROM mcp_tool_transitions WHERE workspace_id = ?",
          [cleanWs]
        ),
        pgQuery(
          "SELECT approval_id, state_json, created_at_ms FROM mcp_pending_approvals WHERE workspace_id = ? AND created_at_ms >= ?",
          [cleanWs, Date.now() - approvalTtlMs]
        ),
      ]);

      const builtin = buildDefaultBuiltin();
      const webSearchBuiltin = buildDefaultWebSearchBuiltin();
      const st = stateRows[0];
      if (st) {
        try {
          const parsedRouting = JSON.parse(String(st.routing_config_json || "{}"));
          if (parsedRouting && typeof parsedRouting === "object" && Object.keys(parsedRouting).length > 0) {
            routingConfig = normalizeEcosystemRoutingConfig(parsedRouting);
          }
        } catch {}
        try {
          const parsedBuiltin = JSON.parse(String(st.builtin_overrides_json || "{}"));
          if (parsedBuiltin && typeof parsedBuiltin === "object") {
            if (typeof parsedBuiltin.enabled === "boolean") builtin.enabled = parsedBuiltin.enabled;
            if (Array.isArray(parsedBuiltin.enabledRoles)) builtin.enabledRoles = parsedBuiltin.enabledRoles;
            if (parsedBuiltin.writePolicy === "deny" || parsedBuiltin.writePolicy === "ask") {
              builtin.writePolicy = parsedBuiltin.writePolicy;
            }
            if (parsedBuiltin.proxyExecutionTier) {
              builtin.proxyExecutionTier = normalizeProxyExecutionTier(parsedBuiltin.proxyExecutionTier, builtin);
            }
            if (parsedBuiltin.faultInjection) {
              builtin.faultInjection = normalizeFaultInjectionConfig(parsedBuiltin.faultInjection);
            }
            if (parsedBuiltin.interfaceDesign) {
              builtin.interfaceDesign = normalizeInterfaceDesignConfig(parsedBuiltin.interfaceDesign);
            }
            if (parsedBuiltin.gatewayAuthPolicy) {
              builtin.gatewayAuthPolicy = normalizeGatewayAuthPolicy(parsedBuiltin.gatewayAuthPolicy, builtin);
            }
            if (parsedBuiltin.webSearch && typeof parsedBuiltin.webSearch === "object") {
              const wsOv = parsedBuiltin.webSearch;
              if (typeof wsOv.enabled === "boolean") webSearchBuiltin.enabled = wsOv.enabled;
              if (Array.isArray(wsOv.enabledRoles)) webSearchBuiltin.enabledRoles = wsOv.enabledRoles;
              if (wsOv.proxyExecutionTier) {
                webSearchBuiltin.proxyExecutionTier = normalizeProxyExecutionTier(wsOv.proxyExecutionTier, webSearchBuiltin);
              }
              if (wsOv.faultInjection) {
                webSearchBuiltin.faultInjection = normalizeFaultInjectionConfig(wsOv.faultInjection);
              }
              if (wsOv.interfaceDesign) {
                webSearchBuiltin.interfaceDesign = normalizeInterfaceDesignConfig(wsOv.interfaceDesign);
              }
              if (wsOv.gatewayAuthPolicy) {
                webSearchBuiltin.gatewayAuthPolicy = normalizeGatewayAuthPolicy(wsOv.gatewayAuthPolicy, webSearchBuiltin);
              }
            }
            if (Array.isArray(parsedBuiltin.reverseSubscriptions)) {
              reverseSubscriptions.splice(
                0,
                reverseSubscriptions.length,
                ...parsedBuiltin.reverseSubscriptions.slice(0, MAX_REVERSE_SUBSCRIPTIONS)
              );
            }
            if (parsedBuiltin.scaleMcpSyncMeta && typeof parsedBuiltin.scaleMcpSyncMeta === "object") {
              scaleMcpSyncMeta = {
                lastFullSyncAt: String(parsedBuiltin.scaleMcpSyncMeta.lastFullSyncAt || ""),
                syncRunCount: Number(parsedBuiltin.scaleMcpSyncMeta.syncRunCount || 0),
                indexVersion: Math.max(1, Number(parsedBuiltin.scaleMcpSyncMeta.indexVersion || 1)),
                lastSyncSummary: String(parsedBuiltin.scaleMcpSyncMeta.lastSyncSummary || ""),
              };
            }
            if (Array.isArray(parsedBuiltin.samplingHistory)) {
              samplingHistory.splice(
                0,
                samplingHistory.length,
                ...parsedBuiltin.samplingHistory.slice(0, MAX_SAMPLING_HISTORY)
              );
            }
          }
        } catch {}
        try {
          const parsedEval = JSON.parse(String(st.eval_history_json || "[]"));
          if (Array.isArray(parsedEval)) {
            evalHistory.splice(0, evalHistory.length, ...parsedEval.slice(0, 25));
          }
        } catch {}
      }

      const nextCustom = [];
      for (const r of connRows) {
        try {
          const raw = JSON.parse(String(r.data_json || "{}"));
          raw.id = raw.id || String(r.id || "");
          if (typeof r.enabled === "number") raw.enabled = r.enabled !== 0;
          const res = hydrateConnectorRecord(raw, String(r.secrets_enc || ""));
          if (!res) continue;
          await syncConnectorToBroker(res.hydrated);
          nextCustom.push(res.hydrated);
        } catch {}
      }

      connectors.clear();
      connectors.set(BUILTIN_STUDY_CONNECTOR_ID, builtin);
      connectors.set(BUILTIN_WEB_SEARCH_CONNECTOR_ID, webSearchBuiltin);
      for (const c of nextCustom) {
        connectors.set(c.id, c);
      }

      telemetryByConnector.clear();
      for (const r of telRows) {
        try {
          const id = sanitizeMcpServerId(r.server_id);
          const arr = JSON.parse(String(r.entries_json || "[]"));
          if (id && Array.isArray(arr)) telemetryByConnector.set(id, arr.slice(-200));
        } catch {}
      }

      toolVectorsCache.clear();
      for (const r of vecRows) {
        try {
          const vec = JSON.parse(String(r.vector_json || "[]"));
          if (r.tool_key && Array.isArray(vec) && vec.length > 0) {
            toolVectorsCache.set(String(r.tool_key), {
              toolKey: String(r.tool_key),
              serverId: String(r.server_id || ""),
              manifestDigest: String(r.manifest_digest || ""),
              modelId: String(r.model_id || "gemini-embedding-2"),
              vector: vec,
              updatedAtMs: Number(r.updated_at_ms || 0),
            });
          }
        } catch {}
      }

      transitionGraphCache.clear();
      for (const r of edgeRows) {
        const role = String(r.role || "worker");
        const prevTool = String(r.prev_tool || "");
        const nextTool = String(r.next_tool || "");
        if (prevTool && nextTool) {
          transitionGraphCache.set(`${role}::${prevTool}::${nextTool}`, {
            role,
            prevTool,
            nextTool,
            transitionCount: Number(r.transition_count || 0),
            successCount: Number(r.success_count || 0),
            lastUsedAtMs: Number(r.last_used_at_ms || 0),
          });
        }
      }

      pendingApprovals.clear();
      for (const r of approvalRows) {
        try {
          const parsed = JSON.parse(String(r.state_json || "{}"));
          if (r.approval_id && parsed && typeof parsed === "object") {
            pendingApprovals.set(String(r.approval_id), {
              ...parsed,
              createdAtMs: Number(r.created_at_ms || parsed.createdAtMs || 0),
            });
          }
        } catch {}
      }

      return {
        hydrated: true,
        mode: "postgres",
        connectorCount: connectors.size,
      };
    })().finally(() => {
      hydrateInFlight = null;
    });
    return hydrateInFlight;
  };

  let unsubscribeMcpSync = null;
  if (hasPg && typeof coordinator?.subscribe === "function") {
    unsubscribeMcpSync = coordinator.subscribe(`mcp:sync:${cleanWs}`, evt => {
      if (evt?.originReplicaId && evt.originReplicaId === coordinator.replicaId) return;
      void hydrateFromDb().catch(() => {});
    });
  }

  loadFromDisk();
  loadEvalHistory();

  const closeStdioEntry = (serverId, reason = "closed") => {
    const cleanId = sanitizeMcpServerId(serverId);
    const entry = stdioPool.get(cleanId);
    if (!entry) return false;
    entry.state = "closed";
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
    stdioPool.delete(cleanId);
    entry.mux?.rejectAll?.(`stdio MCP connection ${reason}`);
    try { entry.child.stdin?.end?.(); } catch {}
    try { entry.child.kill?.("SIGTERM"); } catch {}
    return true;
  };

  const bumpStdioIdleTimer = entry => {
    if (!entry || entry.state === "closed") return;
    if (entry.idleTimer) clearTimeout(entry.idleTimer);
    entry.idleTimer = setTimeout(() => {
      if ((entry.mux?.size?.() || entry.pending?.size || 0) > 0) {
        bumpStdioIdleTimer(entry);
        return;
      }
      closeStdioEntry(entry.serverId, "idle TTL expired");
    }, effectiveStdioIdleTtlMs);
    if (typeof entry.idleTimer.unref === "function") entry.idleTimer.unref();
  };

  const sendStdioRawRpc = (entry, method, params = {}, { timeoutMs = 12_000, isNotification = false, signal = null } = {}) => {
    if (!entry || entry.state === "closed" || entry.child.killed || entry.child.exitCode !== null) {
      return Promise.reject(new Error("stdio MCP process is not running"));
    }
    return entry.mux.dispatch(
      wireJson => {
        entry.child.stdin.write(`${wireJson}\n`);
      },
      {
        method,
        params,
        timeoutMs,
        isNotification,
        signal,
      }
    );
  };

  const getOrCreateStdioEntry = async (conn, { forceRespawn = false, timeoutMs = 12_000, preferSandbox = false } = {}) => {
    const serverId = sanitizeMcpServerId(conn.id, conn.name);
    const check = validateStdioCommand(conn.command, conn.args || []);
    if (!check.ok) throw new Error(check.error);
    const effectiveSandbox = Boolean(preferSandbox || conn.proxyExecutionTier === "sandbox");
    const fingerprint = `${computeStdioConfigFingerprint(check.command, check.args, conn.envVars || {})}:${effectiveSandbox ? "sbx" : "std"}`;
    const existing = stdioPool.get(serverId);

    if (
      !forceRespawn &&
      existing &&
      existing.state !== "closed" &&
      existing.fingerprint === fingerprint &&
      !existing.child.killed &&
      existing.child.exitCode === null
    ) {
      await existing.readyPromise;
      existing.lastUsedAtMs = Date.now();
      bumpStdioIdleTimer(existing);
      return existing;
    }

    if (existing) {
      closeStdioEntry(serverId, "reconfigured");
    }

    let child;
    let stdioIsolationTier = "isolation_blocked";
    const adapterIso = activeSandboxAdapter?.getIsolationStatus?.();
    const canUseMicroVmStdio = Boolean(
      activeSandboxAdapter &&
      typeof activeSandboxAdapter.spawnStdioMcp === "function" &&
      (adapterIso ? adapterIso.microVmWorkerAvailable : activeSandboxAdapter.isAvailable?.() !== false)
    );

    if (canUseMicroVmStdio) {
      child = await activeSandboxAdapter.spawnStdioMcp({
        workspaceId: cleanWs,
        command: check.command,
        args: check.args,
        envVars: conn.envVars || {},
        allowNetwork: effectiveSandbox ? false : Boolean(conn.allowNetwork),
      });
      stdioIsolationTier = String(child?.isolationTier || adapterIso?.isolationTier || "microvm_gvisor");
    } else if (activeSandboxRuntime && typeof activeSandboxRuntime.prepareCommandExecutionSpec === "function") {
      const spec = await activeSandboxRuntime.prepareCommandExecutionSpec(cleanWs, {
        command: check.command,
        args: check.args,
        allowNetwork: effectiveSandbox ? false : Boolean(conn.allowNetwork),
        extraEnv: buildSafeSubprocessEnv(conn.envVars || {}),
      });
      child = spawn(spec.spawnCommand, spec.spawnArgs, {
        cwd: spec.cwd,
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
        env: spec.env,
      });
      stdioIsolationTier = String(spec.isolationTier || "linux_bwrap");
    } else {
      if (stdioIsolationPolicy.requireIsolation) {
        const err = new Error(
          stdioIsolationPolicy.isProduction
            ? "stdio MCP spawn blocked in production: MicroVM worker or bubblewrap sandbox runtime is required."
            : "stdio MCP spawn blocked (fail-closed): attach a MicroVM/bwrap sandbox runtime or set allowUnisolatedStdio: true / AIKB_ALLOW_UNISOLATED_DEV=1 for local dev."
        );
        err.code = "ISOLATION_UNAVAILABLE";
        throw err;
      }
      child = spawn(check.command, check.args, {
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
        env: buildSafeSubprocessEnv(conn.envVars || {}),
      });
      stdioIsolationTier = effectiveSandbox ? "sandbox_guarded_dev" : "dev_opt_in";
    }

    const mux = createJsonRpcIdMultiplexer({
      defaultTimeoutMs: timeoutMs,
      onServerMessage: msg => {
        if (!msg || typeof msg.method !== "string") return;
        emitReverseStreamEvent({
          type: msg.method,
          connectorId: serverId,
          connectorName: conn.name || serverId,
          transport: "stdio",
          payload: msg.params || {},
        });
      },
    });

    const entry = {
      serverId,
      fingerprint,
      child,
      pid: Number(child.pid || 0),
      isolationTier: stdioIsolationTier,
      mux,
      pending: mux.pendingMap,
      readyPromise: null,
      protocolVersion: conn.protocolProfile?.protocolVersion || MCP_PROTOCOL_LATEST,
      requestedVersion: MCP_PROTOCOL_LATEST,
      initResult: {},
      stderrBuf: "",
      idleTimer: null,
      createdAtMs: Date.now(),
      lastUsedAtMs: Date.now(),
      callCount: 0,
      spawnCount: (existing?.spawnCount || 0) + 1,
      state: "starting",
    };

    child.stdout.on("data", chunk => {
      mux.feedChunk(chunk);
    });

    child.stderr.on("data", chunk => {
      if (entry.stderrBuf.length < 2000) entry.stderrBuf += chunk.toString("utf8");
    });

    const handleTermination = reason => {
      if (entry.state === "closed") return;
      entry.state = "closed";
      if (entry.idleTimer) {
        clearTimeout(entry.idleTimer);
        entry.idleTimer = null;
      }
      if (stdioPool.get(serverId) === entry) {
        stdioPool.delete(serverId);
      }
      const errMsg = entry.stderrBuf.trim() || reason;
      mux.rejectAll(errMsg);
    };

    child.on("error", err => handleTermination(err?.message || "stdio MCP spawn error"));
    child.on("close", code => handleTermination(`stdio MCP process exited (${code})`));

    stdioPool.set(serverId, entry);

    entry.readyPromise = (async () => {
      let requestedVersion = MCP_PROTOCOL_LATEST;
      let initMsg = await sendStdioRawRpc(
        entry,
        "initialize",
        buildMcpInitializeParams({
          clientName: "ai-kb-workspace",
          clientVersion: "1.0.0",
          preferVersion: MCP_PROTOCOL_LATEST,
          includeExtensions: true,
        }),
        { timeoutMs }
      );
      if (initMsg?.error && isProtocolVersionMismatchError(initMsg.error.message)) {
        requestedVersion = MCP_PROTOCOL_LEGACY;
        initMsg = await sendStdioRawRpc(
          entry,
          "initialize",
          buildMcpInitializeParams({
            clientName: "ai-kb-workspace",
            clientVersion: "1.0.0",
            preferVersion: MCP_PROTOCOL_LEGACY,
            includeExtensions: false,
          }),
          { timeoutMs }
        );
      }
      if (initMsg?.error) {
        throw new Error(initMsg.error.message || "stdio initialize failed");
      }
      await sendStdioRawRpc(entry, "notifications/initialized", {}, { isNotification: true });
      entry.requestedVersion = requestedVersion;
      entry.initResult = initMsg?.result || {};
      entry.protocolVersion = String(entry.initResult?.protocolVersion || requestedVersion);
      entry.state = "warm";
      entry.lastUsedAtMs = Date.now();
      bumpStdioIdleTimer(entry);
      return entry;
    })();

    try {
      await entry.readyPromise;
      return entry;
    } catch (err) {
      closeStdioEntry(serverId, err?.message || "initialize failed");
      throw err;
    }
  };

  const callPooledStdioRpc = async (conn, method, params = {}, { timeoutMs = 12_000, signal = null, preferSandbox = false } = {}) => {
    let entry = await getOrCreateStdioEntry(conn, { timeoutMs, preferSandbox });
    try {
      entry.lastUsedAtMs = Date.now();
      entry.callCount += 1;
      bumpStdioIdleTimer(entry);
      const msg = await sendStdioRawRpc(entry, method, params, { timeoutMs, signal });
      if (msg?.error) {
        throw new Error(msg.error.message || `stdio ${method} failed`);
      }
      return msg?.result ?? {};
    } catch (err) {
      // Auto-respawn once if pooled child died unexpectedly right before/during RPC
      if (!signal?.aborted && (entry.state === "closed" || entry.child.exitCode !== null)) {
        entry = await getOrCreateStdioEntry(conn, { forceRespawn: true, timeoutMs, preferSandbox });
        entry.lastUsedAtMs = Date.now();
        entry.callCount += 1;
        bumpStdioIdleTimer(entry);
        const retryMsg = await sendStdioRawRpc(entry, method, params, { timeoutMs, signal });
        if (retryMsg?.error) {
          throw new Error(retryMsg.error.message || `stdio ${method} failed`);
        }
        return retryMsg?.result ?? {};
      }
      throw err;
    }
  };

  const getValidHttpSession = conn => {
    const serverId = sanitizeMcpServerId(conn.id, conn.name);
    const cached = httpSessionPool.get(serverId);
    if (!cached) return null;
    if (cached.endpoint !== String(conn.endpoint || "").trim()) {
      httpSessionPool.delete(serverId);
      return null;
    }
    if (Date.now() - cached.lastUsedAtMs > effectiveHttpSessionTtlMs) {
      httpSessionPool.delete(serverId);
      return null;
    }
    return cached;
  };

  const saveHttpSession = (conn, { sessionId = "", protocolVersion = MCP_PROTOCOL_LEGACY, stateless = false, incrementReinit = false } = {}) => {
    const serverId = sanitizeMcpServerId(conn.id, conn.name);
    const prev = httpSessionPool.get(serverId);
    const now = Date.now();
    const record = {
      serverId,
      endpoint: String(conn.endpoint || "").trim(),
      sessionId: String(sessionId || ""),
      protocolVersion: String(protocolVersion || MCP_PROTOCOL_LEGACY),
      stateless: Boolean(stateless),
      createdAtMs: prev?.createdAtMs || now,
      lastUsedAtMs: now,
      callCount: prev?.callCount || 0,
      reinitCount: (prev?.reinitCount || 0) + (incrementReinit ? 1 : 0),
    };
    httpSessionPool.set(serverId, record);
    return record;
  };

  const ensureHttpSession = async (conn, { forceRefresh = false, timeoutMs = 12_000, signal = null } = {}) => {
    const serverId = sanitizeMcpServerId(conn.id, conn.name);
    if (!forceRefresh) {
      const valid = getValidHttpSession(conn);
      if (valid) {
        valid.lastUsedAtMs = Date.now();
        return { ...valid, reused: true };
      }
    } else {
      httpSessionPool.delete(serverId);
    }

    let requestedVersion =
      conn.protocolProfile?.protocolVersion === MCP_PROTOCOL_LEGACY
        ? MCP_PROTOCOL_LEGACY
        : MCP_PROTOCOL_LATEST;
    let initResp;
    try {
      initResp = await callStreamableHttpRpc(
        conn,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: buildMcpInitializeParams({
            clientName: "ai-kb-workspace",
            clientVersion: "1.0.0",
            preferVersion: requestedVersion,
            includeExtensions: requestedVersion === MCP_PROTOCOL_LATEST,
          }),
        },
        { protocolVersion: requestedVersion, timeoutMs, allowLocalhost, signal, credentialBroker: activeCredentialBroker }
      );
    } catch (err) {
      const canFallback =
        requestedVersion === MCP_PROTOCOL_LATEST &&
        (isProtocolVersionMismatchError(err) || /unsupported/i.test(String(err?.message || "")));
      if (!canFallback) throw err;
      requestedVersion = MCP_PROTOCOL_LEGACY;
      initResp = await callStreamableHttpRpc(
        conn,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: buildMcpInitializeParams({
            clientName: "ai-kb-workspace",
            clientVersion: "1.0.0",
            preferVersion: MCP_PROTOCOL_LEGACY,
            includeExtensions: false,
          }),
        },
        { protocolVersion: MCP_PROTOCOL_LEGACY, timeoutMs, allowLocalhost, signal, credentialBroker: activeCredentialBroker }
      );
    }

    const negotiatedProfile = parseInitializeProtocolProfile(initResp.result || {}, {
      transport: "streamable_http",
      requestedVersion,
      existingOptIn: Boolean(conn.protocolProfile?.extensions?.mcpAppsOptIn),
      attested: Boolean(conn.builtIn || (conn.attestedDigest && !conn.driftDetected)),
      driftDetected: Boolean(conn.driftDetected),
      nowIso: new Date().toISOString(),
    });
    const sessionId = negotiatedProfile.stateless ? "" : (initResp.sessionId || "");
    const activeVersion = negotiatedProfile.protocolVersion;

    if (!negotiatedProfile.stateless) {
      try {
        await callStreamableHttpRpc(
          conn,
          { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
          { sessionId, protocolVersion: activeVersion, timeoutMs, allowLocalhost, signal, credentialBroker: activeCredentialBroker }
        );
      } catch {}
    }

    conn.protocolProfile = negotiatedProfile;
    const saved = saveHttpSession(conn, {
      sessionId,
      protocolVersion: activeVersion,
      stateless: negotiatedProfile.stateless,
      incrementReinit: forceRefresh,
    });
    return { ...saved, initResult: initResp.result || {}, negotiatedProfile, reused: false };
  };

  const resolveDiscoveryTtlMs = (rawResult, defaultMs = 300_000) => {
    const raw = Number(rawResult?.ttlMs ?? rawResult?._meta?.ttlMs);
    if (!Number.isFinite(raw) || raw <= 0) return defaultMs;
    return Math.max(1000, Math.min(24 * 60 * 60 * 1000, Math.round(raw)));
  };

  const applyDiscoveryCacheMetadata = (conn, { toolsTtlMs, resourcesTtlMs, nowMs = Date.now(), forcePin = false }) => {
    const cleanToolsTtl = Math.max(1000, Math.round(Number(toolsTtlMs) || 300_000));
    const cleanResTtl = Math.max(1000, Math.round(Number(resourcesTtlMs) || 300_000));
    const baseCache = {
      ...(conn.discoveryCache && typeof conn.discoveryCache === "object" ? conn.discoveryCache : {}),
      toolsTtlMs: cleanToolsTtl,
      resourcesTtlMs: cleanResTtl,
      cachedAtMs: nowMs,
      toolsExpiresAtMs: nowMs + cleanToolsTtl,
      resourcesExpiresAtMs: nowMs + cleanResTtl,
      cacheHits: 0,
    };
    conn.discoveryCache = pinDiscoveredToolsInCache(baseCache, conn.tools || [], conn, {
      nowMs,
      forcePin,
    });
  };

  const discoverConnector = async (conn, { respectCache = false, nowMs = Date.now() } = {}) => {
    const nowIso = new Date(nowMs).toISOString();
    if (
      respectCache &&
      conn.discoveryCache &&
      Number(conn.discoveryCache.toolsExpiresAtMs) > nowMs &&
      Array.isArray(conn.tools) &&
      conn.tools.length > 0 &&
      !conn.driftDetected
    ) {
      conn.discoveryCache = {
        ...conn.discoveryCache,
        cacheHits: (Number(conn.discoveryCache.cacheHits) || 0) + 1,
        lastCacheHitAtMs: nowMs,
      };
      conn.status = "connected";
      return conn;
    }

    if (conn.transport === "webmcp_bridge") {
      conn.protocolProfile = normalizeMcpProtocolProfile(conn.protocolProfile, {
        transport: "webmcp_bridge",
        attested: true,
        nowIso,
      });
      applyDiscoveryCacheMetadata(conn, { toolsTtlMs: 300_000, resourcesTtlMs: 300_000, nowMs });
      conn.driftDetected = false;
      conn.status = "connected";
      conn.lastError = "";
      conn.lastSyncedAt = nowIso;
      return conn;
    }

    if (conn.activeBackend === "openapi_rest") {
      conn.protocolProfile = normalizeMcpProtocolProfile(conn.protocolProfile, {
        transport: "streamable_http",
        attested: true,
        nowIso,
      });
      conn.prompts = deriveDefaultMcpPrompts({
        serverId: conn.id,
        serverName: conn.name,
        tools: conn.tools || [],
        resources: conn.resources || [],
        customPrompts: conn.prompts || [],
        source: "automcp_openapi",
      });
      applyDiscoveryCacheMetadata(conn, { toolsTtlMs: 300_000, resourcesTtlMs: 300_000, nowMs });
      conn.driftDetected = false;
      conn.status = "connected";
      conn.lastError = "";
      conn.lastSyncedAt = nowIso;
      return conn;
    }

    if (conn.transport === "builtin") {
      if (conn.id === BUILTIN_WEB_SEARCH_CONNECTOR_ID) {
        conn.tools = REALTIME_WEB_SEARCH_TOOLS;
        conn.resources = REALTIME_WEB_SEARCH_RESOURCES;
        conn.prompts = deriveDefaultMcpPrompts({
          serverId: conn.id,
          serverName: conn.name || BUILTIN_WEB_SEARCH_CONNECTOR_NAME,
          tools: REALTIME_WEB_SEARCH_TOOLS,
          resources: REALTIME_WEB_SEARCH_RESOURCES,
          source: "automcp_builtin",
        });
        conn.untrustedExternalReads = true;
        conn.protocolProfile = normalizeMcpProtocolProfile({}, { transport: "builtin", attested: true, nowIso });
        conn.attestedDigest = computeMcpManifestDigest(REALTIME_WEB_SEARCH_TOOLS, REALTIME_WEB_SEARCH_RESOURCES);
        applyDiscoveryCacheMetadata(conn, {
          toolsTtlMs: WEB_SEARCH_TOOLS_LIST_TTL_MS,
          resourcesTtlMs: WEB_SEARCH_RESOURCES_LIST_TTL_MS,
          nowMs,
        });
      } else {
        conn.tools = BUILTIN_TOOLS;
        conn.resources = BUILTIN_RESOURCES;
        conn.prompts = deriveDefaultMcpPrompts({
          serverId: conn.id,
          serverName: conn.name || "Study Actions MCP",
          tools: BUILTIN_TOOLS,
          resources: BUILTIN_RESOURCES,
          source: "automcp_builtin",
        });
        conn.protocolProfile = normalizeMcpProtocolProfile({}, { transport: "builtin", attested: true, nowIso });
        conn.attestedDigest = computeMcpManifestDigest(BUILTIN_TOOLS, BUILTIN_RESOURCES);
        applyDiscoveryCacheMetadata(conn, {
          toolsTtlMs: 600_000,
          resourcesTtlMs: 300_000,
          nowMs,
        });
      }
      conn.driftDetected = false;
      conn.status = "connected";
      conn.lastError = "";
      conn.lastSyncedAt = nowIso;
      return conn;
    }

    if (conn.transport === "curated_hybrid") {
      const spec = getCuratedDirectorySpec(conn.providerId || conn.id);
      if (!spec) throw new Error(`Unknown curated connector "${conn.providerId || conn.id}".`);
      const mode = normalizeCuratedExecutionMode(conn.executionMode, spec.providerId);
      const remoteUrl = String(conn.endpoint || spec.remoteMcpUrl || "").trim();

      if ((mode === "hybrid" || mode === "remote_mcp") && remoteUrl) {
        try {
          const remoteConn = { ...conn, endpoint: remoteUrl, transport: "streamable_http" };
          const sess = await ensureHttpSession(remoteConn, { forceRefresh: true, timeoutMs: 7000 });
          const toolsResp = await callStreamableHttpRpc(
            remoteConn,
            { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
            { sessionId: sess.sessionId, protocolVersion: sess.protocolVersion, timeoutMs: 7000, allowLocalhost, credentialBroker: activeCredentialBroker }
          );
          const remoteTools = Array.isArray(toolsResp.result?.tools) ? toolsResp.result.tools : [];
          if (remoteTools.length > 0) {
            let remoteResources = [];
            let resourcesTtlMs = 300_000;
            try {
              const resResp = await callStreamableHttpRpc(
                remoteConn,
                { jsonrpc: "2.0", id: 3, method: "resources/list", params: {} },
                { sessionId: sess.sessionId, protocolVersion: sess.protocolVersion, timeoutMs: 5000, allowLocalhost, credentialBroker: activeCredentialBroker }
              );
              if (Array.isArray(resResp.result?.resources)) remoteResources = resResp.result.resources;
              resourcesTtlMs = resolveDiscoveryTtlMs(resResp.result, 300_000);
            } catch {}
            conn.activeBackend = "remote_mcp";
            conn.tools = remoteTools;
            conn.resources = remoteResources.length ? remoteResources : spec.resources;
            conn.protocolProfile = sess.negotiatedProfile;
            applyDiscoveryCacheMetadata(conn, {
              toolsTtlMs: resolveDiscoveryTtlMs(toolsResp.result, 300_000),
              resourcesTtlMs,
              nowMs,
            });
            conn.status = "connected";
            conn.lastError = "";
            conn.lastSyncedAt = nowIso;
            return conn;
          }
        } catch (remoteErr) {
          if (mode === "remote_mcp") {
            throw remoteErr;
          }
        }
      }

      conn.activeBackend = "builtin_api";
      conn.tools = spec.tools;
      conn.resources = spec.resources;
      conn.protocolProfile = normalizeMcpProtocolProfile({}, { transport: "curated_hybrid", attested: true, nowIso });
      applyDiscoveryCacheMetadata(conn, { toolsTtlMs: 600_000, resourcesTtlMs: 300_000, nowMs });
      conn.status = "connected";
      conn.lastError = "";
      conn.lastSyncedAt = nowIso;
      return conn;
    }

    if (conn.transport === "stdio") {
      const entry = await getOrCreateStdioEntry(conn, { timeoutMs: 12_000 });
      const toolsResult = await callPooledStdioRpc(conn, "tools/list", {}, { timeoutMs: 12_000 });
      let resources = [];
      let resourcesTtlMs = 300_000;
      try {
        const resResult = await callPooledStdioRpc(conn, "resources/list", {}, { timeoutMs: 8_000 });
        if (Array.isArray(resResult?.resources)) resources = resResult.resources;
        resourcesTtlMs = resolveDiscoveryTtlMs(resResult, 300_000);
      } catch {}
      conn.tools = Array.isArray(toolsResult?.tools) ? toolsResult.tools : [];
      conn.resources = resources;
      let stdioPrompts = [];
      try {
        const promptsResult = await callPooledStdioRpc(conn, "prompts/list", {}, { timeoutMs: 6_000 });
        if (Array.isArray(promptsResult?.prompts)) stdioPrompts = promptsResult.prompts;
      } catch {}
      conn.prompts = deriveDefaultMcpPrompts({
        serverId: conn.id,
        serverName: conn.name,
        tools: conn.tools,
        resources: conn.resources,
        customPrompts: stdioPrompts,
        source: "automcp_openapi",
      });
      applyDiscoveryCacheMetadata(conn, {
        toolsTtlMs: resolveDiscoveryTtlMs(toolsResult, 300_000),
        resourcesTtlMs,
        nowMs,
      });
      conn.protocolProfile = parseInitializeProtocolProfile(entry.initResult || {}, {
        transport: "stdio",
        requestedVersion: entry.requestedVersion || MCP_PROTOCOL_LATEST,
        existingOptIn: Boolean(conn.protocolProfile?.extensions?.mcpAppsOptIn),
        attested: Boolean(conn.attestedDigest && !conn.driftDetected),
        driftDetected: Boolean(conn.driftDetected),
        nowIso,
      });
      conn.status = "connected";
      conn.lastError = "";
      conn.lastSyncedAt = nowIso;
      return conn;
    }

    // Streamable HTTP: negotiate & cache session
    const sess = await ensureHttpSession(conn, { forceRefresh: true, timeoutMs: 12_000 });
    const toolsResp = await callStreamableHttpRpc(
      conn,
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      { sessionId: sess.sessionId, protocolVersion: sess.protocolVersion, allowLocalhost, credentialBroker: activeCredentialBroker }
    );
    let resources = [];
    let resourcesTtlMs = 300_000;
    try {
      const resResp = await callStreamableHttpRpc(
        conn,
        { jsonrpc: "2.0", id: 3, method: "resources/list", params: {} },
        { sessionId: sess.sessionId, protocolVersion: sess.protocolVersion, allowLocalhost, credentialBroker: activeCredentialBroker }
      );
      if (Array.isArray(resResp.result?.resources)) resources = resResp.result.resources;
      resourcesTtlMs = resolveDiscoveryTtlMs(resResp.result, 300_000);
    } catch {}
    let remotePrompts = [];
    try {
      const promptsResp = await callStreamableHttpRpc(
        conn,
        { jsonrpc: "2.0", id: 4, method: "prompts/list", params: {} },
        { sessionId: sess.sessionId, protocolVersion: sess.protocolVersion, allowLocalhost, credentialBroker: activeCredentialBroker }
      );
      if (Array.isArray(promptsResp.result?.prompts)) remotePrompts = promptsResp.result.prompts;
    } catch {}

    conn.tools = Array.isArray(toolsResp.result?.tools) ? toolsResp.result.tools : [];
    conn.resources = resources;
    conn.prompts = deriveDefaultMcpPrompts({
      serverId: conn.id,
      serverName: conn.name,
      tools: conn.tools,
      resources: conn.resources,
      customPrompts: remotePrompts,
      source: "automcp_openapi",
    });
    applyDiscoveryCacheMetadata(conn, {
      toolsTtlMs: resolveDiscoveryTtlMs(toolsResp.result, 300_000),
      resourcesTtlMs,
      nowMs,
    });
    conn.protocolProfile = sess.negotiatedProfile;
    conn.status = "connected";
    conn.lastError = "";
    conn.lastSyncedAt = nowIso;
    return conn;
  };

  const attachTelemetry = (conn, all) => {
    const pub = normalizeMcpConnectorPublic(conn, all);
    if (!pub) return null;
    pub.telemetry = getTelemetry(pub.id);
    pub.designAudit = analyzeMcpInterfaceDesign(conn, all);
    pub.scaleMcpAutoSynced = Boolean(conn.scaleMcpAutoSynced ?? conn.builtIn ?? conn.lastSyncedAt);
    pub.verifiedOrigin = resolveVerifiedConnectorOrigin(conn);
    pub.mstiReport = conn.mstiReport || null;
    return pub;
  };

  const listPublic = () => {
    const all = Array.from(connectors.values());
    return all.map(c => attachTelemetry(c, all)).filter(Boolean);
  };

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
    if (id === BUILTIN_WEB_SEARCH_CONNECTOR_ID) {
      throw new Error(`ID "${BUILTIN_WEB_SEARCH_CONNECTOR_ID}" is reserved for ${BUILTIN_WEB_SEARCH_CONNECTOR_NAME}.`);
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
    const existingSecrets = extractConnectorSecrets(existing);
    const rawOauthMeta = raw.oauthMeta && typeof raw.oauthMeta === "object" ? raw.oauthMeta : (existing?.oauthMeta || null);
    const conn = {
      id,
      name,
      transport,
      endpoint,
      command,
      args,
      envVars: raw.envVars && typeof raw.envVars === "object" ? raw.envVars : existingSecrets.envVars,
      authMethod: String(raw.authMethod || existing?.authMethod || (raw.authToken ? "token" : "")).slice(0, 32),
      authToken: String(raw.authToken || existingSecrets.authToken || "").trim().slice(0, 4096),
      refreshToken: String(raw.refreshToken || existingSecrets.refreshToken || "").trim().slice(0, 4096),
      oauthClientSecret: String(raw.oauthClientSecret || existingSecrets.oauthClientSecret || "").trim().slice(0, 2048),
      expiresAtMs: Number(raw.expiresAtMs ?? existing?.expiresAtMs ?? 0) || 0,
      oauthMeta: rawOauthMeta
        ? {
            tokenUrl: String(rawOauthMeta.tokenUrl || "").slice(0, 512),
            clientId: String(rawOauthMeta.clientId || "").slice(0, 256),
            tokenAuthMethod: String(rawOauthMeta.tokenAuthMethod || "none").slice(0, 32),
            oauthResource: String(rawOauthMeta.oauthResource || endpoint || "").slice(0, 512),
            registrationMode: String(rawOauthMeta.registrationMode || "rfc7591_dcr").slice(0, 48),
          }
        : null,
      authHeaderName: String(raw.authHeaderName || existing?.authHeaderName || (raw.authToken ? "Authorization" : "")).slice(0, 48),
      headers: raw.headers && typeof raw.headers === "object" ? raw.headers : existingSecrets.headers,
      enabled: raw.enabled !== false,
      builtIn: false,
      enabledRoles: Array.isArray(raw.enabledRoles)
        ? raw.enabledRoles.filter(r => r === "coordinator" || r === "worker")
        : ["coordinator", "worker"],
      writePolicy: raw.writePolicy === "deny" ? "deny" : "ask",
      proxyExecutionTier: normalizeProxyExecutionTier(raw.proxyExecutionTier, existing),
      status: "connecting",
      lastError: "",
      lastSyncedAt: "",
      attestedDigest: String(existing?.attestedDigest || ""),
      driftDetected: Boolean(existing?.driftDetected),
      discoveryCache: existing?.discoveryCache && typeof existing.discoveryCache === "object" ? { ...existing.discoveryCache } : null,
      trustedTools: Array.isArray(raw.trustedTools)
        ? raw.trustedTools.map(String).slice(0, 48)
        : (Array.isArray(existing?.trustedTools) ? existing.trustedTools : []),
      gatewayAuthPolicy: normalizeGatewayAuthPolicy(
        raw.gatewayAuthPolicy || existing?.gatewayAuthPolicy,
        {
          id,
          name,
          transport,
          endpoint,
          authMethod: String(raw.authMethod || existing?.authMethod || (raw.authToken ? "token" : "")),
          hasAuth: Boolean(raw.authToken || existingSecrets.authToken || (raw.headers && Object.keys(raw.headers).length) || (existingSecrets.headers && Object.keys(existingSecrets.headers).length)),
          oauthMeta: rawOauthMeta,
          writePolicy: raw.writePolicy === "deny" ? "deny" : "ask",
        }
      ),
      tools: Array.isArray(existing?.tools) ? existing.tools : [],
      resources: Array.isArray(existing?.resources) ? existing.resources : [],
    };
    const secretVals = collectSecretStrings(conn);
    await syncConnectorToBroker(conn);

    try {
      await discoverConnector(conn);
    } catch (err) {
      conn.status = "error";
      conn.lastError = scrubSecretsFromText(String(err?.message || "MCP handshake failed"), secretVals).slice(0, 240);
      connectors.set(id, conn);
      await persistStateAsync();
      const all = Array.from(connectors.values());
      return { connector: normalizeMcpConnectorPublic(conn, all), discoveryError: conn.lastError };
    }

    const allWithConn = [...Array.from(connectors.values()).filter(c => c.id !== id), conn];
    const audit = auditMcpConnectorSecurity(conn, allWithConn);
    if (!conn.attestedDigest && !audit.quarantinedTools.length) {
      conn.attestedDigest = audit.manifestDigest;
      conn.driftDetected = false;
      conn.attestedToolsSnapshot = Array.isArray(conn.tools) ? conn.tools.map(t => ({ ...t })) : [];
      conn.mstiReport = null;
      conn.discoveryCache = pinDiscoveredToolsInCache(conn.discoveryCache, conn.tools || [], conn, {
        forcePin: true,
      });
    } else if (
      (conn.attestedDigest && conn.attestedDigest !== audit.manifestDigest) ||
      audit.driftDetected ||
      (audit.etdi?.oauthMismatchTools || []).length > 0
    ) {
      conn.driftDetected = true;
      conn.mstiReport = detectMidSessionToolInjection({
        connector: conn,
        baselineTools: conn.attestedToolsSnapshot || existing?.tools || [],
        proposedTools: conn.tools || [],
        sourceOrigin: resolveVerifiedConnectorOrigin(conn),
      });
      conn.protocolProfile = enforceAttestedExtensionPolicy(conn.protocolProfile, {
        attested: false,
        driftDetected: true,
      });
      conn.lastError = "AttestMCP / ETDI: manifest or OAuth binding changed since prior attestation. Review and Trust Manifest before executing tools.";
    }

    connectors.set(id, conn);
    await persistStateAsync();
    if (routingConfig.autoSyncOnConnect !== false) {
      await autoSyncRoutingIndex(conn.id);
    }
    const all = Array.from(connectors.values());
    return { connector: attachTelemetry(conn, all), discoveryError: "" };
  };

  const upsertOpenApiConnector = async ({
    id = "",
    name = "",
    openApiSpec = null,
    endpoint = "",
    authToken = "",
    authHeaderName = "",
    headers = null,
    writePolicy = "ask",
    proxyExecutionTier = "direct",
  } = {}) => {
    const derived = deriveMcpToolsFromOpenApiSpec(openApiSpec);
    if (!derived.ok || derived.tools.length === 0) {
      throw new Error(derived.error || "OpenAPI spec produced zero MCP tools.");
    }
    const finalName = String(name || derived.title || "OpenAPI REST Server").trim().slice(0, 80);
    const finalId = sanitizeMcpServerId(id, finalName);
    if (finalId === BUILTIN_STUDY_CONNECTOR_ID || finalId === BUILTIN_WEB_SEARCH_CONNECTOR_ID) {
      throw new Error(`ID "${finalId}" is reserved.`);
    }
    const rawEndpoint = String(endpoint || derived.baseUrl || "http://localhost:3000").trim();
    const urlCheck = validateMcpEndpointUrl(rawEndpoint, { allowLocalhost });
    if (!urlCheck.ok) throw new Error(urlCheck.error);

    const existing = connectors.get(finalId);
    const existingSecrets = extractConnectorSecrets(existing);
    const nowIso = new Date().toISOString();
    const cleanTools = derived.tools;
    const cleanResources = [
      {
        uri: `automcp://${finalId}/openapi.json`,
        name: `${finalName} OpenAPI Spec`,
        description: `Derived ${derived.stats.toolCount} MCP tool(s) (${derived.stats.prunedFieldCount} internal param(s) pruned, ${derived.stats.repairedSchemaCount} schema(s) repaired).`,
        mimeType: "application/json",
      },
    ];
    const conn = {
      id: finalId,
      name: finalName,
      transport: "streamable_http",
      activeBackend: "openapi_rest",
      endpoint: urlCheck.url,
      command: "",
      args: [],
      envVars: existingSecrets.envVars || {},
      authMethod: authToken ? "token" : (existing?.authMethod || ""),
      authToken: String(authToken || existingSecrets.authToken || "").trim().slice(0, 4096),
      authHeaderName: String(authHeaderName || existing?.authHeaderName || (authToken ? "Authorization" : "")).slice(0, 48),
      headers: headers && typeof headers === "object" ? headers : existingSecrets.headers || {},
      enabled: true,
      builtIn: false,
      enabledRoles: ["coordinator", "worker"],
      writePolicy: writePolicy === "deny" ? "deny" : "ask",
      proxyExecutionTier: normalizeProxyExecutionTier(proxyExecutionTier, existing),
      status: "connected",
      lastError: "",
      lastSyncedAt: nowIso,
      trustedTools: Array.isArray(existing?.trustedTools) ? existing.trustedTools : [],
      gatewayAuthPolicy: normalizeGatewayAuthPolicy(existing?.gatewayAuthPolicy, {
        id: finalId,
        name: finalName,
        transport: "streamable_http",
        endpoint: urlCheck.url,
        hasAuth: Boolean(authToken || existingSecrets.authToken),
        writePolicy: writePolicy === "deny" ? "deny" : "ask",
      }),
      protocolProfile: normalizeMcpProtocolProfile({}, { transport: "streamable_http", attested: true, nowIso }),
      tools: cleanTools,
      resources: cleanResources,
      prompts: derived.prompts,
      autoMcpMeta: {
        source: "openapi",
        title: derived.title,
        version: derived.version,
        stats: derived.stats,
      },
    };
    const allWithConn = [...Array.from(connectors.values()).filter(c => c.id !== finalId), conn];
    const audit = auditMcpConnectorSecurity(conn, allWithConn);
    conn.attestedDigest = audit.manifestDigest;
    conn.driftDetected = false;
    conn.attestedToolsSnapshot = cleanTools.map(t => ({ ...t }));
    conn.mstiReport = null;
    applyDiscoveryCacheMetadata(conn, { toolsTtlMs: 300_000, resourcesTtlMs: 300_000, forcePin: true });

    await syncConnectorToBroker(conn);
    connectors.set(finalId, conn);
    await persistStateAsync();
    if (routingConfig.autoSyncOnConnect !== false) {
      await autoSyncRoutingIndex(conn.id);
    }
    const all = Array.from(connectors.values());
    return {
      connector: attachTelemetry(conn, all),
      derived: {
        title: derived.title,
        version: derived.version,
        baseUrl: urlCheck.url,
        stats: derived.stats,
        prompts: derived.prompts,
        routeBindings: derived.routeBindings,
      },
    };
  };

  const upsertCuratedConnector = async ({
    providerId = "",
    authToken = "",
    refreshToken = "",
    tokenType = "Bearer",
    expiresAtMs = 0,
    authMethod = "oauth",
    executionMode = "",
    customEndpoint = "",
    accountMeta = null,
    writePolicy = "ask",
    enabledRoles = ["coordinator", "worker"],
  } = {}) => {
    const spec = getCuratedDirectorySpec(providerId);
    if (!spec) throw new Error(`Unknown curated provider "${providerId}".`);
    const cleanToken = String(authToken || "").trim().slice(0, 2048);
    if (!cleanToken) throw new Error(`Missing access token for ${spec.name}.`);

    const resolvedMode = normalizeCuratedExecutionMode(executionMode, spec.providerId);
    const endpoint = String(customEndpoint || spec.remoteMcpUrl || "").trim();
    if (endpoint) {
      const urlCheck = validateMcpEndpointUrl(endpoint, { allowLocalhost });
      if (!urlCheck.ok) throw new Error(urlCheck.error);
    }

    const existing = connectors.get(spec.connectorId);
    const existingSecrets = extractConnectorSecrets(existing);
    const cleanRoles = Array.isArray(enabledRoles)
      ? enabledRoles.filter(r => r === "coordinator" || r === "worker")
      : ["coordinator", "worker"];

    const conn = {
      id: spec.connectorId,
      providerId: spec.providerId,
      name: spec.name,
      transport: "curated_hybrid",
      endpoint,
      executionMode: resolvedMode,
      activeBackend: resolvedMode === "builtin_api" ? "builtin_api" : "",
      authMethod: authMethod === "token" ? "token" : "oauth",
      authToken: cleanToken,
      refreshToken: String(refreshToken || existingSecrets.refreshToken || "").trim().slice(0, 2048),
      tokenType: String(tokenType || "Bearer").slice(0, 32),
      expiresAtMs: Number(expiresAtMs) > 0 ? Math.trunc(Number(expiresAtMs)) : 0,
      authHeaderName: "Authorization",
      headers: {},
      envVars: {},
      accountMeta: accountMeta && typeof accountMeta === "object" ? accountMeta : (existing?.accountMeta || null),
      enabled: true,
      builtIn: false,
      enabledRoles: cleanRoles.length ? cleanRoles : ["coordinator", "worker"],
      writePolicy: writePolicy === "deny" ? "deny" : "ask",
      status: "connecting",
      lastError: "",
      lastSyncedAt: "",
      attestedDigest: "",
      driftDetected: false,
      trustedTools: Array.isArray(existing?.trustedTools) ? existing.trustedTools : [],
      faultInjection: existing?.faultInjection || normalizeFaultInjectionConfig({ mode: "none" }),
      interfaceDesign: existing?.interfaceDesign || normalizeInterfaceDesignConfig({ interfaceProfile: "full", augmentDescriptions: false }),
      tools: [],
      resources: [],
    };
    const secretVals = collectSecretStrings(conn);
    await syncConnectorToBroker(conn);

    try {
      await discoverConnector(conn);
    } catch (err) {
      conn.status = "error";
      conn.lastError = scrubSecretsFromText(String(err?.message || `${spec.name} discovery failed`), secretVals).slice(0, 240);
      connectors.set(spec.connectorId, conn);
      await persistStateAsync();
      const all = Array.from(connectors.values());
      return { connector: attachTelemetry(conn, all), discoveryError: conn.lastError };
    }

    conn.attestedDigest = computeMcpManifestDigest(conn.tools || [], conn.resources || [], {
      extensions: conn.protocolProfile?.extensions || {},
    });
    conn.driftDetected = false;
    connectors.set(spec.connectorId, conn);
    await persistStateAsync();
    const all = Array.from(connectors.values());
    return { connector: attachTelemetry(conn, all), discoveryError: "" };
  };

  const refreshConnector = async (id, opts = {}) => {
    const conn = connectors.get(sanitizeMcpServerId(id));
    if (!conn) throw new Error("Connector not found.");
    const secretVals = collectSecretStrings(conn);
    await syncConnectorToBroker(conn);
    try {
      await discoverConnector(conn, {
        respectCache: Boolean(opts?.respectCache),
        nowMs: Number.isFinite(Number(opts?.nowMs)) ? Number(opts.nowMs) : Date.now(),
      });
      const all = Array.from(connectors.values());
      const audit = auditMcpConnectorSecurity(conn, all);
      if (
        !conn.builtIn &&
        ((conn.attestedDigest && conn.attestedDigest !== audit.manifestDigest) ||
          audit.driftDetected ||
          (audit.etdi?.oauthMismatchTools || []).length > 0)
      ) {
        conn.driftDetected = true;
        conn.protocolProfile = enforceAttestedExtensionPolicy(conn.protocolProfile, {
          attested: false,
          driftDetected: true,
        });
        conn.lastError =
          (audit.etdi?.oauthMismatchTools || []).length > 0
            ? "ETDI OAuth identity binding mismatch detected on refresh. Review and Trust Manifest before running tools."
            : "AttestMCP / ETDI: tool or resource manifest changed since last attestation. Review and Trust Manifest before running tools.";
      } else if (!conn.attestedDigest && !audit.quarantinedTools.length) {
        conn.attestedDigest = audit.manifestDigest;
        conn.driftDetected = false;
        conn.discoveryCache = pinDiscoveredToolsInCache(conn.discoveryCache, conn.tools || [], conn, {
          forcePin: true,
        });
      }
      await persistStateAsync();
      if (routingConfig.autoSyncOnConnect !== false) {
        await autoSyncRoutingIndex(conn.id);
      }
      return attachTelemetry(conn, Array.from(connectors.values()));
    } catch (err) {
      conn.status = "error";
      conn.lastError = scrubSecretsFromText(String(err?.message || "Refresh failed"), secretVals).slice(0, 240);
      await persistStateAsync();
      throw err;
    }
  };

  const attestConnector = (id, { trustFlaggedTools = false } = {}) => {
    const conn = connectors.get(sanitizeMcpServerId(id));
    if (!conn) throw new Error("Connector not found.");
    const all = Array.from(connectors.values());
    if (trustFlaggedTools) {
      const preAudit = auditMcpConnectorSecurity(conn, all);
      conn.trustedTools = Array.from(new Set([...(conn.trustedTools || []), ...(preAudit.quarantinedTools || [])])).slice(0, 48);
    }
    conn.attestedDigest = computeMcpManifestDigest(conn.tools || [], conn.resources || [], {
      extensions: conn.protocolProfile?.extensions || {},
    });
    conn.attestedToolsSnapshot = Array.isArray(conn.tools) ? conn.tools.map(t => ({ ...t })) : [];
    conn.mstiReport = null;
    conn.driftDetected = false;
    conn.discoveryCache = pinDiscoveredToolsInCache(conn.discoveryCache, conn.tools || [], conn, {
      forcePin: true,
    });
    conn.protocolProfile = enforceAttestedExtensionPolicy(conn.protocolProfile, {
      attested: true,
      driftDetected: false,
    });
    if (conn.lastError && /AttestMCP|ETDI|manifest|MSTI/i.test(conn.lastError)) {
      conn.lastError = "";
    }
    persistToDisk();
    return attachTelemetry(conn, all);
  };

  const setExtensionPolicy = (id, { mcpAppsOptIn } = {}) => {
    const conn = connectors.get(sanitizeMcpServerId(id));
    if (!conn) throw new Error("Connector not found.");
    const prof = normalizeMcpProtocolProfile(conn.protocolProfile, {
      transport: conn.transport,
      attested: Boolean(conn.builtIn || conn.attestedDigest),
      driftDetected: Boolean(conn.driftDetected),
    });
    if (typeof mcpAppsOptIn === "boolean") {
      if (mcpAppsOptIn) {
        if (conn.builtIn) {
          throw new Error("Built-in local connectors do not advertise external MCP Apps UIs.");
        }
        if (!conn.attestedDigest || conn.driftDetected) {
          throw new Error("AttestMCP policy: trust the connector manifest without drift before opting into MCP Apps.");
        }
        if (!prof.extensions.mcpAppsAdvertised) {
          throw new Error("Connector did not advertise MCP Apps UI capability during discovery.");
        }
        prof.extensions.mcpAppsOptIn = true;
      } else {
        prof.extensions.mcpAppsOptIn = false;
      }
    }
    conn.protocolProfile = prof;
    persistToDisk();
    return attachTelemetry(conn, Array.from(connectors.values()));
  };

  const setConnectorExecutionTier = async (id, tier) => {
    const conn = connectors.get(sanitizeMcpServerId(id));
    if (!conn) throw new Error(`MCP connector "${id}" not found.`);
    const cleanTier = normalizeProxyExecutionTier(tier, conn);
    conn.proxyExecutionTier = cleanTier;
    await persistStateAsync();
    return attachTelemetry(conn, Array.from(connectors.values()));
  };

  const setFaultInjection = (id, config = {}) => {
    const conn = connectors.get(sanitizeMcpServerId(id));
    if (!conn) throw new Error("Connector not found.");
    conn.faultInjection = normalizeFaultInjectionConfig(config);
    persistToDisk();
    return attachTelemetry(conn, Array.from(connectors.values()));
  };

  const setInterfaceDesign = (id, config = {}) => {
    const conn = connectors.get(sanitizeMcpServerId(id));
    if (!conn) throw new Error("Connector not found.");
    conn.interfaceDesign = normalizeInterfaceDesignConfig(config);
    persistToDisk();
    return attachTelemetry(conn, Array.from(connectors.values()));
  };

  const setGatewayAuthPolicy = (id, config = {}) => {
    const conn = connectors.get(sanitizeMcpServerId(id));
    if (!conn) throw new Error("Connector not found.");
    const nextPolicy = normalizeGatewayAuthPolicy(config, conn);
    conn.gatewayAuthPolicy = nextPolicy;
    if (nextPolicy.credentialMode === "google_sso_rfc8693" && !conn.builtIn) {
      conn.authMethod = "google_sso_rfc8693";
    } else if (conn.authMethod === "google_sso_rfc8693" && nextPolicy.credentialMode !== "google_sso_rfc8693") {
      conn.authMethod = nextPolicy.credentialMode === "byot" ? "token" : nextPolicy.credentialMode === "oauth21_pkce" ? "oauth" : "";
    }
    persistToDisk();
    return attachTelemetry(conn, Array.from(connectors.values()));
  };

  const getIdentityGatewaySummary = (googleIdentity = null) => {
    return summarizeGatewayAuthPosture(Array.from(connectors.values()), googleIdentity);
  };

  const delegateGatewayToken = async (
    id,
    {
      googleIdentity = { authenticated: false },
      persona = "interactive_user",
      requestedScopes = [],
      targetAudience = "",
      toolAccessLevel = "read",
      dryRun = true,
      subjectToken = "",
    } = {}
  ) => {
    const conn = connectors.get(sanitizeMcpServerId(id));
    if (!conn) throw new Error(`MCP connector "${id}" not found.`);
    const cleanPersona = normalizeGatewayPersona(persona);
    const verdict = evaluateGatewayDelegationPolicy({
      connector: conn,
      googleIdentity,
      persona: cleanPersona,
      requestedScopes,
      targetAudienceOverride: targetAudience,
      toolAccessLevel,
      strictRequireAuth: false,
    });
    const rfcParams = buildRfc8693TokenExchangeParams({
      subjectToken: subjectToken ? "[REDACTED_GOOGLE_SUBJECT_TOKEN]" : "[GATEWAY_GOOGLE_IDENTITY_ASSERTION]",
      audience: verdict.targetAudience,
      resource: conn.endpoint || verdict.targetAudience,
      scope: verdict.grantedScopes,
      actorToken: `[${cleanPersona.toUpperCase()}_ACTOR]`,
    });

    if (verdict.decision === "block") {
      return {
        ok: false,
        simulated: Boolean(dryRun),
        verdict,
        exchangeMethod: "blocked",
        tokenPreview: "",
        claims: null,
        rfc8693RequestPreview: rfcParams,
      };
    }

    const claims = buildGatewayAssertionClaims({
      subject: googleIdentity?.subject || googleIdentity?.email || `workspace:${cleanWs}`,
      email: googleIdentity?.email || "",
      audience: verdict.targetAudience,
      persona: cleanPersona,
      scopes: verdict.grantedScopes,
      connectorId: conn.id,
      ttlSec: verdict.policy.maxTokenTtlSec,
    });

    let exchangeMethod = verdict.policy.credentialMode === "google_sso_rfc8693"
      ? "gateway_signed_assertion_rfc8693"
      : "gateway_signed_assertion";
    let issuedToken = "";
    let issuedTokenType = "urn:ietf:params:oauth:token-type:jwt";
    let expiresAtMs = claims.exp * 1000;

    if (
      !dryRun &&
      verdict.policy.credentialMode === "google_sso_rfc8693" &&
      verdict.policy.rfc8693TokenEndpoint &&
      subjectToken &&
      verdict.decision === "allow"
    ) {
      const actorToken = mintSignedGatewayAssertionToken({ claims });
      const liveEx = await exchangeRfc8693DelegatedToken({
        tokenEndpoint: verdict.policy.rfc8693TokenEndpoint,
        subjectToken,
        audience: verdict.targetAudience,
        resource: conn.endpoint || verdict.targetAudience,
        scope: verdict.grantedScopes,
        actorToken,
        allowLocalhost,
      });
      issuedToken = liveEx.accessToken;
      issuedTokenType = liveEx.issuedTokenType;
      expiresAtMs = liveEx.expiresAtMs;
      exchangeMethod = "live_rfc8693_sts";
    } else {
      issuedToken = mintSignedGatewayAssertionToken({ claims });
    }

    const tokenPreview =
      issuedToken.length > 24
        ? `${issuedToken.slice(0, 14)}...${issuedToken.slice(-8)}`
        : issuedToken
          ? "[REDACTED]"
          : "";

    return {
      ok: verdict.decision === "allow",
      requiresHitl: verdict.decision === "require_hitl",
      simulated: Boolean(dryRun),
      verdict,
      exchangeMethod,
      issuedTokenType,
      expiresAtMs,
      tokenPreview,
      claims,
      rfc8693RequestPreview: rfcParams,
    };
  };

  const getTwoWayBridgeSummary = ({ baseOrigin = "", connectorId = "" } = {}) => {
    const cleanFilter = connectorId ? sanitizeMcpServerId(connectorId) : "";
    const all = Array.from(connectors.values()).filter(c => !cleanFilter || c.id === cleanFilter);
    return summarizeTwoWayBridgeOverview(all, baseOrigin);
  };

  const connectTwoWaySite = async ({
    id = "",
    name = "",
    originUrl = "",
    readPath = "/api/me",
    writePath = "/api/reply",
    callbackUrl = "",
    allowAutonomousAgent = false,
    manifest = null,
    probeManifest = false,
    rotateSecret = false,
  } = {}) => {
    let resolvedManifest = manifest;
    let manifestSource = resolvedManifest ? "declarative" : "zero_config";
    const initialSpec = synthesizeWebSiteConnectorSpec({
      id,
      name,
      originUrl,
      readPath,
      writePath,
      callbackUrl,
      allowAutonomousAgent,
      manifest: resolvedManifest,
      manifestSource,
      allowLocalhost,
    });

    if (probeManifest && !resolvedManifest) {
      try {
        const probeResp = await fetch(`${initialSpec.endpoint}/.well-known/webmcp.json`, {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(2500),
        });
        if (probeResp.ok) {
          const ct = String(probeResp.headers.get("content-type") || "");
          if (/json/i.test(ct) || true) {
            const probed = await probeResp.json().catch(() => null);
            if (probed && typeof probed === "object") {
              resolvedManifest = probed;
              manifestSource = "webmcp_well_known";
            }
          }
        }
      } catch {}
    }

    const spec =
      resolvedManifest && manifestSource === "webmcp_well_known"
        ? synthesizeWebSiteConnectorSpec({
            id: id || "",
            name: name || "",
            originUrl: initialSpec.endpoint,
            readPath,
            writePath,
            callbackUrl,
            allowAutonomousAgent,
            manifest: resolvedManifest,
            manifestSource: "webmcp_well_known",
            allowLocalhost,
          })
        : initialSpec;

    const existing = connectors.get(spec.id);
    const existingSecrets = extractConnectorSecrets(existing);
    const webhookSecret =
      !rotateSecret && existingSecrets.webhookSecret ? existingSecrets.webhookSecret : generateWebhookSecret();
    const webhookSecretPreview = maskWebhookSecret(webhookSecret);
    const nowIso = new Date().toISOString();

    const conn = {
      id: spec.id,
      name: spec.name,
      transport: "webmcp_bridge",
      endpoint: spec.endpoint,
      command: "",
      args: [],
      authMethod: "google_sso_rfc8693",
      authToken: existingSecrets.authToken || "",
      refreshToken: existingSecrets.refreshToken || "",
      oauthClientSecret: existingSecrets.oauthClientSecret || "",
      webhookSecret,
      hasWebhookSecret: true,
      webhookSecretPreview,
      hasAuth: true,
      headers: existingSecrets.headers || {},
      envVars: existingSecrets.envVars || {},
      enabled: true,
      builtIn: false,
      enabledRoles: spec.enabledRoles,
      writePolicy: "ask",
      proxyExecutionTier: normalizeProxyExecutionTier(existing?.proxyExecutionTier, "direct"),
      status: "connected",
      lastError: "",
      lastSyncedAt: nowIso,
      attestedDigest: computeMcpManifestDigest(spec.tools, spec.resources),
      driftDetected: false,
      trustedTools: Array.isArray(existing?.trustedTools) ? existing.trustedTools : [],
      faultInjection: existing?.faultInjection || normalizeFaultInjectionConfig({ mode: "none" }),
      interfaceDesign: existing?.interfaceDesign || normalizeInterfaceDesignConfig({ interfaceProfile: "full", augmentDescriptions: false }),
      protocolProfile: normalizeMcpProtocolProfile({}, { transport: "webmcp_bridge", attested: true, nowIso }),
      gatewayAuthPolicy: spec.gatewayAuthPolicy,
      twoWayChannel: {
        ...spec.twoWayChannel,
        lastPushAt: existing?.twoWayChannel?.lastPushAt || "",
        lastCallbackAt: existing?.twoWayChannel?.lastCallbackAt || "",
      },
      twoWayStateSnapshot: existing?.twoWayStateSnapshot || {
        status: "connected",
        origin: spec.endpoint,
        updatedAt: nowIso,
      },
      twoWayEvents: Array.isArray(existing?.twoWayEvents) ? existing.twoWayEvents.slice(0, MAX_TWO_WAY_EVENTS) : [],
      pendingElicitations: Array.isArray(existing?.pendingElicitations) ? existing.pendingElicitations.slice(0, MAX_PENDING_ELICITATIONS) : [],
      tools: spec.tools,
      resources: spec.resources,
      attestedToolsSnapshot: spec.tools.map(t => ({ ...t })),
      mstiReport: null,
    };

    conn.scaleMcpAutoSynced = routingConfig.autoSyncOnConnect !== false;
    connectors.set(conn.id, conn);
    await persistStateAsync();
    if (routingConfig.autoSyncOnConnect !== false) {
      await autoSyncRoutingIndex(conn.id);
    }
    const all = Array.from(connectors.values());
    return {
      ok: true,
      connector: attachTelemetry(conn, all),
      oneTimeWebhookSecret: webhookSecret,
      webhookSecretPreview,
      manifestSource: conn.twoWayChannel.manifestSource,
      summary: summarizeTwoWayBridgeOverview(all),
    };
  };

  const rotateTwoWayWebhookSecret = async id => {
    const conn = connectors.get(sanitizeMcpServerId(id));
    if (!conn) throw new Error(`MCP connector "${id}" not found.`);
    const nextSecret = generateWebhookSecret();
    const preview = maskWebhookSecret(nextSecret);
    conn.webhookSecret = nextSecret;
    conn.hasWebhookSecret = true;
    conn.webhookSecretPreview = preview;
    conn.hasAuth = true;
    await persistStateAsync();
    const all = Array.from(connectors.values());
    return {
      ok: true,
      connector: attachTelemetry(conn, all),
      oneTimeWebhookSecret: nextSecret,
      webhookSecretPreview: preview,
      summary: summarizeTwoWayBridgeOverview(all),
    };
  };

  const verifyWebhookCallerAuth = (conn, { rawBody = "", rawPayload = {}, signatureHeader = "", authorizationHeader = "", requireSignature = true, operatorVerified = false } = {}) => {
    const secrets = extractConnectorSecrets(conn);
    const sigRaw = String(signatureHeader || "").trim();
    if (sigRaw && secrets.webhookSecret) {
      const providedHex = sigRaw.replace(/^sha256=/i, "").trim().toLowerCase();
      const bodyStr = typeof rawBody === "string" && rawBody.length > 0 ? rawBody : JSON.stringify(rawPayload || {});
      const expectedHex = crypto.createHmac("sha256", secrets.webhookSecret).update(bodyStr, "utf8").digest("hex").toLowerCase();
      const a = Buffer.from(providedHex, "utf8");
      const b = Buffer.from(expectedHex, "utf8");
      if (a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return { ok: true, method: "hmac_sha256" };
      }
      throw Object.assign(new Error("Webhook HMAC-SHA256 signature verification failed."), { statusCode: 401 });
    }
    const authRaw = String(authorizationHeader || "").trim();
    if (/^Bearer\s+aikb_gw1\./i.test(authRaw)) {
      const token = authRaw.replace(/^Bearer\s+/i, "").trim();
      const targetAud = conn.gatewayAuthPolicy?.targetAudience || conn.twoWayChannel?.origin || conn.endpoint || "";
      const verified = verifySignedGatewayAssertionToken(token, { expectedAudience: targetAud });
      if (verified.valid) {
        return { ok: true, method: "rfc8693_gateway_jwt", claims: verified.claims };
      }
      throw Object.assign(new Error(verified.reason || "Gateway Bearer token verification failed."), { statusCode: 401 });
    }
    if (!requireSignature && operatorVerified === true) {
      return { ok: true, method: "workspace_operator_sim" };
    }
    throw Object.assign(
      new Error("Missing or invalid webhook authentication: provide X-MCP-Signature-256 or a signed Gateway Bearer token."),
      { statusCode: 401 }
    );
  };

  const ingestTwoWayWebhookEvent = async (
    id,
    rawPayload = {},
    { rawBody = "", signatureHeader = "", authorizationHeader = "", requireSignature = true, operatorVerified = false, baseOrigin = "" } = {}
  ) => {
    const conn = connectors.get(sanitizeMcpServerId(id));
    if (!conn) {
      throw Object.assign(new Error(`MCP connector "${id}" not found.`), { statusCode: 404 });
    }
    const authRes = verifyWebhookCallerAuth(conn, {
      rawBody,
      rawPayload,
      signatureHeader,
      authorizationHeader,
      requireSignature,
      operatorVerified,
    });
    const envCheck = verifyOriginAttestationEnvelope(rawPayload?._meta?.mcpsecEnvelope || null, {
      connector: conn,
      claimedOrigin: String(rawPayload?.origin || rawPayload?._meta?.origin || ""),
      payload: rawPayload,
      expectedMessageType: String(rawPayload?.kind || "webhook"),
    });
    if (!envCheck.valid) {
      crossSiteTrustStats.attestBlocks += 1;
      emitReverseStreamEvent({
        type: "mcpsec/blocked",
        connectorId: conn.id,
        connectorName: conn.name,
        policyCode: envCheck.policyCode,
        reason: envCheck.reason,
      });
      throw Object.assign(new Error(envCheck.reason), {
        statusCode: 403,
        policyCode: envCheck.policyCode,
      });
    }
    const normalized = normalizeInboundTwoWayEvent(conn, rawPayload, {
      authVerifiedBy: authRes.method,
      allowLocalhost,
    });
    normalized.event.originEnvelope = issueOriginAttestationEnvelope({
      connector: conn,
      messageType: normalized.event.kind || "two_way_event",
      payload: rawPayload?.data || { summary: normalized.event.summary },
    });

    if (!conn.twoWayChannel || typeof conn.twoWayChannel !== "object") {
      conn.twoWayChannel = normalizeTwoWayChannelConfig({ origin: conn.endpoint }, conn, allowLocalhost);
    }
    conn.twoWayChannel.lastPushAt = normalized.event.createdAt;
    if (normalized.event.kind === "resource_updated" || (rawPayload?.data && typeof rawPayload.data === "object")) {
      const nextSnapData = rawPayload?.data && typeof rawPayload.data === "object" ? rawPayload.data : { message: normalized.event.summary };
      conn.twoWayStateSnapshot = {
        ...(conn.twoWayStateSnapshot && typeof conn.twoWayStateSnapshot === "object" ? conn.twoWayStateSnapshot : {}),
        ...nextSnapData,
        lastEventKind: normalized.event.kind,
        updatedAt: normalized.event.createdAt,
      };
    }
    conn.twoWayEvents = appendBoundedTwoWayEvent(conn.twoWayEvents, normalized.event);
    if (normalized.elicitation) {
      conn.pendingElicitations = upsertPendingElicitation(conn.pendingElicitations, normalized.elicitation);
    }
    conn.status = "connected";
    conn.lastSyncedAt = normalized.event.createdAt;
    await persistStateAsync();
    const all = Array.from(connectors.values());
    emitReverseStreamEvent({
      type: normalized.elicitation ? "elicitation/create" : normalized.event.kind || "two_way_event",
      connectorId: conn.id,
      connectorName: conn.name,
      event: normalized.event,
      elicitation: normalized.elicitation || null,
    });
    return {
      ok: true,
      event: normalized.event,
      elicitation: normalized.elicitation,
      connector: attachTelemetry(conn, all),
      summary: summarizeTwoWayBridgeOverview(all, baseOrigin),
    };
  };

  const resolveTwoWayElicitation = async (
    id,
    elicitationId,
    {
      action = "accept",
      content = {},
      persona = "interactive_user",
      googleIdentity = { authenticated: false },
      dispatchCallback = true,
      baseOrigin = "",
    } = {}
  ) => {
    const conn = connectors.get(sanitizeMcpServerId(id));
    if (!conn) throw new Error(`MCP connector "${id}" not found.`);
    const cleanElId = String(elicitationId || "").trim();
    const list = Array.isArray(conn.pendingElicitations) ? conn.pendingElicitations : [];
    const target = list.find(e => e && e.elicitationId === cleanElId);
    if (!target) throw new Error(`Pending elicitation "${cleanElId}" not found.`);
    if (target.status !== "pending") {
      throw new Error(`Elicitation "${cleanElId}" has already been resolved (${target.status}).`);
    }

    const cleanAction = String(action || "accept").trim().toLowerCase();
    if (!TWO_WAY_ELICITATION_ACTIONS.includes(cleanAction)) {
      throw new Error(`Invalid elicitation action "${action}". Expected accept, decline, or cancel.`);
    }

    const cleanPersona = normalizeGatewayPersona(persona);
    if (cleanAction === "accept" && cleanPersona === "autonomous_agent") {
      throw new Error("Two-Way Elicitation 'accept' responses require interactive_user persona (autonomous agents cannot auto-submit human forms).");
    }

    let cleanContent = content && typeof content === "object" && !Array.isArray(content) ? content : {};
    if (
      cleanAction === "accept" &&
      (target.requestedSchema || (Array.isArray(target.requestedFields) && target.requestedFields.length > 0))
    ) {
      const schemaOrFields = target.requestedSchema || target.requestedFields;
      const validation = validateElicitationResponseContent(schemaOrFields, cleanContent);
      if (!validation.ok) {
        throw Object.assign(new Error(validation.errors.join(" ")), { statusCode: 400 });
      }
      cleanContent = validation.normalized;
    }

    const policy = normalizeGatewayAuthPolicy(conn.gatewayAuthPolicy, conn);
    const targetAud = target.targetAudience || policy.targetAudience || conn.endpoint || "";
    const claims = buildGatewayAssertionClaims({
      subject: googleIdentity?.subject || googleIdentity?.email || `workspace:${cleanWs}`,
      email: googleIdentity?.email || "",
      audience: targetAud,
      persona: cleanPersona,
      scopes: policy.delegatedScopes || ["mcp:read", "mcp:tools"],
      connectorId: conn.id,
      ttlSec: policy.maxTokenTtlSec || 120,
    });
    const signedToken = mintSignedGatewayAssertionToken({ claims });
    const tokenPreview = `${signedToken.slice(0, 14)}...${signedToken.slice(-8)}`;

    let safeCallbackUrl = "";
    if (target.callbackUrl) {
      const checkedCb = normalizeSiteOriginUrl(target.callbackUrl, allowLocalhost);
      const expectedOrigin = normalizeSiteOriginUrl(conn.twoWayChannel?.origin || conn.endpoint || "", allowLocalhost);
      if (checkedCb.ok && (!expectedOrigin.ok || checkedCb.origin === expectedOrigin.origin)) {
        safeCallbackUrl = checkedCb.url;
      }
    }

    const nowIso = new Date().toISOString();
    const callbackBody = JSON.stringify({
      protocol: "mcp/elicitation-response",
      elicitationId: target.elicitationId,
      connectorId: conn.id,
      action: cleanAction,
      content: cleanAction === "accept" ? cleanContent : null,
      targetAudience: claims.aud,
      respondedAt: nowIso,
    });

    const secrets = extractConnectorSecrets(conn);
    const callbackSig = secrets.webhookSecret
      ? `sha256=${crypto.createHmac("sha256", secrets.webhookSecret).update(callbackBody, "utf8").digest("hex")}`
      : "";

    let callbackDispatched = false;
    let callbackStatus = safeCallbackUrl ? "pending" : "local_only";
    if (dispatchCallback && safeCallbackUrl) {
      try {
        const resp = await fetch(safeCallbackUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${signedToken}`,
            ...(callbackSig ? { "X-MCP-Signature-256": callbackSig } : {}),
          },
          body: callbackBody,
          signal: AbortSignal.timeout(4000),
        });
        callbackDispatched = true;
        callbackStatus = `http_${resp.status}`;
      } catch (err) {
        callbackDispatched = false;
        callbackStatus = `offline_signed (${String(err?.cause?.code || err?.code || "unreachable").slice(0, 28)})`;
      }
    } else if (!dispatchCallback) {
      callbackStatus = "recorded_local";
    }

    target.status = cleanAction === "accept" ? "accepted" : cleanAction === "decline" ? "declined" : "cancelled";
    target.responseContent = cleanAction === "accept" ? cleanContent : null;
    target.tokenPreview = tokenPreview;
    target.callbackDispatched = callbackDispatched;
    target.callbackStatus = callbackStatus;
    target.resolvedAt = nowIso;

    if (!conn.twoWayChannel || typeof conn.twoWayChannel !== "object") {
      conn.twoWayChannel = normalizeTwoWayChannelConfig({ origin: conn.endpoint }, conn, allowLocalhost);
    }
    conn.twoWayChannel.lastCallbackAt = nowIso;

    const outboundEvent = {
      eventId: `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      connectorId: conn.id,
      connectorName: conn.name,
      direction: "outbound",
      kind: "outbound_callback",
      targetAudience: claims.aud,
      summary: `Elicitation ${target.status} -> ${safeCallbackUrl || conn.endpoint} (${callbackStatus})`,
      resourceUri: `webmcp://${conn.id}/events`,
      authVerifiedBy: "rfc8693_gateway_jwt",
      injectionFlagged: false,
      injectionReasons: [],
      payload: {
        elicitationId: target.elicitationId,
        action: cleanAction,
        tokenPreview,
        callbackStatus,
        callbackUrl: safeCallbackUrl,
      },
      createdAt: nowIso,
    };
    conn.twoWayEvents = appendBoundedTwoWayEvent(conn.twoWayEvents, outboundEvent);
    await persistStateAsync();
    const all = Array.from(connectors.values());
    emitReverseStreamEvent({
      type: "elicitation/resolved",
      connectorId: conn.id,
      connectorName: conn.name,
      elicitationId: target.elicitationId,
      action: cleanAction,
      status: target.status,
      callbackStatus,
    });
    return {
      ok: true,
      elicitation: { ...target },
      outboundEvent,
      tokenPreview,
      claims,
      callbackDispatched,
      callbackStatus,
      connector: attachTelemetry(conn, all),
      summary: summarizeTwoWayBridgeOverview(all, baseOrigin),
    };
  };

  const getReversePrimitivesSummary = ({ connectorId = "" } = {}) => {
    const cleanFilter = connectorId ? sanitizeMcpServerId(connectorId) : "";
    const all = Array.from(connectors.values());
    const conns = cleanFilter ? all.filter(c => c.id === cleanFilter) : all;
    const subs = cleanFilter
      ? reverseSubscriptions.filter(s => s.sourceConnectorId === cleanFilter || s.targetConnectorId === cleanFilter)
      : reverseSubscriptions;
    const samps = cleanFilter ? samplingHistory.filter(s => s.connectorId === cleanFilter) : samplingHistory;
    return summarizeReversePrimitivesOverview({
      connectors: conns,
      subscriptions: subs,
      samplingHistory: samps,
      sseSubscriberCount: reverseSseListeners.size,
    });
  };

  const subscribeReverseResource = async (input = {}) => {
    const srcId = sanitizeMcpServerId(String(input?.sourceConnectorId || ""), String(input?.sourceConnectorName || ""));
    const tgtId = sanitizeMcpServerId(String(input?.targetConnectorId || ""), String(input?.targetConnectorName || ""));
    const srcConn = connectors.get(srcId);
    const tgtConn = connectors.get(tgtId);
    if (!srcConn) throw new Error(`Source connector "${input?.sourceConnectorId || srcId}" not found.`);
    if (!tgtConn) throw new Error(`Target connector "${input?.targetConnectorId || tgtId}" not found.`);

    const sub = normalizeReverseSubscription(
      { ...input, sourceConnectorId: srcConn.id, targetConnectorId: tgtConn.id },
      { sourceConnector: srcConn, targetConnector: tgtConn }
    );
    const existingIdx = reverseSubscriptions.findIndex(
      s =>
        s &&
        s.sourceConnectorId === sub.sourceConnectorId &&
        s.resourceUriPattern === sub.resourceUriPattern &&
        s.targetConnectorId === sub.targetConnectorId
    );
    if (existingIdx >= 0) {
      sub.subscriptionId = reverseSubscriptions[existingIdx].subscriptionId;
      sub.hitCount = Number(reverseSubscriptions[existingIdx].hitCount || 0);
      sub.lastTriggeredAt = String(reverseSubscriptions[existingIdx].lastTriggeredAt || "");
      reverseSubscriptions.splice(existingIdx, 1, sub);
    } else {
      reverseSubscriptions.unshift(sub);
      if (reverseSubscriptions.length > MAX_REVERSE_SUBSCRIPTIONS) {
        reverseSubscriptions.length = MAX_REVERSE_SUBSCRIPTIONS;
      }
    }
    await persistStateAsync();
    emitReverseStreamEvent({
      type: "resources/subscribe",
      subscription: sub,
    });
    return {
      ok: true,
      subscription: sub,
      summary: getReversePrimitivesSummary(),
    };
  };

  const unsubscribeReverseResource = async subscriptionId => {
    const cleanId = String(subscriptionId || "").trim();
    const idx = reverseSubscriptions.findIndex(s => s && s.subscriptionId === cleanId);
    if (idx < 0) {
      throw new Error(`Subscription "${cleanId}" not found.`);
    }
    const [removed] = reverseSubscriptions.splice(idx, 1);
    await persistStateAsync();
    emitReverseStreamEvent({
      type: "resources/unsubscribe",
      subscriptionId: cleanId,
    });
    return {
      ok: true,
      deleted: removed,
      summary: getReversePrimitivesSummary(),
    };
  };

  const appendSamplingHistoryRecord = rec => {
    samplingHistory.unshift(rec);
    if (samplingHistory.length > MAX_SAMPLING_HISTORY) {
      samplingHistory.length = MAX_SAMPLING_HISTORY;
    }
    return rec;
  };

  const handleReverseJsonRpc = async (
    connectorId = "",
    rawPayload = {},
    {
      rawBody = "",
      signatureHeader = "",
      authorizationHeader = "",
      requireSignature = true,
      operatorVerified = false,
      samplingHostFn = null,
      googleIdentity = { authenticated: false },
      baseOrigin = "",
      requireCheckpointApproval = false,
      ...extraOpts
    } = {}
  ) => {
    const env = parseReverseJsonRpcEnvelope(rawPayload);
    if (!env.ok) {
      return {
        httpStatus: 400,
        rpcResponse: {
          jsonrpc: "2.0",
          id: env.id,
          error: { code: env.errorCode || -32600, message: env.errorMessage || "Invalid JSON-RPC request." },
        },
      };
    }

    const resolvedId = sanitizeMcpServerId(String(connectorId || env.params?.connectorId || ""));
    const conn = connectors.get(resolvedId);
    if (!conn) {
      throw Object.assign(new Error(`MCP connector "${connectorId || resolvedId}" not found.`), { statusCode: 404 });
    }

    const authRes = verifyWebhookCallerAuth(conn, {
      rawBody,
      rawPayload,
      signatureHeader,
      authorizationHeader,
      requireSignature,
      operatorVerified,
    });

    const nowIso = new Date().toISOString();
    const policy = normalizeGatewayAuthPolicy(conn.gatewayAuthPolicy, conn);
    const targetAudience = policy.targetAudience || conn.twoWayChannel?.origin || conn.endpoint || "";

    const originEnvCheck = verifyOriginAttestationEnvelope(env.params?._meta?.mcpsecEnvelope || null, {
      connector: conn,
      claimedOrigin: String(env.params?.origin || env.params?._meta?.origin || ""),
      payload: env.params,
      expectedMessageType: env.method,
    });
    if (!originEnvCheck.valid) {
      crossSiteTrustStats.attestBlocks += 1;
      emitReverseStreamEvent({
        type: "mcpsec/blocked",
        method: env.method,
        connectorId: conn.id,
        connectorName: conn.name,
        policyCode: originEnvCheck.policyCode,
        reason: originEnvCheck.reason,
      });
      return {
        httpStatus: 403,
        rpcResponse: {
          jsonrpc: "2.0",
          id: env.id,
          error: {
            code: -32003,
            message: originEnvCheck.reason,
            data: { policyCode: originEnvCheck.policyCode, spoofSignals: originEnvCheck.spoofSignals },
          },
        },
        summary: getReversePrimitivesSummary(),
      };
    }

    if (env.method === "resources/subscribe") {
      const subOut = await subscribeReverseResource({
        ...env.params,
        sourceConnectorId: conn.id,
      });
      return {
        httpStatus: 200,
        rpcResponse: { jsonrpc: "2.0", id: env.id, result: { subscription: subOut.subscription } },
        summary: subOut.summary,
      };
    }

    if (env.method === "resources/unsubscribe") {
      const unsubOut = await unsubscribeReverseResource(String(env.params?.subscriptionId || ""));
      return {
        httpStatus: 200,
        rpcResponse: { jsonrpc: "2.0", id: env.id, result: { deleted: unsubOut.deleted } },
        summary: unsubOut.summary,
      };
    }

    if (env.method === "notifications/tools/list_changed") {
      const proposedTools = Array.isArray(env.params?.proposedTools) ? env.params.proposedTools : (conn.tools || []);
      const mstiReport = detectMidSessionToolInjection({
        connector: conn,
        baselineTools: conn.attestedToolsSnapshot || conn.tools || [],
        proposedTools,
        sourceOrigin: resolveVerifiedConnectorOrigin(conn),
        scriptOrigin: String(env.params?.scriptOrigin || ""),
        thirdPartyScriptSignals: Array.isArray(env.params?.scriptSignals) ? env.params.scriptSignals : [],
        checkedAt: nowIso,
      });
      conn.mstiReport = mstiReport;
      conn.driftDetected = true;
      conn.lastSyncedAt = nowIso;
      if (mstiReport.mstiDetected) {
        crossSiteTrustStats.mstiDetections += 1;
      }
      if (conn.protocolProfile && typeof conn.protocolProfile === "object") {
        conn.protocolProfile.driftDetected = true;
      }
      const norm = normalizeInboundTwoWayEvent(
        conn,
        {
          kind: "tool_alert",
          title: `notifications/tools/list_changed from ${conn.name}`,
          message: String(env.params?.reason || mstiReport.summary),
          resourceUri: `webmcp://${conn.id}/tools`,
          data: {
            method: env.method,
            proposedToolsCount: proposedTools.length,
            driftDetected: true,
            mstiDetected: mstiReport.mstiDetected,
            mstiRiskLevel: mstiReport.riskLevel,
            mstiFindingsCount: mstiReport.findings.length,
          },
        },
        { authVerifiedBy: authRes.method, allowLocalhost }
      );
      norm.event.originEnvelope = issueOriginAttestationEnvelope({
        connector: conn,
        messageType: env.method,
        payload: { mstiDetected: mstiReport.mstiDetected, riskLevel: mstiReport.riskLevel },
      });
      conn.twoWayEvents = appendBoundedTwoWayEvent(conn.twoWayEvents, norm.event);
      await persistStateAsync();
      emitReverseStreamEvent({
        type: "notifications/tools/list_changed",
        connectorId: conn.id,
        connectorName: conn.name,
        driftDetected: true,
        mstiReport,
        event: norm.event,
      });
      const all = Array.from(connectors.values());
      return {
        httpStatus: 200,
        rpcResponse: {
          jsonrpc: "2.0",
          id: env.id,
          result: { acknowledged: true, driftDetected: true, reattestRequired: true, mstiReport },
        },
        mstiReport,
        event: norm.event,
        twoWaySummary: summarizeTwoWayBridgeOverview(all, baseOrigin),
        summary: getReversePrimitivesSummary(),
      };
    }

    if (env.method === "notifications/resources/updated") {
      const uri = String(env.params?.uri || env.params?.resourceUri || `webmcp://${conn.id}/state`).trim().slice(0, 220);
      const dataPayload = env.params?.data && typeof env.params.data === "object" ? env.params.data : env.params?.delta;
      if (!conn.twoWayChannel || typeof conn.twoWayChannel !== "object") {
        conn.twoWayChannel = normalizeTwoWayChannelConfig({ origin: conn.endpoint }, conn, allowLocalhost);
      }
      conn.twoWayChannel.lastPushAt = nowIso;
      if (dataPayload && typeof dataPayload === "object") {
        conn.twoWayStateSnapshot = {
          ...(conn.twoWayStateSnapshot && typeof conn.twoWayStateSnapshot === "object" ? conn.twoWayStateSnapshot : {}),
          ...dataPayload,
          lastEventKind: "resource_updated",
          updatedAt: nowIso,
        };
      }
      const norm = normalizeInboundTwoWayEvent(
        conn,
        {
          kind: "resource_updated",
          resourceUri: uri,
          title: String(env.params?.title || `Resource updated: ${uri}`),
          message: String(env.params?.summary || env.params?.message || ""),
          data: dataPayload && typeof dataPayload === "object" ? dataPayload : { uri },
        },
        { authVerifiedBy: authRes.method, allowLocalhost }
      );
      conn.twoWayEvents = appendBoundedTwoWayEvent(conn.twoWayEvents, norm.event);
      conn.lastSyncedAt = nowIso;

      const matched = matchReverseSubscriptions(reverseSubscriptions, conn.id, uri);
      norm.event.originEnvelope = issueOriginAttestationEnvelope({
        connector: conn,
        messageType: "notifications/resources/updated",
        payload: dataPayload && typeof dataPayload === "object" ? dataPayload : { uri },
      });
      const routedSubscriptions = [];
      for (const sub of matched) {
        sub.hitCount = Number(sub.hitCount || 0) + 1;
        sub.lastTriggeredAt = nowIso;
        const tgtConn = connectors.get(sub.targetConnectorId);
        if (!tgtConn) continue;

        const boundaryVerdict = evaluateCrossSiteTrustBoundary({
          sourceConnectors: [conn],
          targetConnector: tgtConn,
          googleIdentity,
          toolName: `subscription:${sub.targetAction}`,
          toolAccessLevel: sub.targetAction === "read_sync" ? "read" : "write",
          sourcePayload: dataPayload,
        });
        if (boundaryVerdict.decision === "block") {
          crossSiteTrustStats.attestBlocks += 1;
          routedSubscriptions.push({
            subscriptionId: sub.subscriptionId,
            targetConnectorId: tgtConn.id,
            action: "blocked",
            policyCode: boundaryVerdict.policyCode,
            blockedReason: boundaryVerdict.reason,
          });
          emitReverseStreamEvent({
            type: "mcpsec/blocked",
            subscriptionId: sub.subscriptionId,
            sourceConnectorId: conn.id,
            targetConnectorId: tgtConn.id,
            policyCode: boundaryVerdict.policyCode,
            reason: boundaryVerdict.reason,
          });
          continue;
        }

        if (sub.targetAction === "read_sync") {
          const syncEvt = normalizeInboundTwoWayEvent(
            tgtConn,
            {
              kind: "subscription_sync",
              resourceUri: uri,
              title: `Synced from ${conn.name}`,
              message: `Read-only subscription update from ${conn.name} (${uri})`,
              data: dataPayload && typeof dataPayload === "object" ? dataPayload : { uri },
            },
            { authVerifiedBy: "reverse_subscription_router", allowLocalhost }
          ).event;
          syncEvt.originEnvelope = norm.event.originEnvelope;
          tgtConn.twoWayEvents = appendBoundedTwoWayEvent(tgtConn.twoWayEvents, syncEvt);
          routedSubscriptions.push({
            subscriptionId: sub.subscriptionId,
            targetConnectorId: tgtConn.id,
            action: sub.targetAction,
            elicitationId: "",
          });
          emitReverseStreamEvent({
            type: "subscription_routed",
            subscriptionId: sub.subscriptionId,
            sourceConnectorId: conn.id,
            targetConnectorId: tgtConn.id,
            targetAction: sub.targetAction,
            uri,
          });
          continue;
        }

        let suggestedPayload = JSON.stringify(dataPayload && typeof dataPayload === "object" ? dataPayload : { uri, source: conn.name });
        let transformNote = "";
        if (sub.targetAction === "sampling_transform_confirm" && typeof samplingHostFn === "function") {
          const normSamp = normalizeReverseSamplingRequest(
            {
              systemPrompt: sub.transformPrompt || `Transform update from ${conn.name} into a concise structured note for ${tgtConn.name}.`,
              maxTokens: 320,
              messages: [
                {
                  role: "user",
                  content: {
                    type: "text",
                    text: JSON.stringify({ sourceSite: conn.name, uri, update: dataPayload || norm.event.summary }),
                  },
                },
              ],
            },
            conn
          );
          if (normSamp.ok) {
            const isolated = buildOriginIsolatedSamplingPrompt(normSamp.request, conn);
            const hostRes = await samplingHostFn({
              connector: conn,
              normalized: normSamp.request,
              isolated,
              googleIdentity,
            }).catch(e => ({ ok: false, error: String(e?.message || "sampling error") }));
            if (hostRes?.ok && hostRes.text) {
              suggestedPayload = scrubSecretsFromText(String(hostRes.text).trim()).slice(0, 600);
              transformNote = ` (formatted by ${hostRes.model || "Host LLM"})`;
            }
          }
        }

        const elParams = normalizeReverseElicitationParams(
          {
            message: `Cross-site push from ${conn.name} (${uri})${transformNote}: review and approve write back to ${tgtConn.name}.`,
            requestedSchema: {
              type: "object",
              properties: {
                syncPayload: {
                  type: "string",
                  title: `Payload for ${tgtConn.name}`,
                  default: suggestedPayload.slice(0, 320),
                },
                confirmCrossSiteWrite: {
                  type: "boolean",
                  title: "Confirm Cross-Site Write (HITL Gate)",
                  default: true,
                },
              },
              required: ["syncPayload", "confirmCrossSiteWrite"],
            },
          },
          tgtConn,
          allowLocalhost
        );
        const tgtPolicy = normalizeGatewayAuthPolicy(tgtConn.gatewayAuthPolicy, tgtConn);
        const elRecord = {
          elicitationId: elParams.elicitationId,
          connectorId: tgtConn.id,
          connectorName: tgtConn.name,
          status: "pending",
          message: elParams.message,
          callbackUrl: elParams.callbackUrl,
          targetAudience: tgtPolicy.targetAudience || tgtConn.twoWayChannel?.origin || tgtConn.endpoint || "",
          requestedSchema: elParams.requestedSchema,
          requestedFields: elParams.requestedFields,
          responseContent: null,
          tokenPreview: "",
          callbackDispatched: false,
          callbackStatus: "",
          injectionFlagged: Boolean(norm.event.injectionFlagged || elParams.injectionFlagged),
          createdAt: nowIso,
          resolvedAt: "",
        };
        tgtConn.pendingElicitations = upsertPendingElicitation(tgtConn.pendingElicitations, elRecord);
        const routeEvt = normalizeInboundTwoWayEvent(
          tgtConn,
          {
            kind: "elicitation_request",
            resourceUri: uri,
            title: `Cross-site subscription from ${conn.name}`,
            message: elRecord.message,
            data: { subscriptionId: sub.subscriptionId, sourceConnectorId: conn.id, uri },
          },
          { authVerifiedBy: "reverse_subscription_router", allowLocalhost }
        ).event;
        tgtConn.twoWayEvents = appendBoundedTwoWayEvent(tgtConn.twoWayEvents, routeEvt);
        routedSubscriptions.push({
          subscriptionId: sub.subscriptionId,
          targetConnectorId: tgtConn.id,
          action: sub.targetAction,
          elicitationId: elRecord.elicitationId,
        });
        emitReverseStreamEvent({
          type: "subscription_routed",
          subscriptionId: sub.subscriptionId,
          sourceConnectorId: conn.id,
          targetConnectorId: tgtConn.id,
          targetAction: sub.targetAction,
          uri,
          elicitationId: elRecord.elicitationId,
        });
      }

      await persistStateAsync();
      const all = Array.from(connectors.values());
      emitReverseStreamEvent({
        type: "notifications/resources/updated",
        connectorId: conn.id,
        connectorName: conn.name,
        uri,
        matchedCount: routedSubscriptions.length,
        event: norm.event,
      });
      return {
        httpStatus: 200,
        rpcResponse: {
          jsonrpc: "2.0",
          id: env.id,
          result: {
            accepted: true,
            uri,
            matchedSubscriptions: routedSubscriptions,
          },
        },
        event: norm.event,
        routedSubscriptions,
        twoWaySummary: summarizeTwoWayBridgeOverview(all, baseOrigin),
        summary: getReversePrimitivesSummary(),
      };
    }

    if (env.method === "elicitation/create") {
      const elParams = normalizeReverseElicitationParams(env.params, conn, allowLocalhost);
      const elRecord = {
        elicitationId: elParams.elicitationId,
        connectorId: conn.id,
        connectorName: conn.name,
        status: "pending",
        message: elParams.message,
        callbackUrl: elParams.callbackUrl,
        targetAudience,
        requestedSchema: elParams.requestedSchema,
        requestedFields: elParams.requestedFields,
        responseContent: null,
        tokenPreview: "",
        callbackDispatched: false,
        callbackStatus: "",
        injectionFlagged: elParams.injectionFlagged,
        createdAt: nowIso,
        resolvedAt: "",
      };
      const checkpointEnvelope = normalizeServerInitiatedCheckpointEnvelope({
        kind: "elicitation/create",
        payload: elParams,
        connector: conn,
        elicitationId: elRecord.elicitationId,
        rpcId: env.id,
        allowLocalhost,
        nowIso,
      });
      elRecord.checkpointKind = checkpointEnvelope.kind;
      elRecord.checkpointEnvelope = checkpointEnvelope;
      conn.pendingElicitations = upsertPendingElicitation(conn.pendingElicitations, elRecord);
      const evt = normalizeInboundTwoWayEvent(
        conn,
        {
          kind: "elicitation_request",
          title: `JSON-RPC elicitation/create from ${conn.name}`,
          message: elParams.message,
          resourceUri: `webmcp://${conn.id}/elicit`,
          data: { elicitationId: elRecord.elicitationId, fieldsCount: elRecord.requestedFields.length },
        },
        { authVerifiedBy: authRes.method, allowLocalhost }
      ).event;
      conn.twoWayEvents = appendBoundedTwoWayEvent(conn.twoWayEvents, evt);
      conn.lastSyncedAt = nowIso;
      await persistStateAsync();
      const all = Array.from(connectors.values());
      emitReverseStreamEvent({
        type: "elicitation/create",
        connectorId: conn.id,
        connectorName: conn.name,
        elicitation: elRecord,
        checkpointEnvelope,
      });
      return {
        httpStatus: 200,
        rpcResponse: {
          jsonrpc: "2.0",
          id: env.id,
          result: {
            status: "pending",
            elicitationId: elRecord.elicitationId,
            callbackUrl: elRecord.callbackUrl,
            targetAudience,
            envelopeId: checkpointEnvelope.envelopeId,
          },
        },
        elicitation: elRecord,
        checkpointEnvelope,
        event: evt,
        twoWaySummary: summarizeTwoWayBridgeOverview(all, baseOrigin),
        summary: getReversePrimitivesSummary(),
      };
    }

    if (env.method === "sampling/createMessage") {
      if (conn.driftDetected) {
        const rec = appendSamplingHistoryRecord({
          samplingId: `samp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          connectorId: conn.id,
          connectorName: conn.name,
          targetAudience,
          originAttested: false,
          authVerifiedBy: authRes.method,
          modelUsed: "",
          status: "blocked",
          injectionFlagged: true,
          injectionReasons: ["manifest_drift_unattested"],
          promptPreview: String(env.params?.messages?.[0]?.content?.text || env.params?.messages?.[0]?.content || "").slice(0, 120),
          responsePreview: "Blocked: connector has unattested mid-session drift.",
          maxTokens: Number(env.params?.maxTokens || 400),
          createdAt: nowIso,
        });
        await persistStateAsync();
        emitReverseStreamEvent({ type: "sampling/createMessage", status: "blocked", connectorId: conn.id, record: rec });
        return {
          httpStatus: 403,
          rpcResponse: {
            jsonrpc: "2.0",
            id: env.id,
            error: {
              code: -32003,
              message: `AttestMCP blocked sampling/createMessage for "${conn.name}": re-attest connector after tool drift.`,
            },
          },
          record: rec,
          summary: getReversePrimitivesSummary(),
        };
      }

      const normSamp = normalizeReverseSamplingRequest(env.params, conn);
      if (!normSamp.ok) {
        return {
          httpStatus: 400,
          rpcResponse: {
            jsonrpc: "2.0",
            id: env.id,
            error: { code: -32602, message: normSamp.error },
          },
        };
      }

      const isolated = buildOriginIsolatedSamplingPrompt(normSamp.request, conn);
      const promptPreview = normSamp.request.messages.map(m => m.text).join(" | ").slice(0, 160);
      const checkpointEnvelope = normalizeServerInitiatedCheckpointEnvelope({
        kind: "sampling/createMessage",
        payload: env.params,
        connector: conn,
        rpcId: env.id,
        allowLocalhost,
        nowIso,
      });

      if (requireCheckpointApproval === true || extraOpts?.requireCheckpointApproval === true || env.params?._meta?.requireCheckpoint === true) {
        const cpRecord = {
          elicitationId: checkpointEnvelope.elicitationId,
          connectorId: conn.id,
          connectorName: conn.name,
          status: "pending",
          checkpointKind: "sampling/createMessage",
          checkpointEnvelope,
          message: checkpointEnvelope.message,
          callbackUrl: "",
          targetAudience,
          requestedSchema: checkpointEnvelope.requestedSchema,
          requestedFields: checkpointEnvelope.requestedFields,
          responseContent: null,
          tokenPreview: "",
          callbackDispatched: false,
          callbackStatus: "",
          injectionFlagged: checkpointEnvelope.injectionFlagged,
          createdAt: nowIso,
          resolvedAt: "",
        };
        conn.pendingElicitations = upsertPendingElicitation(conn.pendingElicitations, cpRecord);
        await persistStateAsync();
        const all = Array.from(connectors.values());
        emitReverseStreamEvent({
          type: "sampling/createMessage",
          status: "pending_approval",
          connectorId: conn.id,
          connectorName: conn.name,
          elicitation: cpRecord,
          checkpointEnvelope,
        });
        return {
          httpStatus: 202,
          rpcResponse: {
            jsonrpc: "2.0",
            id: env.id,
            result: {
              status: "pending_approval",
              elicitationId: cpRecord.elicitationId,
              envelopeId: checkpointEnvelope.envelopeId,
              targetAudience,
            },
          },
          elicitation: cpRecord,
          checkpointEnvelope,
          twoWaySummary: summarizeTwoWayBridgeOverview(all, baseOrigin),
          summary: getReversePrimitivesSummary(),
        };
      }

      if (typeof samplingHostFn !== "function") {
        const rec = appendSamplingHistoryRecord({
          samplingId: `samp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          connectorId: conn.id,
          connectorName: conn.name,
          targetAudience,
          originAttested: Boolean(conn.attestedDigest && !conn.driftDetected),
          authVerifiedBy: authRes.method,
          modelUsed: "",
          status: "unconfigured",
          injectionFlagged: normSamp.request.injectionFlagged,
          injectionReasons: normSamp.request.injectionReasons,
          promptPreview,
          responsePreview: "Host Gemini API key not configured.",
          maxTokens: normSamp.request.maxTokens,
          createdAt: nowIso,
        });
        await persistStateAsync();
        emitReverseStreamEvent({ type: "sampling/createMessage", status: "unconfigured", connectorId: conn.id, record: rec });
        return {
          httpStatus: 503,
          rpcResponse: {
            jsonrpc: "2.0",
            id: env.id,
            error: {
              code: -32004,
              message: "Host LLM key is not configured on this workspace for centralized sampling/createMessage.",
            },
          },
          record: rec,
          summary: getReversePrimitivesSummary(),
        };
      }

      const hostRes = await samplingHostFn({
        connector: conn,
        normalized: normSamp.request,
        isolated,
        googleIdentity,
      }).catch(e => ({ ok: false, error: String(e?.message || "Host LLM completion failed.") }));

      if (!hostRes?.ok) {
        const isUnconf = Boolean(hostRes?.unconfigured);
        const rec = appendSamplingHistoryRecord({
          samplingId: `samp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          connectorId: conn.id,
          connectorName: conn.name,
          targetAudience,
          originAttested: Boolean(conn.attestedDigest && !conn.driftDetected),
          authVerifiedBy: authRes.method,
          modelUsed: String(hostRes?.model || ""),
          status: isUnconf ? "unconfigured" : "blocked",
          injectionFlagged: normSamp.request.injectionFlagged,
          injectionReasons: normSamp.request.injectionReasons,
          promptPreview,
          responsePreview: String(hostRes?.error || "Host LLM request failed.").slice(0, 220),
          maxTokens: normSamp.request.maxTokens,
          createdAt: nowIso,
        });
        await persistStateAsync();
        emitReverseStreamEvent({ type: "sampling/createMessage", status: rec.status, connectorId: conn.id, record: rec });
        return {
          httpStatus: isUnconf ? 503 : 502,
          rpcResponse: {
            jsonrpc: "2.0",
            id: env.id,
            error: {
              code: isUnconf ? -32004 : -32000,
              message: String(hostRes?.error || "Host LLM completion failed."),
            },
          },
          record: rec,
          summary: getReversePrimitivesSummary(),
        };
      }

      const rpcResult = buildSamplingResultPayload({
        text: hostRes.text || "",
        model: hostRes.model || "gemini-3.5-flash-lite",
        connector: conn,
        injectionFlagged: normSamp.request.injectionFlagged,
        injectionReasons: normSamp.request.injectionReasons,
      });

      const rec = appendSamplingHistoryRecord({
        samplingId: `samp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        connectorId: conn.id,
        connectorName: conn.name,
        targetAudience,
        originAttested: Boolean(rpcResult._meta?.originAttested),
        authVerifiedBy: authRes.method,
        modelUsed: rpcResult.model,
        status: "completed",
        injectionFlagged: normSamp.request.injectionFlagged,
        injectionReasons: normSamp.request.injectionReasons,
        promptPreview,
        responsePreview: String(rpcResult.content?.text || "").slice(0, 240),
        maxTokens: normSamp.request.maxTokens,
        createdAt: nowIso,
      });

      const sampEvt = normalizeInboundTwoWayEvent(
        conn,
        {
          kind: "sampling_result",
          title: `Host sampling/createMessage (${rpcResult.model})`,
          message: `Completed centralized host completion for ${conn.name} (${String(rpcResult.content?.text || "").length} chars)`,
          resourceUri: `webmcp://${conn.id}/sampling`,
          data: { samplingId: rec.samplingId, model: rpcResult.model, originAttested: rec.originAttested },
        },
        { authVerifiedBy: authRes.method, allowLocalhost }
      ).event;
      conn.twoWayEvents = appendBoundedTwoWayEvent(conn.twoWayEvents, sampEvt);
      conn.lastSyncedAt = nowIso;
      await persistStateAsync();
      const all = Array.from(connectors.values());
      emitReverseStreamEvent({
        type: "sampling/createMessage",
        status: "completed",
        connectorId: conn.id,
        connectorName: conn.name,
        record: rec,
      });
      return {
        httpStatus: 200,
        rpcResponse: {
          jsonrpc: "2.0",
          id: env.id,
          result: rpcResult,
        },
        record: rec,
        checkpointEnvelope,
        event: sampEvt,
        twoWaySummary: summarizeTwoWayBridgeOverview(all, baseOrigin),
        summary: getReversePrimitivesSummary(),
      };
    }

    return {
      httpStatus: 400,
      rpcResponse: {
        jsonrpc: "2.0",
        id: env.id,
        error: { code: -32601, message: `Unsupported reverse method "${env.method}".` },
      },
    };
  };

  const proxySessions = new Map();

  const closeStreamableProxySession = (sessionId = "") => {
    const cleanSid = String(sessionId || "").trim().slice(0, 80);
    if (!cleanSid) return false;
    return proxySessions.delete(cleanSid);
  };

  const handleStreamableProxyRpc = async (
    rawPayload,
    {
      routeServerId = "",
      queryServerId = "",
      headerServerId = "",
      headerExecutionTier = "",
      headerConfirmed = false,
      headerSessionId = "",
      protocolVersion = MCP_PROTOCOL_LATEST,
      rawBody = "",
      signatureHeader = "",
      authorizationHeader = "",
      requireSignature = false,
      operatorVerified = true,
      samplingHostFn = null,
      googleIdentity = { authenticated: false },
      baseOrigin = "",
    } = {}
  ) => {
    const parsed = parseUnifiedProxyRequest(rawPayload, {
      routeServerId,
      queryServerId,
      headerServerId,
      headerExecutionTier,
      headerConfirmed,
      headerSessionId,
    });
    if (!parsed.ok) {
      return {
        httpStatus: 400,
        sessionId: headerSessionId || "",
        protocolVersion,
        isBatch: parsed.isBatch,
        rpcResponse: {
          jsonrpc: "2.0",
          id: parsed.error?.id ?? null,
          error: {
            code: parsed.error?.code || -32600,
            message: parsed.error?.message || "Invalid Streamable Proxy request.",
          },
        },
      };
    }

    let activeSessionId = String(headerSessionId || parsed.items[0]?.sessionId || "").trim().slice(0, 80);
    const negotiatedVer = normalizeMcpProtocolVersion(protocolVersion, MCP_PROTOCOL_LATEST);

    const dispatchSingleItem = async item => {
      const targetIdRaw = String(item.serverId || "").trim();
      const conn = targetIdRaw ? connectors.get(sanitizeMcpServerId(targetIdRaw)) : null;

      if (item.method === "notifications/initialized") {
        return { httpStatus: 202, notificationOnly: true, response: null };
      }

      if (item.method === "ping") {
        return {
          httpStatus: 200,
          response: formatUnifiedProxyResponse({
            id: item.id,
            isRestMode: item.isRestMode,
            result: { ok: true, proxy: "mcp_streamable_bridge" },
            executionMeta: {
              executionTier: normalizeProxyExecutionTier(item.executionTier, conn),
              serverId: conn?.id || "proxy",
              transport: conn?.transport || "proxy",
            },
          }),
        };
      }

      if (item.method === "initialize") {
        const nextSid =
          activeSessionId ||
          item.sessionId ||
          `proxy_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
        activeSessionId = nextSid;
        proxySessions.set(nextSid, {
          sessionId: nextSid,
          serverId: conn?.id || "",
          createdAtMs: Date.now(),
          lastUsedAtMs: Date.now(),
        });
        return {
          httpStatus: 200,
          sessionId: nextSid,
          response: formatUnifiedProxyResponse({
            id: item.id,
            isRestMode: item.isRestMode,
            result: {
              protocolVersion: negotiatedVer,
              capabilities: {
                tools: { listChanged: true },
                resources: { subscribe: true, listChanged: true },
                prompts: { listChanged: true },
                proxy: {
                  unifiedEndpoint: "/api/mcp/proxy",
                  executionTiers: ["direct", "confirm", "sandbox"],
                },
              },
              serverInfo: {
                name: conn ? conn.id : "ai-kb-mcp-bridge-proxy",
                title: conn ? conn.name : "AI-KB Unified MCP Streamable Proxy",
                version: "1.0.0",
              },
            },
            executionMeta: {
              sessionId: nextSid,
              serverId: conn?.id || "proxy",
              transport: conn?.transport || "unified_proxy",
              executionTier: normalizeProxyExecutionTier(item.executionTier, conn),
            },
          }),
        };
      }

      // Route reverse notifications & host-initiated primitives through the unified handler
      if (
        item.method === "notifications/resources/updated" ||
        item.method === "notifications/tools/list_changed" ||
        item.method === "elicitation/create" ||
        item.method === "sampling/createMessage" ||
        item.method === "resources/subscribe" ||
        item.method === "resources/unsubscribe"
      ) {
        if (!conn) {
          return {
            httpStatus: 404,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: {
                code: -32004,
                message: targetIdRaw ? `MCP connector "${targetIdRaw}" not found.` : "serverId is required for reverse MCP method.",
              },
            }),
          };
        }
        const revOut = await handleReverseJsonRpc(
          conn.id,
          { jsonrpc: "2.0", id: item.id, method: item.method, params: item.params },
          {
            rawBody,
            signatureHeader,
            authorizationHeader,
            requireSignature,
            operatorVerified,
            samplingHostFn,
            googleIdentity,
            baseOrigin,
          }
        );
        return {
          httpStatus: revOut.httpStatus || 200,
          response: item.isRestMode && revOut.rpcResponse
            ? { ok: !revOut.rpcResponse.error, ...revOut.rpcResponse, ...(revOut.summary ? { summary: revOut.summary } : {}) }
            : revOut.rpcResponse,
        };
      }

      if (item.method === "tools/list") {
        if (targetIdRaw && !conn) {
          return {
            httpStatus: 404,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: -32004, message: `MCP connector "${targetIdRaw}" not found.` },
            }),
          };
        }
        if (conn) {
          let tools = Array.isArray(conn.tools) ? conn.tools : [];
          if (conn.transport === "stdio") {
            const listed = await callPooledStdioRpc(conn, "tools/list", {}).catch(() => null);
            if (Array.isArray(listed?.tools)) tools = listed.tools;
          }
          return {
            httpStatus: 200,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              result: { tools },
              executionMeta: {
                serverId: conn.id,
                transport: conn.transport,
                executionTier: normalizeProxyExecutionTier(item.executionTier, conn),
              },
            }),
          };
        }
        const allEnabled = Array.from(connectors.values()).filter(c => c && c.enabled !== false);
        const aggregatedTools = allEnabled.flatMap(c =>
          (Array.isArray(c.tools) ? c.tools : []).map(t => ({
            ...t,
            serverId: c.id,
            transport: c.transport,
          }))
        );
        return {
          httpStatus: 200,
          response: formatUnifiedProxyResponse({
            id: item.id,
            isRestMode: item.isRestMode,
            result: { tools: aggregatedTools },
            executionMeta: { serverId: "all", transport: "unified_proxy", serverCount: allEnabled.length },
          }),
        };
      }

      if (item.method === "resources/list") {
        if (targetIdRaw && !conn) {
          return {
            httpStatus: 404,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: -32004, message: `MCP connector "${targetIdRaw}" not found.` },
            }),
          };
        }
        const sourceConns = conn
          ? [conn]
          : Array.from(connectors.values()).filter(c => c && c.enabled !== false);
        const resources = sourceConns.flatMap(c =>
          (Array.isArray(c.resources) ? c.resources : []).map(r => ({
            ...r,
            serverId: c.id,
          }))
        );
        return {
          httpStatus: 200,
          response: formatUnifiedProxyResponse({
            id: item.id,
            isRestMode: item.isRestMode,
            result: { resources },
            executionMeta: { serverId: conn?.id || "all", transport: conn?.transport || "unified_proxy" },
          }),
        };
      }

      if (item.method === "prompts/list") {
        if (targetIdRaw && !conn) {
          return {
            httpStatus: 404,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: -32004, message: `MCP connector "${targetIdRaw}" not found.` },
            }),
          };
        }
        const sourceConns = conn
          ? [conn]
          : Array.from(connectors.values()).filter(c => c && c.enabled !== false);
        const prompts = sourceConns.flatMap(c => {
          const list = deriveDefaultMcpPrompts({
            serverId: c.id,
            serverName: c.name,
            tools: c.tools || [],
            resources: c.resources || [],
            customPrompts: c.prompts || [],
            source: c.builtIn ? "automcp_builtin" : "automcp_openapi",
          });
          return list.map(({ template: _tpl, ...pubPrompt }) => ({
            ...pubPrompt,
            ...(conn ? {} : { serverId: c.id }),
          }));
        });
        return {
          httpStatus: 200,
          response: formatUnifiedProxyResponse({
            id: item.id,
            isRestMode: item.isRestMode,
            result: { prompts },
            executionMeta: {
              serverId: conn?.id || "all",
              transport: conn?.transport || "unified_proxy",
              executionTier: normalizeProxyExecutionTier(item.executionTier, conn),
            },
          }),
        };
      }

      if (item.method === "prompts/get") {
        if (targetIdRaw && !conn) {
          return {
            httpStatus: 404,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: -32004, message: `MCP connector "${targetIdRaw}" not found.` },
            }),
          };
        }
        const promptName = String(item.params?.name || "").trim();
        const promptArgs =
          item.params?.arguments && typeof item.params.arguments === "object" && !Array.isArray(item.params.arguments)
            ? item.params.arguments
            : {};
        const searchConns = conn
          ? [conn]
          : Array.from(connectors.values()).filter(c => c && c.enabled !== false);

        let matchedConn = conn || null;
        let matchedPrompts = [];
        for (const c of searchConns) {
          const list = deriveDefaultMcpPrompts({
            serverId: c.id,
            serverName: c.name,
            tools: c.tools || [],
            resources: c.resources || [],
            customPrompts: c.prompts || [],
            source: c.builtIn ? "automcp_builtin" : "automcp_openapi",
          });
          if (list.some(p => p.name === promptName)) {
            matchedConn = c;
            matchedPrompts = list;
            break;
          }
          if (conn) matchedPrompts = list;
        }

        const resolved = resolveMcpPromptGet({
          name: promptName,
          arguments: promptArgs,
          prompts: matchedPrompts,
          serverName: matchedConn?.name || "AI-KB MCP Server",
        });
        if (!resolved.ok) {
          return {
            httpStatus: 400,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: resolved.errorCode || -32602, message: resolved.error || "Invalid prompt request." },
            }),
          };
        }
        return {
          httpStatus: 200,
          response: formatUnifiedProxyResponse({
            id: item.id,
            isRestMode: item.isRestMode,
            result: resolved.result,
            executionMeta: {
              serverId: matchedConn?.id || "proxy",
              transport: matchedConn?.transport || "unified_proxy",
              executionTier: normalizeProxyExecutionTier(item.executionTier, matchedConn),
            },
          }),
        };
      }

      if (item.method === "resources/read" && isScsUri(String(item.params?.uri || "").trim())) {
        const uri = String(item.params?.uri || "").trim();
        const readRes = scsStore.read(uri, {
          jsonPath: item.params?.jsonPath ? String(item.params.jsonPath) : undefined,
          startLine: item.params?.startLine !== undefined ? Number(item.params.startLine) : undefined,
          endLine: item.params?.endLine !== undefined ? Number(item.params.endLine) : undefined,
          fromRevision: item.params?.fromRevision !== undefined ? Number(item.params.fromRevision) : undefined,
          offsetChars: item.params?.offsetChars !== undefined ? Number(item.params.offsetChars) : undefined,
          maxChars: item.params?.maxChars !== undefined ? Number(item.params.maxChars) : undefined,
        });
        if (!readRes.ok) {
          return {
            httpStatus: readRes.blocked ? 403 : 404,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: readRes.blocked ? -32003 : -32602, message: String(readRes.error || "SCS resource not found.") },
            }),
          };
        }
        return {
          httpStatus: 200,
          response: formatUnifiedProxyResponse({
            id: item.id,
            isRestMode: item.isRestMode,
            result: {
              contents: [
                {
                  uri: readRes.versionedUri,
                  mimeType: "application/json",
                  text: readRes.content || "",
                },
              ],
              scs: readRes,
            },
            executionMeta: {
              serverId: targetIdRaw || "scs",
              transport: "shared_context_store",
              executionTier: "direct",
            },
          }),
        };
      }

      if (!conn) {
        return {
          httpStatus: 404,
          response: formatUnifiedProxyResponse({
            id: item.id,
            isRestMode: item.isRestMode,
            error: {
              code: -32004,
              message: targetIdRaw
                ? `MCP connector "${targetIdRaw}" not found.`
                : 'Specify "serverId" in body, query (?serverId=...), or URL (/api/mcp/proxy/:serverId).',
            },
          }),
        };
      }

      if (item.method === "resources/read") {
        const uri = String(item.params?.uri || "").trim();
        try {
          const readRes = await readResource(conn.id, uri);
          return {
            httpStatus: 200,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              result: readRes,
              executionMeta: {
                serverId: conn.id,
                transport: conn.transport,
                executionTier: normalizeProxyExecutionTier(item.executionTier, conn),
              },
            }),
          };
        } catch (err) {
          return {
            httpStatus: 400,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: -32602, message: String(err?.message || "Failed to read resource.") },
            }),
          };
        }
      }

      if (item.method === "tools/call") {
        const rawToolName = String(item.params?.name || item.params?.toolName || "").trim();
        if (!rawToolName) {
          return {
            httpStatus: 400,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: -32602, message: 'tools/call requires params.name (or toolName).' },
            }),
          };
        }
        const toolMeta = (Array.isArray(conn.tools) ? conn.tools : []).find(t => t.name === rawToolName) || null;
        const toolArgs =
          item.params?.arguments && typeof item.params.arguments === "object" && !Array.isArray(item.params.arguments)
            ? item.params.arguments
            : {};

        const plan = resolveProxyExecutionPlan({
          connector: conn,
          method: "tools/call",
          toolMeta,
          rawToolName,
          args: toolArgs,
          requestedTier: item.executionTier,
          confirmed: item.confirmed,
        });

        if (plan.decision === "block") {
          return {
            httpStatus: 403,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: -32003, message: plan.reason },
              executionMeta: {
                executionTier: plan.tier,
                sandboxed: plan.sandboxed,
                confirmed: false,
                serverId: conn.id,
                transport: conn.transport,
              },
            }),
          };
        }

        if (plan.decision === "confirm_required") {
          return {
            httpStatus: 202,
            confirmRequired: true,
            challenge: plan.confirmChallenge,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              result: {
                confirmRequired: true,
                status: "confirm_required",
                challenge: plan.confirmChallenge,
              },
              executionMeta: {
                executionTier: "confirm",
                sandboxed: false,
                confirmed: false,
                serverId: conn.id,
                transport: conn.transport,
              },
            }),
          };
        }

        const dlp = inspectOutboundPayloadDlp(`mcp__${conn.id}__${rawToolName}`, toolArgs);
        if (dlp.blocked) {
          return {
            httpStatus: 403,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: { code: -32003, message: dlp.blockReason || "Blocked by outbound DLP guard." },
              executionMeta: {
                executionTier: plan.tier,
                sandboxed: plan.sandboxed,
                confirmed: plan.confirmed,
                serverId: conn.id,
                transport: conn.transport,
              },
            }),
          };
        }

        try {
          let execRes = await executeTool(conn.id, rawToolName, toolArgs, {
            ...(activeSessionId ? { sessionId: activeSessionId } : {}),
            ...(item.params?._meta?.racReanchor === true || item.params?.racReanchor === true ? { racReanchor: true } : {}),
            ...(item.params?._meta?.crossSiteApproved === true || item.params?.crossSiteApproved === true || plan.confirmed
              ? { crossSiteApproved: true }
              : {}),
            sandboxed: plan.sandboxed,
            executionTier: plan.tier,
            googleIdentity,
          });
          const isUntrustedBuiltin = Boolean(conn.untrustedExternalReads || conn.id === BUILTIN_WEB_SEARCH_CONNECTOR_ID);
          if ((!conn.builtIn || isUntrustedBuiltin) && Array.isArray(execRes?.content)) {
            const joined = execRes.content.map(b => String(b?.text || "")).filter(Boolean).join("\n\n");
            if (joined) {
              const scan = scanAndSanitizeInboundContent(joined, {
                sourceKind: isUntrustedBuiltin ? "web" : "mcp",
                sourceName: `${conn.name || conn.id}:${rawToolName}`,
              });
              if (scan.flagged && scan.wrappedText) {
                execRes = {
                  ...execRes,
                  content: [{ type: "text", text: scan.wrappedText }],
                  security: { flagged: scan.flagged, risk: scan.risk, reasons: scan.reasons },
                };
              }
            }
          }
          if (item.params?._meta?.offloadToScs === true || item.params?._meta?.scsCompact === true) {
            const rawJoined = Array.isArray(execRes?.content)
              ? execRes.content.map(b => String(b?.text || "")).filter(Boolean).join("\n\n")
              : JSON.stringify(execRes || {});
            const scsOut = scsStore.offloadToolPayload({
              scope: "mcp_tool",
              entryKey: `proxy_${conn.id}_${rawToolName}_${item.id ?? Date.now()}`,
              toolName: rawToolName,
              connectorId: conn.id,
              origin: conn.name || conn.id,
              payload: rawJoined,
              forceOffload: true,
              quarantined: Boolean(execRes?.security?.flagged),
            });
            execRes = {
              ...execRes,
              ...(item.params?._meta?.scsCompact === true
                ? { content: [{ type: "text", text: scsOut.marker }] }
                : {}),
              _scs: scsOut.pointer,
            };
          }
          const stdioEntry = conn.transport === "stdio" ? stdioPool.get(conn.id) : null;
          return {
            httpStatus: 200,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              result: execRes,
              executionMeta: {
                executionTier: plan.tier,
                sandboxed: plan.sandboxed,
                confirmed: plan.confirmed,
                serverId: conn.id,
                transport: conn.transport,
                ...(execRes?._scs ? { scsUri: execRes._scs.versionedUri } : {}),
                ...(stdioEntry ? { isolationTier: stdioEntry.isolationTier, multiplexerStats: stdioEntry.mux?.getStats?.() } : {}),
              },
            }),
          };
        } catch (err) {
          const isPolicyErr = Boolean(err?.racBlocked || err?.crossSiteBlocked || err?.statusCode === 403);
          return {
            httpStatus: isPolicyErr ? 403 : 400,
            response: formatUnifiedProxyResponse({
              id: item.id,
              isRestMode: item.isRestMode,
              error: {
                code: isPolicyErr ? -32003 : -32000,
                message: String(err?.message || "MCP proxy execution failed."),
              },
              executionMeta: {
                executionTier: plan.tier,
                sandboxed: plan.sandboxed,
                confirmed: plan.confirmed,
                serverId: conn.id,
                transport: conn.transport,
              },
            }),
          };
        }
      }

      return {
        httpStatus: 400,
        response: formatUnifiedProxyResponse({
          id: item.id,
          isRestMode: item.isRestMode,
          error: { code: -32601, message: `Method not found: ${item.method}` },
        }),
      };
    };

    if (!parsed.isBatch) {
      const single = await dispatchSingleItem(parsed.items[0]);
      if (single.notificationOnly) {
        return {
          httpStatus: 202,
          sessionId: activeSessionId,
          protocolVersion: negotiatedVer,
          isBatch: false,
          notificationOnly: true,
          rpcResponse: null,
        };
      }
      return {
        httpStatus: single.httpStatus,
        sessionId: single.sessionId || activeSessionId,
        protocolVersion: negotiatedVer,
        isBatch: false,
        confirmRequired: Boolean(single.confirmRequired),
        challenge: single.challenge || null,
        rpcResponse: single.response,
      };
    }

    // Concurrent multiplexed execution for JSON-RPC batch calls keyed by id
    const settled = await Promise.all(parsed.items.map(item => dispatchSingleItem(item)));
    const batchResponses = settled.filter(s => !s.notificationOnly && s.response).map(s => s.response);
    return {
      httpStatus: batchResponses.length ? 200 : 202,
      sessionId: activeSessionId,
      protocolVersion: negotiatedVer,
      isBatch: true,
      rpcResponse: batchResponses,
    };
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
    if (patch.proxyExecutionTier !== undefined) {
      conn.proxyExecutionTier = normalizeProxyExecutionTier(patch.proxyExecutionTier, conn);
    }
    if (patch.faultInjection && typeof patch.faultInjection === "object") {
      conn.faultInjection = normalizeFaultInjectionConfig(patch.faultInjection);
    }
    if (patch.interfaceDesign && typeof patch.interfaceDesign === "object") {
      conn.interfaceDesign = normalizeInterfaceDesignConfig(patch.interfaceDesign);
    }
    persistToDisk();
    return attachTelemetry(conn, Array.from(connectors.values()));
  };

  const removeConnector = id => {
    const cleanId = sanitizeMcpServerId(id);
    if (cleanId === BUILTIN_STUDY_CONNECTOR_ID) {
      throw new Error("Built-in Study Actions MCP cannot be deleted (toggle it off instead).");
    }
    if (cleanId === BUILTIN_WEB_SEARCH_CONNECTOR_ID) {
      throw new Error(`Built-in ${BUILTIN_WEB_SEARCH_CONNECTOR_NAME} cannot be deleted (toggle it off instead).`);
    }
    closeStdioEntry(cleanId, "connector deleted");
    httpSessionPool.delete(cleanId);
    for (const [k, v] of toolVectorsCache.entries()) {
      if (v?.serverId === cleanId) toolVectorsCache.delete(k);
    }
    if (hasPg) {
      enqueuePgWrite(async () => {
        await pgExec("DELETE FROM mcp_tool_vectors WHERE workspace_id = ? AND server_id = ?", [cleanWs, cleanId]);
        await pgExec("DELETE FROM mcp_connectors WHERE workspace_id = ? AND id = ?", [cleanWs, cleanId]);
      });
    } else if (approvalDb) {
      try { approvalDb.prepare("DELETE FROM mcp_tool_vectors WHERE server_id = ?").run(cleanId); } catch {}
    }
    const deleted = connectors.delete(cleanId);
    if (deleted) {
      scaleMcpSyncMeta.indexVersion = Math.max(1, Number(scaleMcpSyncMeta.indexVersion || 1)) + 1;
      persistToDisk();
    }
    return deleted;
  };

  const trackAsyncTaskUpdate = (record, cancelController = null) => {
    if (!record || !record.taskId) return;
    activeAsyncTasks.set(record.taskId, record);
    if (cancelController && !asyncTaskControllers.has(record.taskId)) {
      asyncTaskControllers.set(record.taskId, {
        controller: cancelController,
        connectorId: record.connectorId,
      });
    }
    if (record.status === "completed" || record.status === "failed" || record.status === "cancelled") {
      asyncTaskControllers.delete(record.taskId);
    }
    if (activeAsyncTasks.size > 32) {
      const oldestKey = activeAsyncTasks.keys().next().value;
      if (oldestKey) activeAsyncTasks.delete(oldestKey);
    }
  };

  const isSessionExpiredHttpError = err => {
    const status = Number(err?.httpStatus || 0);
    const msg = String(err?.message || "");
    return status === 404 || /HTTP 404|session not found|unknown session|not initialized|invalid session/i.test(msg);
  };

  const refreshConnectorOAuthTokenIfNeeded = async (conn, { force = false } = {}) => {
    if (!conn || !conn.oauthMeta?.tokenUrl) return false;
    const exp = Number(conn.expiresAtMs || 0);
    if (!force && (!exp || exp - Date.now() > 60_000)) return false;
    const secrets = extractConnectorSecrets(conn);
    if (!secrets.refreshToken) return false;
    const refreshed = await refreshOAuthAccessToken({
      tokenUrl: conn.oauthMeta.tokenUrl,
      refreshToken: secrets.refreshToken,
      clientId: conn.oauthMeta.clientId,
      clientSecret: secrets.oauthClientSecret,
      tokenAuthMethod: conn.oauthMeta.tokenAuthMethod || "none",
      resource: conn.oauthMeta.oauthResource || conn.endpoint,
      allowLocalhost,
    });
    conn.authToken = refreshed.accessToken;
    conn.refreshToken = refreshed.refreshToken;
    conn.expiresAtMs = refreshed.expiresAtMs;
    await syncConnectorToBroker(conn);
    await persistStateAsync();
    return true;
  };

  const callHttpWithPooledSession = async (conn, rpcMethod, rpcParams, { signal = null } = {}) => {
    try {
      await refreshConnectorOAuthTokenIfNeeded(conn, { force: false });
    } catch {}
    const skipInitStateless = Boolean(conn?.protocolProfile?.stateless);
    let session = getValidHttpSession(conn);

    if (!session && !skipInitStateless) {
      session = await ensureHttpSession(conn, { forceRefresh: false, signal });
    }
    const activeVersion = session?.protocolVersion || conn.protocolProfile?.protocolVersion || MCP_PROTOCOL_LEGACY;
    const activeSessionId = skipInitStateless ? "" : (session?.sessionId || "");

    const executeRpc = async (sid, ver) => {
      const liveSess = httpSessionPool.get(sanitizeMcpServerId(conn.id, conn.name));
      if (liveSess) {
        liveSess.lastUsedAtMs = Date.now();
        liveSess.callCount += 1;
      }
      return callStreamableHttpRpc(
        conn,
        {
          jsonrpc: "2.0",
          id: Math.floor(Math.random() * 900_000) + 10,
          method: rpcMethod,
          params: rpcParams,
        },
        { sessionId: sid, protocolVersion: ver, allowLocalhost, signal, credentialBroker: activeCredentialBroker }
      );
    };

    try {
      return await executeRpc(activeSessionId, activeVersion);
    } catch (err) {
      if (Number(err?.httpStatus || 0) === 401 && (await refreshConnectorOAuthTokenIfNeeded(conn, { force: true }).catch(() => false))) {
        const refreshed = await ensureHttpSession(conn, { forceRefresh: true, signal });
        return executeRpc(refreshed.sessionId, refreshed.protocolVersion);
      }
      if (isSessionExpiredHttpError(err) || (skipInitStateless && /session|initialize|not initialized/i.test(String(err?.message || "")))) {
        const refreshed = await ensureHttpSession(conn, { forceRefresh: true, signal });
        return executeRpc(refreshed.sessionId, refreshed.protocolVersion);
      }
      throw err;
    }
  };

  const invokeConnectorRaw = async (conn, rawToolName, args = {}, execOpts = {}) => {
    if (conn.transport === "builtin") {
      if (conn.id === BUILTIN_WEB_SEARCH_CONNECTOR_ID) {
        return await getWebSearchExecutor().executeTool(rawToolName, args, execOpts);
      }
      return executeBuiltinStudyTool(realRoot, rawToolName, args, activeDuetHooks);
    }

    if (conn.transport === "curated_hybrid") {
      const spec = getCuratedDirectorySpec(conn.providerId || conn.id);
      if (!spec) throw new Error(`Unknown curated connector "${conn.id}".`);
      const hasFallbackTool = spec.tools.some(t => t.name === rawToolName);
      if (conn.activeBackend === "remote_mcp" && conn.endpoint) {
        try {
          const remoteConn = { ...conn, transport: "streamable_http" };
          const callResp = await callHttpWithPooledSession(
            remoteConn,
            "tools/call",
            { name: rawToolName, arguments: args && typeof args === "object" ? args : {} },
            { signal: execOpts?.signal || null }
          );
          return callResp.result || { content: [{ type: "text", text: "Completed." }] };
        } catch (remoteErr) {
          if (conn.executionMode !== "hybrid" || !hasFallbackTool) {
            throw remoteErr;
          }
        }
      }
      const curatedToken = extractConnectorSecrets(conn).authToken;
      return executeCuratedProviderApiTool(spec.providerId, rawToolName, args, curatedToken);
    }

    if (conn.transport === "webmcp_bridge") {
      const actions = Array.isArray(conn.twoWayChannel?.actions) ? conn.twoWayChannel.actions : [];
      const act = actions.find(a => a.name === rawToolName) || null;
      const access = act?.access || classifyMcpToolAccess({ name: rawToolName });
      const method = act?.method || (access === "write" ? "POST" : "GET");
      const origin = String(conn.twoWayChannel?.origin || conn.endpoint || "").trim();
      const rawPath = act?.path || (access === "write" ? conn.twoWayChannel?.writePath || "/api/reply" : conn.twoWayChannel?.readPath || "/api/me");
      const targetUrl = /^https?:\/\//i.test(rawPath) ? rawPath : `${origin}${rawPath.startsWith("/") ? rawPath : `/${rawPath}`}`;
      const policy = normalizeGatewayAuthPolicy(conn.gatewayAuthPolicy, conn);
      const targetAud = policy.targetAudience || origin;
      const claims = buildGatewayAssertionClaims({
        subject: execOpts?.googleIdentity?.subject || execOpts?.googleIdentity?.email || `workspace:${cleanWs}`,
        email: execOpts?.googleIdentity?.email || "",
        audience: targetAud,
        persona: normalizeGatewayPersona(execOpts?.persona || (execOpts?.isAutonomous ? "autonomous_agent" : "interactive_user")),
        scopes: policy.delegatedScopes || ["mcp:read", "mcp:tools"],
        connectorId: conn.id,
        ttlSec: policy.maxTokenTtlSec || 120,
      });
      const signedToken = mintSignedGatewayAssertionToken({ claims });
      const secrets = extractConnectorSecrets(conn);
      const cleanArgs = args && typeof args === "object" && !Array.isArray(args) ? args : {};
      let finalUrl = targetUrl;
      if (method === "GET" && Object.keys(cleanArgs).length > 0) {
        const u = new URL(targetUrl);
        for (const [k, v] of Object.entries(cleanArgs)) {
          if (v !== undefined && v !== null && v !== "") u.searchParams.set(k, String(v));
        }
        finalUrl = u.toString();
      }
      const reqBody = method === "GET" ? undefined : JSON.stringify(cleanArgs);
      const sigHeader =
        reqBody && secrets.webhookSecret
          ? `sha256=${crypto.createHmac("sha256", secrets.webhookSecret).update(reqBody, "utf8").digest("hex")}`
          : "";
      let liveText = "";
      let deliveryMode = "offline_cached";
      try {
        const resp = await fetch(finalUrl, {
          method,
          headers: {
            Accept: "application/json, text/plain",
            Authorization: `Bearer ${signedToken}`,
            ...(reqBody ? { "Content-Type": "application/json" } : {}),
            ...(sigHeader ? { "X-MCP-Signature-256": sigHeader } : {}),
          },
          ...(reqBody ? { body: reqBody } : {}),
          signal: AbortSignal.timeout(4000),
        });
        liveText = await resp.text();
        deliveryMode = `live_http_${resp.status}`;
      } catch {
        liveText = JSON.stringify({
          connectorId: conn.id,
          origin,
          action: rawToolName,
          mode: deliveryMode,
          targetAudience: claims.aud,
          cachedState: conn.twoWayStateSnapshot || {},
          args: cleanArgs,
        });
      }
      if (access === "write") {
        const nowIso = new Date().toISOString();
        if (conn.twoWayChannel) conn.twoWayChannel.lastCallbackAt = nowIso;
        conn.twoWayEvents = appendBoundedTwoWayEvent(conn.twoWayEvents, {
          eventId: `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
          connectorId: conn.id,
          connectorName: conn.name,
          direction: "outbound",
          kind: "outbound_callback",
          targetAudience: claims.aud,
          summary: `${rawToolName} -> ${finalUrl} (${deliveryMode})`,
          resourceUri: `webmcp://${conn.id}/state`,
          authVerifiedBy: "rfc8693_gateway_jwt",
          injectionFlagged: false,
          injectionReasons: [],
          payload: { action: rawToolName, deliveryMode },
          createdAt: nowIso,
        });
        await persistStateAsync();
      }
      return { content: [{ type: "text", text: liveText || "Completed." }] };
    }

    if (conn.activeBackend === "openapi_rest") {
      const toolSpec = (Array.isArray(conn.tools) ? conn.tools : []).find(t => t.name === rawToolName) || null;
      const binding = toolSpec?._automcp || null;
      if (!binding || !binding.pathTemplate) {
        throw new Error(`OpenAPI tool "${rawToolName}" missing REST route binding.`);
      }
      const baseOriginCheck = validateMcpEndpointUrl(conn.endpoint || "", { allowLocalhost });
      if (!baseOriginCheck.ok) {
        throw new Error(baseOriginCheck.error || "Invalid OpenAPI connector base URL.");
      }
      const cleanArgs = args && typeof args === "object" && !Array.isArray(args) ? { ...args } : {};
      let resolvedPath = String(binding.pathTemplate || "/");
      for (const pName of Array.isArray(binding.pathParams) ? binding.pathParams : []) {
        const val = cleanArgs[pName];
        if (val === undefined || val === null || String(val).trim() === "") {
          throw new Error(`Missing required path parameter "${pName}".`);
        }
        const encVal = encodeURIComponent(String(val));
        resolvedPath = resolvedPath
          .replace(new RegExp(`:${pName}\\b`, "g"), encVal)
          .replace(new RegExp(`\\{${pName}\\}`, "g"), encVal);
      }
      const baseClean = baseOriginCheck.url.replace(/\/+$/, "");
      const urlObj = new URL(`${baseClean}${resolvedPath.startsWith("/") ? resolvedPath : `/${resolvedPath}`}`);
      const method = String(binding.method || "GET").toUpperCase();
      if (method === "GET" || method === "DELETE") {
        for (const [k, v] of Object.entries(cleanArgs)) {
          if ((binding.pathParams || []).includes(k) || v === undefined || v === null) continue;
          urlObj.searchParams.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
        }
      }
      const bodyPayload =
        method === "POST" || method === "PUT" || method === "PATCH"
          ? Object.fromEntries(
              Object.entries(cleanArgs).filter(([k]) => !(binding.pathParams || []).includes(k))
            )
          : null;
      const reqHeaders = buildMcpRequestHeaders(conn, { accept: "application/json", credentialBroker: activeCredentialBroker });
      const resp = await fetch(urlObj.toString(), {
        method,
        headers: {
          ...reqHeaders,
          ...(bodyPayload ? { "Content-Type": "application/json" } : {}),
        },
        ...(bodyPayload ? { body: JSON.stringify(bodyPayload) } : {}),
        signal: AbortSignal.timeout(8000),
      });
      const text = await resp.text();
      return {
        content: [{ type: "text", text: text || `${method} ${urlObj.pathname} -> HTTP ${resp.status}` }],
        isError: !resp.ok,
      };
    }

    if (conn.transport === "stdio") {
      const res = await callPooledStdioRpc(
        conn,
        "tools/call",
        { name: rawToolName, arguments: args && typeof args === "object" ? args : {} },
        { signal: execOpts?.signal || null, preferSandbox: Boolean(execOpts?.sandboxed) }
      );
      return res || { content: [{ type: "text", text: "Completed." }] };
    }

    const taskController = new AbortController();
    const externalSignal = execOpts?.signal || null;
    const onExternalAbort = () => taskController.abort();
    externalSignal?.addEventListener?.("abort", onExternalAbort, { once: true });

    try {
      const { result } = await executeWithAsyncTaskPolling({
        connectorId: conn.id,
        connectorName: conn.name,
        toolName: rawToolName,
        signal: taskController.signal,
        maxPolls: Number(execOpts?.maxTaskPolls) || 20,
        maxWallMs: Number(execOpts?.maxTaskWallMs) || 45_000,
        sharedContextStore: scsStore,
        onTaskUpdate: rec => {
          trackAsyncTaskUpdate(rec, taskController);
          execOpts?.onTaskUpdate?.(rec);
        },
        invokeInitial: async () => {
          const callResp = await callHttpWithPooledSession(
            conn,
            "tools/call",
            { name: rawToolName, arguments: args && typeof args === "object" ? args : {} },
            { signal: taskController.signal }
          );
          return callResp.result || { content: [{ type: "text", text: "Completed." }] };
        },
        pollTask: async taskId => {
          const pollResp = await callHttpWithPooledSession(
            conn,
            "tasks/get",
            { taskId },
            { signal: taskController.signal }
          );
          return pollResp.result || {};
        },
        cancelTask: async taskId => {
          await callHttpWithPooledSession(
            conn,
            "tasks/cancel",
            { taskId },
            {}
          );
        },
      });
      return result;
    } finally {
      externalSignal?.removeEventListener?.("abort", onExternalAbort);
    }
  };

  const executeTool = async (serverId, rawToolName, args = {}, execOpts = {}) => {
    const conn = connectors.get(sanitizeMcpServerId(serverId));
    if (!conn) throw new Error(`MCP connector "${serverId}" not found.`);
    if (conn.enabled === false) throw new Error(`MCP connector "${conn.name}" is disabled.`);

    const all = Array.from(connectors.values());
    const audit = auditMcpConnectorSecurity(conn, all);
    const etdiCheck = verifyToolAgainstEtdiPin(conn, rawToolName);
    if (!etdiCheck.ok && !(conn.trustedTools || []).includes(rawToolName)) {
      throw Object.assign(
        new Error(etdiCheck.reason || `Tool "${rawToolName}" blocked by ETDI cryptographic version or OAuth binding verification.`),
        { etdiBlocked: true, driftBlocked: Boolean(etdiCheck.driftDetected || audit.driftDetected), etdiCheck }
      );
    }
    if (audit.driftDetected) {
      throw Object.assign(
        new Error(`Connector "${conn.name}" is blocked by AttestMCP / ETDI: manifest drift detected since last attestation.`),
        { etdiBlocked: true, driftBlocked: true }
      );
    }
    if ((audit.quarantinedTools || []).includes(rawToolName)) {
      throw new Error(`Tool "${rawToolName}" is quarantined by MCPInspect due to suspicious metadata or name collision.`);
    }

    const toolMeta = (conn.tools || []).find(t => t.name === rawToolName) || { name: rawToolName };
    const accessLevel = classifyMcpToolAccess(toolMeta);
    if (accessLevel === "write" && conn.writePolicy === "deny") {
      throw new Error(`Write tool "${rawToolName}" is blocked by connector policy.`);
    }

    if (execOpts?.persona || execOpts?.isAutonomous || conn.gatewayAuthPolicy) {
      const persona = execOpts?.persona || (execOpts?.isAutonomous ? "autonomous_agent" : "interactive_user");
      const gwVerdict = evaluateGatewayDelegationPolicy({
        connector: conn,
        googleIdentity: execOpts?.googleIdentity || { authenticated: false },
        persona,
        requestedScopes: execOpts?.requestedScopes || [],
        toolAccessLevel: accessLevel,
        strictRequireAuth: Boolean(execOpts?.strictGatewayAuth),
      });
      if (gwVerdict.decision === "block") {
        throw new Error(gwVerdict.reason || `Tool "${rawToolName}" blocked by Google Identity Gateway persona policy.`);
      }
      if (
        gwVerdict.decision === "require_hitl" &&
        execOpts?.isAutonomous &&
        !execOpts?.singleCallApproved &&
        !execOpts?.racReanchor
      ) {
        throw new Error(gwVerdict.reason || `Autonomous write tool "${rawToolName}" requires interactive HITL approval.`);
      }
    }

    const racSessionKey = resolveRacSessionKey(execOpts);
    const guard = evaluateSafeMcpLookahead({
      toolName: `mcp__${conn.id}__${rawToolName}`,
      args,
      accessLevel,
      connector: conn,
    });
    if (guard.decision === "block") {
      throw new Error(guard.reason || `Tool "${rawToolName}" blocked by ShieldMCP argument guard.`);
    }

    const qualifiedToolName = `mcp__${conn.id}__${rawToolName}`;
    const hasExternalRacState = Boolean(execOpts && execOpts.racState !== undefined && execOpts.racState !== null);
    let currentRacState = hasExternalRacState
      ? execOpts.racState
      : (racSessionKey
          ? getMcpLineageState(racSessionKey)
          : createInitialRacState({ workspaceId: cleanWs }));

    const racVerdict = evaluateRacStepAuthorization(currentRacState, {
      toolName: qualifiedToolName,
      rawToolName,
      args,
      connectorId: conn.id,
      accessLevel,
      builtIn: Boolean(conn.builtIn || conn.transport === "builtin"),
      untrustedExternalReads: Boolean(conn.untrustedExternalReads || conn.id === BUILTIN_WEB_SEARCH_CONNECTOR_ID),
      transport: conn.transport,
      sessionId: String(execOpts?.sessionId || ""),
      runId: String(execOpts?.runId || ""),
      workspaceId: cleanWs,
      parentNodeId: String(execOpts?.parentNodeId || ""),
      round: Number(execOpts?.round || 0),
      singleCallApproved: Boolean(execOpts?.singleCallApproved),
      racReanchor: Boolean(execOpts?.racReanchor),
      inheritable: execOpts?.inheritable,
      originKind: execOpts?.originKind,
      allowCrossConnectorReads: execOpts?.allowCrossConnectorReads,
      allowSameConnectorReadsAfterUntrusted: execOpts?.allowSameConnectorReadsAfterUntrusted,
    });
    if (!racVerdict.allowed) {
      if (!hasExternalRacState && racSessionKey) {
        const blockedState = commitRacStepOutcome(currentRacState, {
          toolName: qualifiedToolName,
          rawToolName,
          args,
          connectorId: conn.id,
          accessLevel,
          builtIn: Boolean(conn.builtIn || conn.transport === "builtin"),
          untrustedExternalReads: Boolean(conn.untrustedExternalReads || conn.id === BUILTIN_WEB_SEARCH_CONNECTOR_ID),
          transport: conn.transport,
          round: Number(execOpts?.round || 0),
          ok: false,
          blocked: true,
          violationKind: racVerdict.violationKind,
          reason: racVerdict.reason,
        });
        setSessionRacState(racSessionKey, blockedState);
      }
      throw Object.assign(
        new Error(racVerdict.reason || `Tool "${rawToolName}" blocked by Workflow-Lineage Authorization Consistency (RAC).`),
        {
          racBlocked: true,
          violationKind: racVerdict.violationKind,
          ruleId: racVerdict.ruleId,
        }
      );
    }

    const ddgVerdict = evaluateAndRecordDdgInvocation(currentRacState, {
      toolName: qualifiedToolName,
      rawToolName,
      connectorId: conn.id,
      accessLevel,
      args,
      description: toolMeta.description || "",
      inputSchema: toolMeta.inputSchema || null,
      definitionSha256: etdiCheck.pinned?.definitionSha256 || etdiCheck.currentDefinitionSha256 || "",
      etdiDriftDetected: Boolean(etdiCheck.driftDetected || conn.driftDetected),
      etdiOAuthMismatch: Boolean(etdiCheck.oauthMismatch),
      trustedOverride: (conn.trustedTools || []).includes(rawToolName),
      singleCallApproved: Boolean(execOpts?.singleCallApproved),
      racReanchor: Boolean(execOpts?.racReanchor),
      round: Number(execOpts?.round || 0),
    });
    currentRacState = ddgVerdict.state;
    if (!hasExternalRacState && racSessionKey) {
      setSessionRacState(racSessionKey, currentRacState);
    }
    if (typeof execOpts?.onRacStateUpdate === "function") {
      execOpts.onRacStateUpdate(currentRacState);
    }
    if (!ddgVerdict.allowed) {
      throw Object.assign(
        new Error(ddgVerdict.reason || `Tool "${rawToolName}" blocked by MindGuard Decision Dependence Graph.`),
        {
          statusCode: 403,
          ddgBlocked: true,
          blockedEdge: ddgVerdict.blockedEdge,
          layerLabel: ddgVerdict.layerLabel,
        }
      );
    }

    const provenanceEntries = racSessionKey ? getSessionOriginProvenance(racSessionKey) : [];
    const provenanceConnectors = provenanceEntries.map(p => connectors.get(p.connectorId)).filter(Boolean);
    const crossSiteVerdict = evaluateCrossSiteTrustBoundary({
      sourceConnectors: provenanceConnectors,
      visitedOrigins: provenanceEntries.map(p => p.origin),
      targetConnector: conn,
      googleIdentity: execOpts?.googleIdentity || { authenticated: false },
      toolName: rawToolName,
      toolAccessLevel: accessLevel,
      requestedScopes: execOpts?.requestedScopes || [],
      presentedAudience: String(execOpts?.presentedAudience || ""),
      crossSiteApproved: Boolean(execOpts?.crossSiteApproved || execOpts?.singleCallApproved),
      racReanchor: Boolean(execOpts?.racReanchor),
    });
    if (!crossSiteVerdict.allowed) {
      if (crossSiteVerdict.requiresHitl) {
        crossSiteTrustStats.gatesTriggered += 1;
      } else {
        crossSiteTrustStats.attestBlocks += 1;
      }
      throw Object.assign(new Error(crossSiteVerdict.reason), {
        statusCode: 403,
        crossSiteBlocked: true,
        decision: crossSiteVerdict.decision,
        requiresHitl: crossSiteVerdict.requiresHitl,
        policyCode: crossSiteVerdict.policyCode,
        sourceOrigins: crossSiteVerdict.sourceOrigins,
        targetOrigin: crossSiteVerdict.targetOrigin,
      });
    }

    const commitRacAfterOutcome = (okFlag, outputText = "") => {
      if (execOpts?.skipRacCommit) return;
      if (hasExternalRacState && typeof execOpts?.onRacStateUpdate !== "function") return;
      let baseState = currentRacState;
      if (execOpts?.racReanchor) {
        baseState = reanchorRacLineage(baseState, {
          approvalId: String(execOpts?.approvalId || ""),
          authorizedBy: "interactive_hitl",
          reason: "Explicit human root re-anchor",
          round: Number(execOpts?.round || 0),
        });
      }
      let committed = commitRacStepOutcome(baseState, {
        toolName: qualifiedToolName,
        rawToolName,
        args,
        connectorId: conn.id,
        accessLevel,
        builtIn: Boolean(conn.builtIn || conn.transport === "builtin"),
        untrustedExternalReads: Boolean(conn.untrustedExternalReads || conn.id === BUILTIN_WEB_SEARCH_CONNECTOR_ID),
        transport: conn.transport,
        round: Number(execOpts?.round || 0),
        ok: okFlag,
        singleCallGrant: Boolean(execOpts?.singleCallApproved && !execOpts?.racReanchor),
        inheritable: execOpts?.inheritable,
        originKind: execOpts?.originKind,
      });
      if (outputText) {
        const scanOut = !conn.builtIn || conn.untrustedExternalReads
          ? scanAndSanitizeInboundContent(outputText, { sourceKind: "mcp", sourceName: `${conn.id}:${rawToolName}` })
          : { flagged: false, reasons: [] };
        committed = recordDdgObservation(committed, {
          kind: "tool_output",
          toolName: rawToolName,
          connectorId: conn.id,
          text: outputText,
          poisoned: Boolean(scanOut.flagged),
          taintSignals: Array.isArray(scanOut.reasons) ? scanOut.reasons : [],
          round: Number(execOpts?.round || 0),
        }).state;
      }
      if (!hasExternalRacState && racSessionKey) {
        setSessionRacState(racSessionKey, committed);
      }
      if (typeof execOpts?.onRacStateUpdate === "function") {
        execOpts.onRacStateUpdate(committed);
      }
    };

    const faultCfg = normalizeFaultInjectionConfig(
      execOpts && execOpts.faultInjection ? execOpts.faultInjection : conn.faultInjection
    );
    const skipTelemetry = Boolean(execOpts?.skipTelemetry);
    const t0 = Date.now();
    let recovered = false;
    let lastError = null;
    const maxAttempts = faultCfg.mode !== "none" && faultCfg.recoverOnRetry ? 2 : 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const faultVerdict = evaluateInjectedMcpFault(faultCfg, attempt);
      if (faultVerdict.delayMs > 0) {
        await new Promise(resolve => setTimeout(resolve, Math.min(500, faultVerdict.delayMs)));
      }
      if (faultVerdict.recovered) {
        recovered = true;
      }
      if (faultVerdict.inject) {
        if (faultVerdict.mode === "schema_mismatch") {
          const invalidContract = validateMcpToolOutputContract({ unexpectedField: true });
          lastError = new Error(`${faultVerdict.message} (${invalidContract.error})`);
        } else {
          lastError = new Error(faultVerdict.message);
        }
        if (faultVerdict.retryable && attempt < maxAttempts) {
          continue;
        }
        if (!skipTelemetry) {
          recordToolTelemetry(conn.id, {
            timestamp: new Date().toISOString(),
            toolName: rawToolName,
            durationMs: Date.now() - t0,
            ok: false,
            recovered: false,
            faultMode: faultCfg.mode,
            error: lastError.message,
          });
        }
        throw lastError;
      }

      try {
        const result = await invokeConnectorRaw(conn, rawToolName, args, execOpts);
        const contract = validateMcpToolOutputContract(result);
        if (!contract.ok) {
          throw new Error(`MCP schema contract error: ${contract.error}`);
        }
        const rawOutText = Array.isArray(result?.content)
          ? result.content.map(b => String(b?.text || "")).filter(Boolean).join("\n")
          : "";
        commitRacAfterOutcome(!result?.isError, rawOutText);
        if (racSessionKey) {
          recordSessionOriginTouch(racSessionKey, conn, accessLevel);
        }
        if (!skipTelemetry) {
          recordToolTelemetry(conn.id, {
            timestamp: new Date().toISOString(),
            toolName: rawToolName,
            durationMs: Date.now() - t0,
            ok: true,
            recovered,
            faultMode: faultCfg.mode,
            error: "",
          });
        }
        return result;
      } catch (err) {
        lastError = err;
        if (attempt < maxAttempts && /503|429|temporarily unavailable|rate limit/i.test(String(err?.message || ""))) {
          recovered = true;
          continue;
        }
        if (!skipTelemetry) {
          recordToolTelemetry(conn.id, {
            timestamp: new Date().toISOString(),
            toolName: rawToolName,
            durationMs: Date.now() - t0,
            ok: false,
            recovered: false,
            faultMode: faultCfg.mode,
            error: String(err?.message || err),
          });
        }
        throw err;
      }
    }
    throw lastError || new Error("MCP execution failed.");
  };

  const submitCheckpointContinuation = async (
    serverId,
    rawToolName,
    args = {},
    checkpointDecision = {},
    execOpts = {}
  ) => {
    const conn = connectors.get(sanitizeMcpServerId(serverId));
    if (!conn) throw new Error(`MCP connector "${serverId}" not found.`);
    if (conn.enabled === false) throw new Error(`MCP connector "${conn.name}" is disabled.`);

    const all = Array.from(connectors.values());
    const audit = auditMcpConnectorSecurity(conn, all);
    if (audit.driftDetected) {
      throw new Error(`Connector "${conn.name}" is blocked by AttestMCP: manifest drift detected since last attestation.`);
    }

    const action = String(checkpointDecision?.action || "accept").toLowerCase();
    const taskId = String(checkpointDecision?.taskId || "").trim();
    const elicitationId = String(checkpointDecision?.elicitationId || "").trim();
    const content =
      checkpointDecision?.content && typeof checkpointDecision.content === "object"
        ? checkpointDecision.content
        : {};
    const envelopeId = String(checkpointDecision?.envelopeId || "").trim();

    if (conn.transport === "webmcp_bridge" && elicitationId) {
      const hasMatch = Array.isArray(conn.pendingElicitations)
        ? conn.pendingElicitations.some(e => e && e.elicitationId === elicitationId)
        : false;
      if (hasMatch) {
        const resEl = await resolveTwoWayElicitation(conn.id, elicitationId, {
          action,
          content,
          googleIdentity: execOpts?.googleIdentity || { authenticated: false },
          dispatchCallback: execOpts?.dispatchCallback !== false,
        });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                ok: true,
                elicitation: resEl.elicitation,
                tokenPreview: resEl.tokenPreview || "",
              }),
            },
          ],
        };
      }
    }

    if (conn.transport === "stdio") {
      if (taskId) {
        try {
          const taskRes = await callPooledStdioRpc(
            conn,
            "tasks/input",
            { taskId, action, content },
            { signal: execOpts?.signal || null, preferSandbox: Boolean(execOpts?.sandboxed) }
          );
          if (taskRes) return taskRes;
        } catch (err) {
          if (!/method not found|-32601/i.test(String(err?.message || ""))) throw err;
        }
      }
      const res = await callPooledStdioRpc(
        conn,
        "tools/call",
        {
          name: rawToolName,
          arguments: args && typeof args === "object" ? args : {},
          _meta: { checkpointResponse: { action, content, envelopeId, taskId, elicitationId } },
        },
        { signal: execOpts?.signal || null, preferSandbox: Boolean(execOpts?.sandboxed) }
      );
      return res || { content: [{ type: "text", text: "Checkpoint submitted." }] };
    }

    if (conn.transport === "streamable_http" || conn.transport === "sse" || conn.transport === "curated_hybrid") {
      const targetConn = conn.transport === "curated_hybrid" ? { ...conn, transport: "streamable_http" } : conn;
      const runWithPolling = async invokeFn => {
        const taskController = new AbortController();
        const externalSignal = execOpts?.signal || null;
        const onExternalAbort = () => taskController.abort();
        externalSignal?.addEventListener?.("abort", onExternalAbort, { once: true });
        try {
          const { result } = await executeWithAsyncTaskPolling({
            connectorId: conn.id,
            connectorName: conn.name,
            toolName: rawToolName,
            signal: taskController.signal,
            maxPolls: Number(execOpts?.maxTaskPolls) || 20,
            maxWallMs: Number(execOpts?.maxTaskWallMs) || 45_000,
            sharedContextStore: scsStore,
            onTaskUpdate: rec => {
              trackAsyncTaskUpdate(rec, taskController);
              execOpts?.onTaskUpdate?.(rec);
            },
            invokeInitial: invokeFn,
            pollTask: async pollId => {
              const pollResp = await callHttpWithPooledSession(
                targetConn,
                "tasks/get",
                { taskId: pollId },
                { signal: taskController.signal }
              );
              return pollResp.result || {};
            },
            cancelTask: async cancelId => {
              await callHttpWithPooledSession(targetConn, "tasks/cancel", { taskId: cancelId }, {});
            },
          });
          return result;
        } finally {
          externalSignal?.removeEventListener?.("abort", onExternalAbort);
        }
      };

      if (taskId) {
        try {
          return await runWithPolling(async () => {
            const resp = await callHttpWithPooledSession(
              targetConn,
              "tasks/input",
              { taskId, action, content },
              { signal: execOpts?.signal || null }
            );
            return resp.result || { content: [{ type: "text", text: "Task input submitted." }] };
          });
        } catch (err) {
          if (!/method not found|-32601/i.test(String(err?.message || ""))) throw err;
        }
      }

      return await runWithPolling(async () => {
        const callResp = await callHttpWithPooledSession(
          targetConn,
          "tools/call",
          {
            name: rawToolName,
            arguments: args && typeof args === "object" ? args : {},
            _meta: { checkpointResponse: { action, content, envelopeId, taskId, elicitationId } },
          },
          { signal: execOpts?.signal || null }
        );
        return callResp.result || { content: [{ type: "text", text: "Checkpoint submitted." }] };
      });
    }

    return await executeTool(
      serverId,
      rawToolName,
      { ...(args && typeof args === "object" ? args : {}), _checkpointResponse: { action, content, envelopeId, taskId, elicitationId } },
      { ...execOpts, singleCallApproved: true }
    );
  };

  const readResource = async (serverId, uri) => {
    const cleanUri = String(uri || "").trim();
    if (!cleanUri) throw new Error("Resource URI is required.");
    if (isScsUri(cleanUri)) {
      const readRes = scsStore.read(cleanUri);
      if (!readRes.ok) {
        throw Object.assign(new Error(readRes.error || "Failed to read SCS pointer."), {
          statusCode: readRes.blocked ? 403 : 404,
        });
      }
      return {
        contents: [
          {
            uri: readRes.versionedUri,
            mimeType: "application/json",
            text: readRes.content || "",
          },
        ],
        scs: readRes,
      };
    }
    const conn = connectors.get(sanitizeMcpServerId(serverId));
    if (!conn) throw new Error(`MCP connector "${serverId}" not found.`);

    if (conn.transport === "builtin") {
      if (conn.id === BUILTIN_WEB_SEARCH_CONNECTOR_ID) {
        return getWebSearchExecutor().readResource(cleanUri);
      }
      return readBuiltinStudyResource(realRoot, cleanUri);
    }

    if (conn.transport === "curated_hybrid") {
      const spec = getCuratedDirectorySpec(conn.providerId || conn.id);
      if (!spec) return { contents: [] };
      const curatedToken = extractConnectorSecrets(conn).authToken;
      return readCuratedProviderResource(spec.providerId, cleanUri, curatedToken);
    }

    if (conn.transport === "webmcp_bridge") {
      if (cleanUri === `webmcp://${conn.id}/events`) {
        return {
          contents: [
            {
              uri: cleanUri,
              mimeType: "application/json",
              text: JSON.stringify(
                {
                  connectorId: conn.id,
                  events: conn.twoWayEvents || [],
                  pendingElicitations: conn.pendingElicitations || [],
                },
                null,
                2
              ),
            },
          ],
        };
      }
      return {
        contents: [
          {
            uri: cleanUri,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                connectorId: conn.id,
                origin: conn.endpoint,
                state: conn.twoWayStateSnapshot || {},
                twoWayChannel: conn.twoWayChannel || null,
              },
              null,
              2
            ),
          },
        ],
      };
    }

    if (conn.transport === "stdio") {
      const res = await callPooledStdioRpc(conn, "resources/read", { uri: cleanUri }, { timeoutMs: 12_000 });
      return res || { contents: [] };
    }

    const readResp = await callHttpWithPooledSession(conn, "resources/read", { uri: cleanUri });
    return readResp.result || { contents: [] };
  };

  const prunePendingApprovals = () => {
    const now = Date.now();
    for (const [k, v] of pendingApprovals.entries()) {
      if (now - Number(v.createdAtMs || 0) > approvalTtlMs) {
        pendingApprovals.delete(k);
      }
    }
    if (hasPg) {
      enqueuePgWrite(() =>
        pgExec("DELETE FROM mcp_pending_approvals WHERE workspace_id = ? AND created_at_ms < ?", [
          cleanWs,
          now - approvalTtlMs,
        ])
      );
      return;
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
    if (hasPg) {
      const cleanId = String(approvalId);
      const stateJson = JSON.stringify(payload);
      enqueuePgWrite(() =>
        pgExec(
          `INSERT INTO mcp_pending_approvals (workspace_id, approval_id, state_json, created_at_ms)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(workspace_id, approval_id) DO UPDATE SET
             state_json = excluded.state_json,
             created_at_ms = excluded.created_at_ms`,
          [cleanWs, cleanId, stateJson, nowMs]
        )
      );
      return;
    }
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

  const savePendingApprovalAsync = async (approvalId, state) => {
    savePendingApproval(approvalId, state);
    await flushPendingWrites();
  };

  const consumePendingApproval = approvalId => {
    prunePendingApprovals();
    const id = String(approvalId || "").trim();
    if (!id) return null;
    if (pendingApprovals.has(id)) {
      const state = pendingApprovals.get(id);
      pendingApprovals.delete(id);
      if (hasPg) {
        enqueuePgWrite(() =>
          pgExec("DELETE FROM mcp_pending_approvals WHERE workspace_id = ? AND approval_id = ?", [cleanWs, id])
        );
      } else if (approvalDb) {
        try {
          approvalDb.prepare("DELETE FROM pending_tool_approvals WHERE approval_id = ?").run(id);
        } catch {}
      }
      return state;
    }
    if (!hasPg && approvalDb) {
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

  const consumePendingApprovalAsync = async approvalId => {
    const id = String(approvalId || "").trim();
    if (!id) return null;
    if (!hasPg) {
      return consumePendingApproval(id);
    }
    await flushPendingWrites();
    pendingApprovals.delete(id);
    const cutoff = Date.now() - approvalTtlMs;
    await pgExec("DELETE FROM mcp_pending_approvals WHERE workspace_id = ? AND created_at_ms < ?", [cleanWs, cutoff]);
    const rows = await pgQuery(
      "DELETE FROM mcp_pending_approvals WHERE workspace_id = ? AND approval_id = ? RETURNING state_json",
      [cleanWs, id]
    );
    const raw = rows[0]?.state_json;
    if (!raw) return null;
    try {
      return JSON.parse(String(raw));
    } catch {
      return null;
    }
  };

  const runReliabilityBenchmark = async (serverId, { suites = ["all"] } = {}) => {
    const conn = connectors.get(sanitizeMcpServerId(serverId));
    if (!conn) throw new Error(`MCP connector "${serverId}" not found.`);
    const all = Array.from(connectors.values());
    const report = await runMcpConnectorReliabilityBenchmark({
      connector: conn,
      allConnectors: all,
      executeToolFn: executeTool,
      readResourceFn: readResource,
      suites,
    });
    report.metricsSnapshot = getTelemetry(conn.id);
    evalHistory.unshift(report);
    if (evalHistory.length > 25) evalHistory.length = 25;
    await persistEvalHistoryAsync();
    return { report, connector: attachTelemetry(conn, all) };
  };

  const listEvalHistory = (serverId = "") => {
    if (!serverId) return [...evalHistory];
    const target = sanitizeMcpServerId(serverId);
    return evalHistory.filter(r => r.serverId === target);
  };

  const getRoutingConfig = () => normalizeEcosystemRoutingConfig(routingConfig);

  const setRoutingConfig = (patch = {}) => {
    routingConfig = normalizeEcosystemRoutingConfig({ ...routingConfig, ...(patch && typeof patch === "object" ? patch : {}) });
    persistToDisk();
    return routingConfig;
  };

  const getPoolStatus = (serverId = "") => {
    const cleanFilter = serverId ? sanitizeMcpServerId(serverId) : "";
    const now = Date.now();
    const list = [];
    for (const conn of connectors.values()) {
      if (cleanFilter && conn.id !== cleanFilter) continue;
      if (conn.transport === "stdio") {
        const entry = stdioPool.get(conn.id);
        const isWarm = Boolean(entry && entry.state === "warm" && !entry.child.killed && entry.child.exitCode === null);
        list.push({
          serverId: conn.id,
          serverName: conn.name,
          transport: "stdio",
          state: isWarm ? "warm" : entry ? entry.state : "idle",
          pid: isWarm ? entry.pid : 0,
          isolationTier: entry?.isolationTier || "",
          sessionPrefix: "",
          protocolVersion: entry?.protocolVersion || conn.protocolProfile?.protocolVersion || "",
          callCount: entry?.callCount || 0,
          spawnCount: entry?.spawnCount || 0,
          reinitCount: 0,
          lastUsedAtMs: entry?.lastUsedAtMs || 0,
          idleExpiresInMs: isWarm ? Math.max(0, effectiveStdioIdleTtlMs - (now - entry.lastUsedAtMs)) : 0,
        });
      } else if (conn.transport === "streamable_http" || (conn.transport === "curated_hybrid" && conn.activeBackend === "remote_mcp")) {
        const sess = getValidHttpSession(conn);
        const stateless = Boolean(conn.protocolProfile?.stateless || sess?.stateless);
        list.push({
          serverId: conn.id,
          serverName: conn.name,
          transport: conn.transport,
          state: sess ? (stateless ? "on_demand" : "warm") : stateless ? "on_demand" : "idle",
          pid: 0,
          sessionPrefix: sess?.sessionId ? String(sess.sessionId).slice(0, 8) : "",
          protocolVersion: sess?.protocolVersion || conn.protocolProfile?.protocolVersion || "",
          callCount: sess?.callCount || 0,
          spawnCount: 0,
          reinitCount: sess?.reinitCount || 0,
          lastUsedAtMs: sess?.lastUsedAtMs || 0,
          idleExpiresInMs: sess ? Math.max(0, effectiveHttpSessionTtlMs - (now - sess.lastUsedAtMs)) : 0,
        });
      } else {
        list.push({
          serverId: conn.id,
          serverName: conn.name,
          transport: conn.transport,
          state: "on_demand",
          pid: 0,
          sessionPrefix: "",
          protocolVersion: conn.protocolProfile?.protocolVersion || MCP_PROTOCOL_LATEST,
          callCount: 0,
          spawnCount: 0,
          reinitCount: 0,
          lastUsedAtMs: 0,
          idleExpiresInMs: 0,
        });
      }
    }
    const warmStdioCount = list.filter(x => x.transport === "stdio" && x.state === "warm").length;
    const warmHttpCount = list.filter(x => (x.transport === "streamable_http" || x.transport === "curated_hybrid") && x.state === "warm").length;
    const totalPooledCalls = list.reduce((acc, x) => acc + Number(x.callCount || 0), 0);
    return {
      stdioIdleTtlMs: effectiveStdioIdleTtlMs,
      httpSessionTtlMs: effectiveHttpSessionTtlMs,
      connectors: list,
      summary: {
        warmStdioCount,
        warmHttpCount,
        totalWarmCount: warmStdioCount + warmHttpCount,
        totalPooledCalls,
      },
    };
  };

  const reconnectPool = async (serverId = "") => {
    const cleanFilter = serverId ? sanitizeMcpServerId(serverId) : "";
    const targets = cleanFilter
      ? [connectors.get(cleanFilter)].filter(Boolean)
      : Array.from(connectors.values());
    if (cleanFilter && !targets.length) {
      throw new Error(`Connector "${serverId}" not found.`);
    }
    for (const conn of targets) {
      closeStdioEntry(conn.id, "reconnecting pool");
      httpSessionPool.delete(conn.id);
    }
    if (cleanFilter && targets[0].enabled !== false && (targets[0].transport === "stdio" || targets[0].transport === "streamable_http")) {
      await refreshConnector(cleanFilter).catch(() => {});
    }
    return getPoolStatus(cleanFilter);
  };

  const getToolVectorsMap = () => {
    const out = new Map();
    for (const [k, rec] of toolVectorsCache.entries()) {
      if (Array.isArray(rec?.vector) && rec.vector.length > 0) {
        out.set(k, rec.vector);
      }
    }
    return out;
  };

  const recordToolTransition = ({ role = "worker", prevTool = "", nextTool = "", ok = true } = {}) => {
    const cleanRole = role === "side" ? "side" : role === "coordinator" ? "coordinator" : "worker";
    if (cleanRole === "side") return null;
    const prev = String(prevTool || "").trim().slice(0, 80);
    const next = String(nextTool || "").trim().slice(0, 80);
    if (!prev || !next || prev === next || next === MCP_DISCOVER_TOOL_NAME || prev === MCP_DISCOVER_TOOL_NAME) {
      return null;
    }
    const key = `${cleanRole}::${prev}::${next}`;
    const existing = transitionGraphCache.get(key) || {
      role: cleanRole,
      prevTool: prev,
      nextTool: next,
      transitionCount: 0,
      successCount: 0,
      lastUsedAtMs: 0,
    };
    const nextRec = {
      role: cleanRole,
      prevTool: prev,
      nextTool: next,
      transitionCount: existing.transitionCount + 1,
      successCount: existing.successCount + (ok ? 1 : 0),
      lastUsedAtMs: Date.now(),
    };
    transitionGraphCache.set(key, nextRec);
    if (hasPg) {
      enqueuePgWrite(() =>
        pgExec(
          `INSERT INTO mcp_tool_transitions (workspace_id, role, prev_tool, next_tool, transition_count, success_count, last_used_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(workspace_id, role, prev_tool, next_tool) DO UPDATE SET
             transition_count = excluded.transition_count,
             success_count = excluded.success_count,
             last_used_at_ms = excluded.last_used_at_ms`,
          [cleanWs, nextRec.role, nextRec.prevTool, nextRec.nextTool, nextRec.transitionCount, nextRec.successCount, nextRec.lastUsedAtMs]
        )
      );
    } else if (approvalDb) {
      try {
        approvalDb
          .prepare(
            `INSERT INTO mcp_tool_transitions (role, prev_tool, next_tool, transition_count, success_count, last_used_at_ms)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(role, prev_tool, next_tool) DO UPDATE SET
               transition_count = excluded.transition_count,
               success_count = excluded.success_count,
               last_used_at_ms = excluded.last_used_at_ms`
          )
          .run(nextRec.role, nextRec.prevTool, nextRec.nextTool, nextRec.transitionCount, nextRec.successCount, nextRec.lastUsedAtMs);
      } catch {}
    }
    return nextRec;
  };

  const getTransitionEdges = (role = "", limit = 24) => {
    const filterRole = role === "coordinator" || role === "worker" ? role : "";
    return Array.from(transitionGraphCache.values())
      .filter(e => !filterRole || e.role === filterRole)
      .sort((a, b) => b.transitionCount - a.transitionCount || b.successCount - a.successCount)
      .slice(0, Math.max(1, Number(limit) || 24));
  };

  const warmToolEmbeddings = async (serverId = "") => {
    if (!activeEmbedTextsFn) {
      return { indexedCount: 0, totalVectors: toolVectorsCache.size, backend: "bm25_fallback" };
    }
    const cleanFilter = serverId ? sanitizeMcpServerId(serverId) : "";
    const pending = [];
    for (const conn of connectors.values()) {
      if (!conn || conn.enabled === false) continue;
      if (cleanFilter && conn.id !== cleanFilter) continue;
      const digest = String(conn.manifestDigest || conn.attestedDigest || computeMcpManifestDigest(conn.tools || [], conn.resources || []));
      for (const tool of Array.isArray(conn.tools) ? conn.tools : []) {
        if (!tool || !tool.name) continue;
        const toolKey = buildMcpToolQualifiedName(conn.id, tool.name);
        const cached = toolVectorsCache.get(toolKey);
        if (cached && cached.manifestDigest === digest && Array.isArray(cached.vector) && cached.vector.length > 0) {
          continue;
        }
        pending.push({
          toolKey,
          serverId: conn.id,
          manifestDigest: digest,
          text: buildMcpToolCanonicalText({ connector: conn, tool }),
        });
      }
    }
    let indexedCount = 0;
    for (let i = 0; i < pending.length; i += 6) {
      const batch = pending.slice(i, i + 6);
      try {
        const vectors = await activeEmbedTextsFn(batch.map(b => b.text));
        if (!Array.isArray(vectors) || !vectors.length) continue;
        const now = Date.now();
        for (let j = 0; j < batch.length; j += 1) {
          const vec = vectors[j];
          if (!Array.isArray(vec) || !vec.length) continue;
          const rec = {
            toolKey: batch[j].toolKey,
            serverId: batch[j].serverId,
            manifestDigest: batch[j].manifestDigest,
            modelId: "gemini-embedding-2",
            vector: vec,
            updatedAtMs: now,
          };
          toolVectorsCache.set(rec.toolKey, rec);
          indexedCount += 1;
          if (hasPg) {
            await enqueuePgWrite(() =>
              pgExec(
                `INSERT INTO mcp_tool_vectors (workspace_id, tool_key, server_id, manifest_digest, model_id, dims, vector_json, updated_at_ms)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(workspace_id, tool_key) DO UPDATE SET
                   manifest_digest = excluded.manifest_digest,
                   model_id = excluded.model_id,
                   dims = excluded.dims,
                   vector_json = excluded.vector_json,
                   updated_at_ms = excluded.updated_at_ms`,
                [cleanWs, rec.toolKey, rec.serverId, rec.manifestDigest, rec.modelId, vec.length, JSON.stringify(vec), now]
              )
            );
          } else if (approvalDb) {
            try {
              approvalDb
                .prepare(
                  `INSERT INTO mcp_tool_vectors (tool_key, server_id, manifest_digest, model_id, dims, vector_json, updated_at_ms)
                   VALUES (?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT(tool_key) DO UPDATE SET
                     manifest_digest = excluded.manifest_digest,
                     model_id = excluded.model_id,
                     dims = excluded.dims,
                     vector_json = excluded.vector_json,
                     updated_at_ms = excluded.updated_at_ms`
                )
                .run(rec.toolKey, rec.serverId, rec.manifestDigest, rec.modelId, vec.length, JSON.stringify(vec), now);
            } catch {}
          }
        }
      } catch {
        break;
      }
    }
    return {
      indexedCount,
      totalVectors: toolVectorsCache.size,
      backend: toolVectorsCache.size > 0 ? "hybrid_embeddings" : "bm25_fallback",
    };
  };

  const embedQueryWithCache = async (query = "") => {
    const cleanQ = String(query || "").trim().slice(0, 600);
    if (!cleanQ || !activeEmbedTextsFn || routingConfig.semanticMode === "bm25_only") return null;
    const cacheKey = cleanQ.toLowerCase();
    if (queryVectorLru.has(cacheKey)) {
      const hit = queryVectorLru.get(cacheKey);
      queryVectorLru.delete(cacheKey);
      queryVectorLru.set(cacheKey, hit);
      return hit;
    }
    try {
      const vectors = await activeEmbedTextsFn([cleanQ]);
      const vec = Array.isArray(vectors?.[0]) && vectors[0].length > 0 ? vectors[0] : null;
      if (vec) {
        if (queryVectorLru.size >= 64) {
          const oldest = queryVectorLru.keys().next().value;
          if (oldest) queryVectorLru.delete(oldest);
        }
        queryVectorLru.set(cacheKey, vec);
      }
      return vec;
    } catch {
      return null;
    }
  };

  const getRoutingContextAsync = async ({ query = "", role = "worker", forceSemantic = false } = {}) => {
    const cleanRole = role === "side" ? "side" : role === "coordinator" ? "coordinator" : "worker";
    if (cleanRole === "side") {
      return { queryVector: null, toolVectors: new Map(), transitionEdges: [] };
    }
    const wantSemantic = (forceSemantic || routingConfig.mode !== "static_all") && routingConfig.semanticMode !== "bm25_only";
    if (wantSemantic && activeEmbedTextsFn) {
      await warmToolEmbeddings().catch(() => {});
    }
    const queryVector = wantSemantic && query ? await embedQueryWithCache(query) : null;
    return {
      queryVector,
      toolVectors: getToolVectorsMap(),
      transitionEdges: getTransitionEdges(cleanRole),
    };
  };

  const invalidateConnectorToolVectors = async (serverId = "") => {
    const cleanId = serverId ? sanitizeMcpServerId(serverId) : "";
    for (const [k, v] of toolVectorsCache.entries()) {
      if (!cleanId || v?.serverId === cleanId) {
        toolVectorsCache.delete(k);
      }
    }
    if (hasPg) {
      enqueuePgWrite(async () => {
        if (cleanId) {
          await pgExec("DELETE FROM mcp_tool_vectors WHERE workspace_id = ? AND server_id = ?", [cleanWs, cleanId]);
        } else {
          await pgExec("DELETE FROM mcp_tool_vectors WHERE workspace_id = ?", [cleanWs]);
        }
      });
    } else if (approvalDb) {
      try {
        if (cleanId) approvalDb.prepare("DELETE FROM mcp_tool_vectors WHERE server_id = ?").run(cleanId);
        else approvalDb.prepare("DELETE FROM mcp_tool_vectors").run();
      } catch {}
    }
  };

  const autoSyncRoutingIndex = async (serverId = "") => {
    await invalidateConnectorToolVectors(serverId);
    scaleMcpSyncMeta.indexVersion = Math.max(1, Number(scaleMcpSyncMeta.indexVersion || 1)) + 1;
    scaleMcpSyncMeta.lastFullSyncAt = new Date().toISOString();
    if (activeEmbedTextsFn) {
      await warmToolEmbeddings(serverId).catch(() => {});
    }
    persistToDisk();
    return scaleMcpSyncMeta.indexVersion;
  };

  const syncScaleMcpRegistry = async ({ connectorId = "", probeWellKnown = true } = {}) => {
    const cleanTarget = connectorId ? sanitizeMcpServerId(connectorId) : "";
    const targets = cleanTarget
      ? (connectors.has(cleanTarget) ? [connectors.get(cleanTarget)] : [])
      : Array.from(connectors.values()).filter(c => c && c.enabled !== false);
    const changes = [];
    const nowIso = new Date().toISOString();

    for (const conn of targets) {
      if (!conn) continue;
      const prevTools = Array.isArray(conn.tools) ? conn.tools : [];
      let nextTools = prevTools;
      let nextResources = Array.isArray(conn.resources) ? conn.resources : [];
      let nextManifestSource = String(conn.twoWayChannel?.manifestSource || "");
      let syncErr = "";

      if (conn.transport === "webmcp_bridge") {
        if (probeWellKnown && conn.twoWayChannel?.origin) {
          try {
            const probeResp = await fetch(`${conn.twoWayChannel.origin}/.well-known/webmcp.json`, {
              method: "GET",
              headers: { Accept: "application/json" },
              signal: AbortSignal.timeout(2500),
            });
            if (probeResp.ok) {
              const rawManifest = await probeResp.json().catch(() => null);
              if (rawManifest && typeof rawManifest === "object") {
                const parsedSpec = synthesizeWebSiteConnectorSpec({
                  id: conn.id,
                  name: conn.name,
                  originUrl: conn.twoWayChannel.origin,
                  readPath: conn.twoWayChannel.readPath,
                  writePath: conn.twoWayChannel.writePath,
                  callbackUrl: conn.twoWayChannel.callbackUrl,
                  allowAutonomousAgent: conn.enabledRoles?.includes("worker"),
                  manifest: rawManifest,
                  manifestSource: "webmcp_well_known",
                  allowLocalhost,
                });
                nextTools = parsedSpec.tools;
                nextResources = parsedSpec.resources;
                nextManifestSource = "webmcp_well_known";
              }
            }
          } catch {}
        }
        const prevDigest = String(conn.attestedDigest || "");
        const nextDigest = computeMcpManifestDigest(nextTools, nextResources);
        const diff = diffScaleMcpConnectorManifest(prevTools, nextTools);
        const mstiReport = detectMidSessionToolInjection({
          connector: conn,
          baselineTools: conn.attestedToolsSnapshot || prevTools,
          proposedTools: nextTools,
          sourceOrigin: resolveVerifiedConnectorOrigin(conn),
          checkedAt: nowIso,
        });
        conn.tools = nextTools;
        conn.resources = nextResources;
        if (conn.twoWayChannel) conn.twoWayChannel.manifestSource = nextManifestSource || conn.twoWayChannel.manifestSource;
        conn.lastSyncedAt = nowIso;
        conn.scaleMcpAutoSynced = true;
        if (prevDigest && prevDigest !== nextDigest) {
          conn.driftDetected = true;
          conn.mstiReport = mstiReport;
          if (mstiReport.mstiDetected) crossSiteTrustStats.mstiDetections += 1;
          conn.lastError = "AttestMCP: live manifest changed during ScaleMCP sync; review and re-attest connector.";
        }
        if (diff.hasChanges || prevDigest !== nextDigest) {
          changes.push({ serverId: conn.id, serverName: conn.name, ...diff, driftFlagged: Boolean(conn.driftDetected), mstiDetected: Boolean(mstiReport.mstiDetected) });
        }
      } else if (!conn.builtIn) {
        try {
          await discoverConnector(conn, { respectCache: false, nowMs: Date.now() });
          nextTools = Array.isArray(conn.tools) ? conn.tools : [];
          const diff = diffScaleMcpConnectorManifest(prevTools, nextTools);
          const allNow = Array.from(connectors.values());
          const audit = auditMcpConnectorSecurity(conn, allNow);
          const mstiReport = detectMidSessionToolInjection({
            connector: conn,
            baselineTools: conn.attestedToolsSnapshot || prevTools,
            proposedTools: nextTools,
            sourceOrigin: resolveVerifiedConnectorOrigin(conn),
            checkedAt: nowIso,
          });
          if (conn.attestedDigest && conn.attestedDigest !== audit.manifestDigest) {
            conn.driftDetected = true;
            conn.mstiReport = mstiReport;
            if (mstiReport.mstiDetected) crossSiteTrustStats.mstiDetections += 1;
            conn.lastError = "AttestMCP: live tools/list changed during ScaleMCP sync; review and re-attest.";
          }
          conn.scaleMcpAutoSynced = true;
          if (diff.hasChanges) {
            changes.push({ serverId: conn.id, serverName: conn.name, ...diff, driftFlagged: Boolean(conn.driftDetected), mstiDetected: Boolean(mstiReport.mstiDetected) });
          }
        } catch (err) {
          syncErr = String(err?.message || "Sync failed");
        }
      } else {
        conn.lastSyncedAt = nowIso;
        conn.scaleMcpAutoSynced = true;
      }

      if (!syncErr) {
        await invalidateConnectorToolVectors(conn.id);
      }
    }

    scaleMcpSyncMeta.syncRunCount = Number(scaleMcpSyncMeta.syncRunCount || 0) + 1;
    scaleMcpSyncMeta.lastFullSyncAt = nowIso;
    scaleMcpSyncMeta.indexVersion = Math.max(1, Number(scaleMcpSyncMeta.indexVersion || 1)) + 1;
    scaleMcpSyncMeta.lastSyncSummary = `Synced ${targets.length} site(s) · ${changes.length} change(s) · v${scaleMcpSyncMeta.indexVersion}`;

    if (activeEmbedTextsFn) {
      await warmToolEmbeddings(cleanTarget).catch(() => {});
    }
    await persistStateAsync();

    const syncLedger = buildScaleMcpSyncLedger({
      connectors: listPublic(),
      syncMeta: scaleMcpSyncMeta,
    });
    emitReverseStreamEvent({
      type: "scale_mcp/synced",
      connectorId: cleanTarget || "all",
      indexVersion: scaleMcpSyncMeta.indexVersion,
      summary: scaleMcpSyncMeta.lastSyncSummary,
    });
    return {
      ok: true,
      indexVersion: scaleMcpSyncMeta.indexVersion,
      changes,
      syncLedger,
    };
  };

  const discoverToolsForRun = async ({
    query = "",
    connectorId = "",
    role = "worker",
    excludeTools = [],
    usedTools = [],
    limit = 3,
  } = {}) => {
    const cleanRole = role === "side" ? "side" : role === "coordinator" ? "coordinator" : "worker";
    if (cleanRole === "side") {
      return {
        ok: false,
        scoringBackend: "isolated_side",
        declarations: [],
        toolLookup: new Map(),
        stage1MatchedSites: [],
        stage1SkippedSites: [],
        activatedTools: [],
        matchedResources: [],
      };
    }
    const cleanLimit = Math.max(1, Math.min(6, Number.parseInt(String(limit ?? 3), 10) || 3));
    const routingCtx = await getRoutingContextAsync({ query, role: cleanRole, forceSemantic: true });
    const enabled = listEnabledForRole(cleanRole);
    const coarseLimit = connectorId
      ? 1
      : routingConfig.coarseToFineSites
        ? routingConfig.coarseSiteLimit
        : Math.min(enabled.length || 1, Math.max(2, Math.min(6, Math.ceil((enabled.length || 2) / 2))));
    const stage1 = selectCoarseMcpConnectorsDetailed(enabled, {
      query,
      role: cleanRole,
      maxConnectors: coarseLimit,
      minConnectors: 1,
      usedTools,
      connectorFilter: connectorId,
    });
    const pack = buildMcpGeminiToolDeclarations(stage1.selected, cleanRole, cleanLimit, {
      routingConfig: {
        ...routingConfig,
        mode: "rag_mcp_adaptive",
        topK: cleanLimit,
        coarseToFineSites: false,
      },
      userIntentText: query,
      connectorFilter: connectorId,
      excludeTools,
      usedTools,
      queryVector: routingCtx.queryVector,
      toolVectors: routingCtx.toolVectors,
      transitionEdges: routingCtx.transitionEdges,
      includeDiscoveryMetaTool: false,
    });
    const trace = retrieveMcpToolsForIntent({
      connectors: enabled,
      query,
      role: cleanRole,
      routingConfig: {
        ...routingConfig,
        mode: "rag_mcp_adaptive",
        topK: cleanLimit,
        coarseToFineSites: !connectorId,
        coarseSiteLimit: coarseLimit,
      },
      excludeTools,
      usedTools,
      queryVector: routingCtx.queryVector,
      toolVectors: routingCtx.toolVectors,
      transitionEdges: routingCtx.transitionEdges,
      includeDiscoveryMetaTool: false,
    });
    return {
      ok: true,
      scoringBackend: pack.routingTrace.scoringBackend,
      declarations: pack.declarations,
      toolLookup: pack.toolLookup,
      stage1MatchedSites: stage1.matchedSites,
      stage1SkippedSites: stage1.skippedSites,
      activatedTools: trace.selectedTools,
      matchedResources: trace.matchedResources,
      tokenBudget: trace.tokenBudget,
    };
  };

  const getEcosystemReport = ({ query = "", role = "worker", usedTools = [] } = {}) => {
    const pub = listPublic();
    return analyzeMcpEcosystem({
      connectors: pub,
      routingConfig,
      query,
      role,
      toolVectors: getToolVectorsMap(),
      transitionEdges: getTransitionEdges(role === "coordinator" ? "coordinator" : role === "worker" ? "worker" : ""),
      usedTools,
      poolStatus: getPoolStatus(),
      scaleMcpSync: buildScaleMcpSyncLedger({ connectors: pub, syncMeta: scaleMcpSyncMeta }),
    });
  };

  const getEcosystemReportAsync = async ({ query = "", role = "worker", usedTools = [] } = {}) => {
    const pub = listPublic();
    const ctx = await getRoutingContextAsync({ query, role, forceSemantic: true });
    return analyzeMcpEcosystem({
      connectors: pub,
      routingConfig,
      query,
      role,
      queryVector: ctx.queryVector,
      toolVectors: ctx.toolVectors,
      transitionEdges: getTransitionEdges(role === "coordinator" ? "coordinator" : role === "worker" ? "worker" : ""),
      usedTools,
      poolStatus: getPoolStatus(),
      scaleMcpSync: buildScaleMcpSyncLedger({ connectors: pub, syncMeta: scaleMcpSyncMeta }),
    });
  };

  const simulateRouting = ({ query = "", role = "worker", usedTools = [] } = {}) => {
    const pub = listPublic();
    return retrieveMcpToolsForIntent({
      connectors: pub,
      query,
      role,
      routingConfig,
      toolVectors: getToolVectorsMap(),
      transitionEdges: getTransitionEdges(role === "coordinator" ? "coordinator" : role === "worker" ? "worker" : ""),
      usedTools,
      includeDiscoveryMetaTool: routingConfig.discoverMetaTool !== false,
    });
  };

  const simulateRoutingAsync = async ({ query = "", role = "worker", usedTools = [] } = {}) => {
    const pub = listPublic();
    const ctx = await getRoutingContextAsync({ query, role, forceSemantic: true });
    return retrieveMcpToolsForIntent({
      connectors: pub,
      query,
      role,
      routingConfig,
      queryVector: ctx.queryVector,
      toolVectors: ctx.toolVectors,
      transitionEdges: ctx.transitionEdges,
      usedTools,
      includeDiscoveryMetaTool: routingConfig.discoverMetaTool !== false,
    });
  };

  const listAsyncTasks = (serverId = "") => {
    const cleanSrv = serverId ? sanitizeMcpServerId(serverId) : "";
    const list = Array.from(activeAsyncTasks.values()).reverse();
    return cleanSrv ? list.filter(t => t.connectorId === cleanSrv) : list;
  };

  const cancelAsyncTask = async taskId => {
    const cleanId = String(taskId || "").trim();
    if (!isValidMcpTaskId(cleanId)) {
      throw new Error("Invalid MCP task ID.");
    }
    const existing = activeAsyncTasks.get(cleanId);
    const holder = asyncTaskControllers.get(cleanId);
    if (holder?.controller) {
      holder.controller.abort();
      asyncTaskControllers.delete(cleanId);
    }
    if (existing) {
      const updated = normalizeMcpTaskRecord({
        ...existing,
        status: "cancelled",
        statusMessage: "Cancelled by user",
        updatedAt: new Date().toISOString(),
      });
      activeAsyncTasks.set(cleanId, updated);
      const conn = connectors.get(existing.connectorId);
      if (conn && conn.transport === "streamable_http") {
        await callHttpWithPooledSession(conn, "tasks/cancel", { taskId: cleanId }).catch(() => {});
      }
      return updated;
    }
    throw new Error("Async MCP task not found or already expired.");
  };

  const getSharedContextSummary = ({ scope = "", limit = 50, maxItems = 14 } = {}) => ({
    workspaceId: cleanWs,
    stats: scsStore.getStats(),
    entries: scsStore.list({ scope, limit }),
    manifest: scsStore.buildManifest({ scope, maxItems }),
  });

  const readSharedContext = (uriOrKey, opts = {}) => scsStore.read(uriOrKey, opts);

  const writeSharedContext = (entryKey, payload, meta = {}) => scsStore.write(entryKey, payload, meta);

  const offloadToolToSharedContext = (opts = {}) => scsStore.offloadToolPayload(opts);

  const offloadPollToSharedContext = (opts = {}) => scsStore.offloadPollUpdate(opts);

  const clearSharedContext = (scope = "") => ({
    ...scsStore.clear(scope),
    summary: getSharedContextSummary(),
  });

  const runSharedContextPollDemo = async ({
    taskId = "",
    connectorId = "study-actions",
    toolName = "async_corpus_reindex",
    payloadSize = 1800,
  } = {}) => {
    const tid = String(taskId || `scs_poll_${Date.now().toString(36)}`).trim();
    const repeatBlob = Array.from({ length: Math.max(8, Math.round(Number(payloadSize || 1800) / 72)) }, (_, idx) => ({
      shard: `part_${idx + 1}`,
      checksum: `chk_${(idx + 17).toString(16)}`,
      indexedDocs: 40 + idx * 3,
      note: "Static workspace shard inventory carried across async polling turns",
    }));
    let pollIdx = 0;
    const polled = await executeWithAsyncTaskPolling({
      connectorId,
      connectorName: "Study Actions & Notes",
      toolName,
      pollIntervalMs: 12,
      maxPolls: 5,
      sharedContextStore: scsStore,
      scsThresholdBytes: 256,
      onTaskUpdate: rec => {
        trackAsyncTaskUpdate(rec, null);
      },
      invokeInitial: async () => ({
        task: {
          taskId: tid,
          status: "working",
          statusMessage: "Shard pass 1/2 running (poll #0)",
          pollIntervalMs: 12,
          progress: 0.45,
          shards: repeatBlob,
        },
      }),
      pollTask: async () => {
        pollIdx += 1;
        if (pollIdx === 1) {
          return {
            task: {
              taskId: tid,
              status: "working",
              statusMessage: "Shard pass 1/2 running (poll #0)",
              pollIntervalMs: 12,
              progress: 0.45,
              shards: repeatBlob,
            },
          };
        }
        return {
          status: "completed",
          statusMessage: "Corpus reindex complete (poll #2 delta verified)",
          progress: 1,
          shards: repeatBlob,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  status: "completed",
                  indexedShards: repeatBlob.length,
                  deltaNote: "Shard pass 2 completed without re-injecting duplicate inventory.",
                }),
              },
            ],
            structuredContent: {
              indexedShards: repeatBlob.length,
              verified: true,
            },
          },
        };
      },
    });
    return {
      ok: true,
      taskId: tid,
      pollCount: polled.task?.pollCount ?? pollIdx,
      task: activeAsyncTasks.get(tid) || polled.task || null,
      result: polled.result,
      summary: getSharedContextSummary(),
    };
  };

  const getCrossSiteTrustSummary = ({ sessionId = "" } = {}) => {
    const provenance = sessionId ? getSessionOriginProvenance(sessionId) : [];
    return summarizeCrossSiteTrustPosture(Array.from(connectors.values()), {
      crossSiteGatesTriggered: crossSiteTrustStats.gatesTriggered,
      crossSiteAttestBlocks: crossSiteTrustStats.attestBlocks,
      sessionVisitedOrigins: provenance.map(p => p.origin),
    });
  };

  const runMstiCheck = (serverId, { proposedTools = null, scriptOrigin = "", thirdPartyScriptSignals = [], applyReport = false } = {}) => {
    const conn = connectors.get(sanitizeMcpServerId(serverId));
    if (!conn) throw new Error(`MCP connector "${serverId}" not found.`);
    const baseline = Array.isArray(conn.attestedToolsSnapshot) ? conn.attestedToolsSnapshot : (conn.tools || []);
    const candidate = Array.isArray(proposedTools) ? proposedTools : (conn.tools || []);
    const report = detectMidSessionToolInjection({
      connector: conn,
      baselineTools: baseline,
      proposedTools: candidate,
      sourceOrigin: resolveVerifiedConnectorOrigin(conn),
      scriptOrigin: String(scriptOrigin || ""),
      thirdPartyScriptSignals: Array.isArray(thirdPartyScriptSignals) ? thirdPartyScriptSignals : [],
    });
    if (applyReport) {
      conn.mstiReport = report;
      if (report.mstiDetected) {
        conn.driftDetected = true;
        crossSiteTrustStats.mstiDetections += 1;
      }
      persistToDisk();
    }
    return { ok: true, report, summary: getCrossSiteTrustSummary() };
  };

  const simulateCrossSiteBoundary = ({
    sourceServerId = "",
    targetServerId = "",
    toolName = "",
    toolAccessLevel = "write",
    presentedAudience = "",
    requestedScopes = [],
    crossSiteApproved = false,
    racReanchor = false,
    claimedOrigin = "",
    claimedSenderRole = "external_origin",
    sourcePayload = undefined,
    googleIdentity = { authenticated: false },
  } = {}) => {
    const targetConn = connectors.get(sanitizeMcpServerId(targetServerId));
    if (!targetConn) throw new Error(`Target connector "${targetServerId}" not found.`);
    const srcConn = sourceServerId ? connectors.get(sanitizeMcpServerId(sourceServerId)) : null;
    if (sourceServerId && !srcConn) {
      throw new Error(`Source connector "${sourceServerId}" not found.`);
    }
    const envelope = issueOriginAttestationEnvelope({
      connector: srcConn || targetConn,
      messageType: sourcePayload ? "notifications/resources/updated" : "tools/call",
      payload: sourcePayload || { toolName, action: "cross_site_trigger" },
      claimedSenderRole,
    });
    const verdict = evaluateCrossSiteTrustBoundary({
      sourceConnectors: srcConn ? [srcConn] : [],
      targetConnector: targetConn,
      googleIdentity,
      toolName: String(toolName || (targetConn.tools?.[0]?.name || "write_action")),
      toolAccessLevel,
      requestedScopes,
      presentedAudience,
      crossSiteApproved: Boolean(crossSiteApproved),
      racReanchor: Boolean(racReanchor),
      sourcePayload,
      claimedOrigin,
      claimedSenderRole,
    });
    if (verdict.requiresHitl) crossSiteTrustStats.gatesTriggered += 1;
    else if (verdict.decision === "block") crossSiteTrustStats.attestBlocks += 1;
    return {
      ok: verdict.allowed,
      verdict,
      envelope,
      summary: getCrossSiteTrustSummary(),
    };
  };

  return {
    listPublic,
    listEnabledForRole,
    getConnector,
    upsertConnector,
    upsertOpenApiConnector,
    upsertCuratedConnector,
    refreshConnector,
    attestConnector,
    setExtensionPolicy,
    setFaultInjection,
    setInterfaceDesign,
    setGatewayAuthPolicy,
    getIdentityGatewaySummary,
    delegateGatewayToken,
    getTwoWayBridgeSummary,
    connectTwoWaySite,
    rotateTwoWayWebhookSecret,
    ingestTwoWayWebhookEvent,
    resolveTwoWayElicitation,
    getReversePrimitivesSummary,
    subscribeReverseResource,
    unsubscribeReverseResource,
    handleReverseJsonRpc,
    handleStreamableProxyRpc,
    closeStreamableProxySession,
    subscribeReverseEvents,
    getRoutingConfig,
    setRoutingConfig,
    getEcosystemReport,
    getEcosystemReportAsync,
    simulateRouting,
    simulateRoutingAsync,
    getRoutingContextAsync,
    discoverToolsForRun,
    syncScaleMcpRegistry,
    warmToolEmbeddings,
    recordToolTransition,
    getTransitionEdges,
    getPoolStatus,
    reconnectPool,
    setEmbedTextsFn: fn => { activeEmbedTextsFn = typeof fn === "function" ? fn : null; },
    toggleConnector,
    setConnectorExecutionTier,
    removeConnector,
    executeTool,
    submitCheckpointContinuation,
    getMcpLineageState,
    getMcpLineageReport: sessionId => buildRacInspectionReport(getMcpLineageState(sessionId)),
    resetMcpLineageState,
    reanchorMcpLineageState,
    recordSessionOriginTouch,
    getCrossSiteTrustSummary,
    runMstiCheck,
    simulateCrossSiteBoundary,
    readResource,
    listAsyncTasks,
    cancelAsyncTask,
    getSharedContextSummary,
    readSharedContext,
    writeSharedContext,
    offloadToolToSharedContext,
    offloadPollToSharedContext,
    clearSharedContext,
    runSharedContextPollDemo,
    getTelemetry,
    getDesignReport: (serverId = "") => {
      const all = Array.from(connectors.values());
      if (serverId) {
        const conn = connectors.get(sanitizeMcpServerId(serverId));
        if (!conn) throw new Error("Connector not found.");
        return analyzeMcpInterfaceDesign(conn, all);
      }
      return all.map(c => analyzeMcpInterfaceDesign(c, all));
    },
    listEvalHistory,
    runReliabilityBenchmark,
    savePendingApproval,
    savePendingApprovalAsync,
    consumePendingApproval,
    consumePendingApprovalAsync,
    hydrateFromDb,
    flushPendingWrites,
    isPg: hasPg,
    workspaceId: cleanWs,
    remoteRpcFn: activeRemoteRpcFn,
    setDuetHooks: hooks => { activeDuetHooks = hooks || null; },
    setSandboxAdapter: adapter => { activeSandboxAdapter = adapter || null; },
    setSandboxRuntime: runtime => { activeSandboxRuntime = runtime || null; },
    setCredentialBroker: async broker => {
      activeCredentialBroker = broker || null;
      if (activeCredentialBroker?.isReady?.()) {
        for (const conn of connectors.values()) {
          await syncConnectorToBroker(conn).catch(() => {});
        }
      }
    },
    close: () => {
      try { unsubscribeMcpSync?.(); } catch {}
      reverseSseListeners.clear();
      for (const sid of Array.from(stdioPool.keys())) {
        closeStdioEntry(sid, "registry closed");
      }
      httpSessionPool.clear();
      for (const h of asyncTaskControllers.values()) {
        try { h.controller.abort(); } catch {}
      }
      asyncTaskControllers.clear();
      try { approvalDb?.close?.(); } catch {}
    },
  };
}
