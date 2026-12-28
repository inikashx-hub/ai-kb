// Built-in study-actions MCP tools, resources, and tracker I/O extracted from server-mcp.mjs.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { makeThreadUid } from "../web/lib/project-core.mjs";
import {
  DEFAULT_MCP_WEB_SURFACES,
  MCP_APP_HTML_MIME,
  STUDY_UI_ARTIFACT_TOOLS,
  buildDoubleIsolatedIframeSrcdoc,
  evaluateStudyArtifactSecurity,
  isStudyArtifactUri,
  MCP_APP_JSON_MIME,
  renderStudyArtifactHtml,
} from "../web/lib/mcp-protocol-core.mjs";

export const BUILTIN_STUDY_CONNECTOR_ID = "study-actions";

export const BUILTIN_TOOLS = [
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
  ...STUDY_UI_ARTIFACT_TOOLS,
];

export const BUILTIN_RESOURCES = [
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
  {
    uri: "ui://study/seed-di-ratios",
    name: "Successive Percentage & Base-Shift Lab",
    description: "Interactive MCP Apps ui:// study artifact (text/html;profile=mcp-app) with bidirectional JSON-RPC events.",
    mimeType: MCP_APP_HTML_MIME,
  },
];

export function safeReadTrackerDir(realRoot) {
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
      } catch (err) {
        if (err?.code !== "ENOENT") {
          console.warn(`[server-mcp] Failed inspecting tracker file ${name}:`, String(err?.message || err));
        }
      }
    }
  } catch (err) {
    if (err?.code !== "ENOENT") {
      console.warn("[server-mcp] Failed listing tracker directory:", String(err?.message || err));
    }
  }
  return { trackerDir: realTracker, files: entries };
}

export function readStudyLogJson(realRoot) {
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

export function writeStudyLogJson(realRoot, data) {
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

export function ensureVerifiedStudyArtifact(studyStore, idOrUri) {
  if (!studyStore) return null;
  let art = studyStore.getArtifact(idOrUri);
  if (!art) return null;
  const rav = art.ravSummary || art.state?.ravSummary;
  const isFresh = Boolean(rav?.verified && Number(rav?.specVersion || 0) === Number(art.version || 1));
  if (!isFresh && typeof studyStore.verifyArtifactStatic === "function") {
    const rep = studyStore.verifyArtifactStatic(art.id, { useVlm: false });
    if (rep?.artifact) art = rep.artifact;
  }
  return art;
}

export function renderInspectedStudyArtifactHtml(studyStore, artifact, options = {}) {
  const bridgeNonce =
    typeof options?.bridgeNonce === "string" && options.bridgeNonce.trim()
      ? options.bridgeNonce.trim()
      : crypto.randomBytes(12).toString("hex");
  const innerHtml = renderStudyArtifactHtml(artifact, { bridgeNonce });
  const securityReport =
    studyStore && typeof studyStore.inspectArtifactSecurity === "function"
      ? studyStore.inspectArtifactSecurity({
          artifactId: artifact?.id,
          probeHtml: innerHtml,
        })
      : evaluateStudyArtifactSecurity({ html: innerHtml });
  if (!securityReport || securityReport.blocked) {
    return { ok: false, securityReport: securityReport || { blocked: true, blockingCount: 1 }, html: "", bridgeNonce };
  }
  const html = buildDoubleIsolatedIframeSrcdoc(innerHtml, {
    bridgeNonce,
    title: artifact?.title || "Study Artifact",
  });
  return {
    ok: true,
    securityReport,
    html,
    innerHtml,
    bridgeNonce,
    isolationMode: "double_sandbox_srcdoc",
  };
}

export function executeBuiltinStudyTool(realRoot, toolName, args = {}, duetHooks = null, studyStore = null) {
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
      } catch (err) {
        if (err?.code !== "ENOENT") {
          console.warn("[server-mcp] Failed scanning tracker file:", String(err?.message || err));
        }
      }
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

  if (toolName === "create_study_artifact") {
    if (!studyStore) {
      return { isError: true, content: [{ type: "text", text: "Study UI artifact store unavailable." }] };
    }
    const created = studyStore.createArtifact(args && typeof args === "object" ? args : {});
    const verifiedArt = ensureVerifiedStudyArtifact(studyStore, created.resourceUri) || created.artifact;
    const inspected = renderInspectedStudyArtifactHtml(studyStore, verifiedArt);
    if (!inspected.ok) {
      return {
        isError: true,
        securityReport: inspected.securityReport,
        content: [{ type: "text", text: `Artifact "${created.resourceUri}" blocked by static sandbox security inspection.` }],
      };
    }
    return {
      _meta: created._meta,
      resourceUri: created.resourceUri,
      artifact: verifiedArt,
      ...(inspected.securityReport ? { securityReport: inspected.securityReport } : {}),
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              ok: true,
              resourceUri: created.resourceUri,
              mimeType: MCP_APP_HTML_MIME,
              title: verifiedArt.title,
              subject: verifiedArt.subject,
              topic: verifiedArt.topic,
              ravVerified: Boolean(verifiedArt.ravSummary?.verified),
              ravPassed: Boolean(verifiedArt.ravSummary?.passed),
              securityScore: Number(inspected.securityReport?.score ?? 100),
              _meta: created._meta,
            },
            null,
            2
          ),
        },
        {
          type: "resource",
          resource: {
            uri: created.resourceUri,
            mimeType: MCP_APP_HTML_MIME,
            text: inspected.html,
          },
        },
      ],
    };
  }

  if (toolName === "update_artifact_state") {
    if (!studyStore) {
      return { isError: true, content: [{ type: "text", text: "Study UI artifact store unavailable." }] };
    }
    const artifactId = String(args?.artifactId || args?.resourceUri || args?.uri || "").trim();
    const updated = studyStore.updateArtifactState(artifactId, args && typeof args === "object" ? args : {});
    if (!updated.ok) {
      return { isError: true, content: [{ type: "text", text: updated.error || "Failed updating study artifact state." }] };
    }
    const activeProv = updated.artifact?.state?.activeProvenance || null;
    const mcpContext = activeProv
      ? {
          resourceUri: updated.resourceUri,
          artifactId: updated.artifact?.id,
          specVersion: updated.artifact?.version,
          anchored: true,
          ...activeProv,
        }
      : null;
    return {
      _meta: updated.artifact?._meta,
      resourceUri: updated.resourceUri,
      artifact: updated.artifact,
      changedKeys: updated.changedKeys,
      provenance: activeProv,
      mcpContext,
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              ok: true,
              resourceUri: updated.resourceUri,
              changedKeys: updated.changedKeys,
              state: updated.artifact?.state,
              provenance: activeProv,
              mcpContext,
            },
            null,
            2
          ),
        },
      ],
    };
  }

  if (toolName === "grade_interaction") {
    if (!studyStore) {
      return { isError: true, content: [{ type: "text", text: "Study UI artifact store unavailable." }] };
    }
    const artifactId = String(args?.artifactId || args?.resourceUri || args?.uri || "").trim();
    const graded = studyStore.gradeInteraction(artifactId, args && typeof args === "object" ? args : {});
    if (!graded.ok) {
      return { isError: true, content: [{ type: "text", text: graded.error || "Failed grading interaction." }] };
    }
    return {
      _meta: { ui: { resourceUri: graded.resourceUri, mimeType: MCP_APP_HTML_MIME } },
      resourceUri: graded.resourceUri,
      grade: graded,
      provenance: graded.provenance || null,
      mcpContext: graded.mcpContext || null,
      content: [
        {
          type: "text",
          text: JSON.stringify(graded, null, 2),
        },
      ],
    };
  }

  if (toolName === "patch_artifact_schema") {
    if (!studyStore || typeof studyStore.patchArtifactSchema !== "function") {
      return { isError: true, content: [{ type: "text", text: "Study UI artifact patch store unavailable." }] };
    }
    const artifactId = String(args?.artifactId || args?.resourceUri || args?.uri || "").trim();
    const ops = args?.patch ?? args?.ops;
    const baseVersion = args?.baseVersion !== undefined ? Number(args.baseVersion) : undefined;
    const reason = typeof args?.reason === "string" ? args.reason : undefined;
    const patched = studyStore.patchArtifactSchema(artifactId, ops, { baseVersion, reason });
    if (!patched.ok || !patched.artifact) {
      return {
        isError: true,
        content: [{ type: "text", text: patched.error || "Failed patching study artifact schema." }],
      };
    }
    return {
      _meta: patched.artifact._meta,
      resourceUri: patched.resourceUri,
      prevVersion: patched.prevVersion,
      version: patched.version,
      changedPaths: patched.changedPaths,
      historyEntry: patched.historyEntry,
      artifact: patched.artifact,
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              ok: true,
              resourceUri: patched.resourceUri,
              prevVersion: patched.prevVersion,
              version: patched.version,
              changedPaths: patched.changedPaths,
              historyEntry: patched.historyEntry,
            },
            null,
            2
          ),
        },
      ],
    };
  }

  if (toolName === "compute_step_trace") {
    if (!studyStore || typeof studyStore.computeStepTrace !== "function") {
      return { isError: true, content: [{ type: "text", text: "Study UI step-trace solver unavailable." }] };
    }
    const res = studyStore.computeStepTrace({
      artifactId: args?.artifactId ? String(args.artifactId).trim() : undefined,
      domain: args?.domain ? String(args.domain).trim() : undefined,
      title: typeof args?.title === "string" ? args.title : undefined,
      parameters: args?.parameters && typeof args.parameters === "object" ? args.parameters : undefined,
      target: args?.target !== undefined && Number.isFinite(Number(args.target)) ? Number(args.target) : undefined,
      array: Array.isArray(args?.array) ? args.array : undefined,
      commit: args?.commit !== false,
    });
    if (!res.ok || !res.trace) {
      return {
        isError: true,
        content: [{ type: "text", text: res.error || "Failed computing step trace." }],
      };
    }
    return {
      ...(res.artifact?._meta ? { _meta: res.artifact._meta } : {}),
      ...(res.resourceUri ? { resourceUri: res.resourceUri } : {}),
      trace: res.trace,
      ...(res.artifact ? { artifact: res.artifact } : {}),
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              ok: true,
              ...(res.resourceUri ? { resourceUri: res.resourceUri } : {}),
              trace: res.trace,
            },
            null,
            2
          ),
        },
      ],
    };
  }

  if (toolName === "update_malleable_controls") {
    if (!studyStore || typeof studyStore.updateMalleableControls !== "function") {
      return { isError: true, content: [{ type: "text", text: "Study UI malleable controls store unavailable." }] };
    }
    const artifactId = String(args?.artifactId || args?.resourceUri || args?.uri || "").trim();
    const res = studyStore.updateMalleableControls(artifactId, {
      ...(args?.depth !== undefined ? { depth: args.depth } : {}),
      ...(args?.abstraction !== undefined ? { abstraction: args.abstraction } : {}),
      ...(args?.scaffoldLevel !== undefined ? { scaffoldLevel: args.scaffoldLevel } : {}),
      ...(args?.scaffold !== undefined ? { scaffoldLevel: args.scaffold } : {}),
      ...(args?.analogyDomain !== undefined ? { analogyDomain: args.analogyDomain } : {}),
      ...(args?.domain !== undefined ? { analogyDomain: args.domain } : {}),
    });
    if (!res.ok || !res.artifact) {
      return {
        isError: true,
        content: [{ type: "text", text: res.error || "Failed updating malleable controls." }],
      };
    }
    return {
      _meta: res.artifact._meta,
      resourceUri: res.resourceUri,
      prevVersion: res.prevVersion,
      version: res.version,
      controls: res.controls,
      changedPaths: res.changedPaths,
      historyEntry: res.historyEntry,
      artifact: res.artifact,
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              ok: true,
              resourceUri: res.resourceUri,
              prevVersion: res.prevVersion,
              version: res.version,
              controls: res.controls,
              summary: res.summary,
            },
            null,
            2
          ),
        },
      ],
    };
  }

  if (toolName === "plan_study_pedagogy") {
    if (!studyStore || typeof studyStore.planStudyPedagogy !== "function") {
      return { isError: true, content: [{ type: "text", text: "Study pedagogy planner unavailable." }] };
    }
    const artifactId = String(args?.artifactId || args?.resourceUri || args?.uri || "").trim();
    const res = studyStore.planStudyPedagogy(artifactId, {
      ...(typeof args?.learningObjective === "string" ? { learningObjective: args.learningObjective } : {}),
      ...(Array.isArray(args?.symbolLedger) ? { symbolLedger: args.symbolLedger } : {}),
    });
    if (!res.ok || !res.artifact) {
      return {
        isError: true,
        content: [{ type: "text", text: res.error || "Failed planning study pedagogy." }],
      };
    }
    return {
      _meta: res.artifact._meta,
      resourceUri: res.resourceUri,
      symbolLedger: res.symbolLedger,
      pedagogyPlan: res.pedagogyPlan,
      consistency: res.consistency,
      artifact: res.artifact,
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              ok: true,
              resourceUri: res.resourceUri,
              symbolLedger: res.symbolLedger,
              pedagogyPlan: res.pedagogyPlan,
              consistency: res.consistency,
            },
            null,
            2
          ),
        },
      ],
    };
  }

  if (toolName === "escalate_scaffolding") {
    if (!studyStore || typeof studyStore.escalateScaffolding !== "function") {
      return { isError: true, content: [{ type: "text", text: "Study cognitive scaffolding engine unavailable." }] };
    }
    const artifactId = String(args?.artifactId || args?.resourceUri || args?.uri || "").trim();
    const res = studyStore.escalateScaffolding(artifactId, {
      ...(typeof args?.action === "string" ? { action: args.action } : {}),
      ...(typeof args?.targetStage === "string" ? { targetStage: args.targetStage } : {}),
      ...(typeof args?.selectedOptionId === "string" ? { selectedOptionId: args.selectedOptionId } : {}),
    });
    if (!res.ok || !res.artifact) {
      return {
        isError: true,
        content: [{ type: "text", text: res.error || "Failed escalating cognitive scaffolding." }],
      };
    }
    return {
      _meta: res.artifact._meta,
      resourceUri: res.resourceUri,
      scaffolding: res.scaffolding,
      state: res.state,
      artifact: res.artifact,
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              ok: true,
              resourceUri: res.resourceUri,
              scaffolding: res.scaffolding,
            },
            null,
            2
          ),
        },
      ],
    };
  }

  if (toolName === "verify_study_artifact") {
    if (!studyStore || typeof studyStore.verifyArtifactStatic !== "function") {
      return { isError: true, content: [{ type: "text", text: "Study RaV verifier unavailable." }] };
    }
    const artifactId = String(args?.artifactId || args?.resourceUri || args?.uri || "seed-di-ratios").trim();
    const simDefect =
      args?.simulateDefect === "svg_crowding" || args?.simulateDefect === "overflow" || args?.simulateDefect === "ledger_drift"
        ? args.simulateDefect
        : null;
    const report = studyStore.verifyArtifactStatic(artifactId, {
      useVlm: false,
      simulateDefect: simDefect,
    });
    if (!report.ok) {
      return {
        isError: true,
        content: [{ type: "text", text: `Failed verifying study artifact "${artifactId}".` }],
      };
    }
    const inspectedVerify = report.artifact
      ? renderInspectedStudyArtifactHtml(studyStore, report.artifact)
      : null;
    if (inspectedVerify && !inspectedVerify.ok) {
      return {
        isError: true,
        securityReport: inspectedVerify.securityReport,
        content: [{ type: "text", text: `Verified artifact "${report.resourceUri}" blocked by static sandbox security inspection.` }],
      };
    }
    return {
      ...(report.artifact?._meta ? { _meta: report.artifact._meta } : {}),
      resourceUri: report.resourceUri,
      ravReport: report,
      artifact: report.artifact,
      ...(inspectedVerify?.securityReport ? { securityReport: inspectedVerify.securityReport } : {}),
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              ok: report.ok,
              passed: report.passed,
              runner: report.runner,
              overallScore: report.overallScore,
              revisionCount: report.revisionCount,
              maxRevisions: report.maxRevisions,
              resourceUri: report.resourceUri,
              specVersion: report.specVersion,
            },
            null,
            2
          ),
        },
        ...(inspectedVerify
          ? [
              {
                type: "resource",
                resource: {
                  uri: report.resourceUri,
                  mimeType: MCP_APP_HTML_MIME,
                  text: inspectedVerify.html,
                },
              },
            ]
          : []),
      ],
    };
  }

  if (toolName === "record_memory_event") {
    if (!studyStore || typeof studyStore.recordMemoryEvent !== "function") {
      return { isError: true, content: [{ type: "text", text: "Study adaptive memory engine unavailable." }] };
    }
    const res = studyStore.recordMemoryEvent({
      artifactId: typeof args?.artifactId === "string" ? args.artifactId : undefined,
      conceptId: String(args?.conceptId || "base").trim(),
      conceptLabel: typeof args?.conceptLabel === "string" ? args.conceptLabel : undefined,
      correct: Boolean(args?.correct),
      hintTier: Number.isFinite(Number(args?.hintTier)) ? Number(args.hintTier) : 0,
      responseTimeMs: Number.isFinite(Number(args?.responseTimeMs)) ? Number(args.responseTimeMs) : 0,
      confusedWith: typeof args?.confusedWith === "string" ? args.confusedWith : undefined,
      misconceptionTag: typeof args?.misconceptionTag === "string" ? args.misconceptionTag : undefined,
      autoContrast: args?.autoContrast !== false,
    });
    const verifiedContrast =
      res.contrastArtifact && res.contrastResourceUri
        ? ensureVerifiedStudyArtifact(studyStore, res.contrastResourceUri) || res.contrastArtifact
        : res.contrastArtifact;
    const inspectedMemContrast = verifiedContrast
      ? renderInspectedStudyArtifactHtml(studyStore, verifiedContrast)
      : null;
    if (inspectedMemContrast && !inspectedMemContrast.ok) {
      return {
        isError: true,
        securityReport: inspectedMemContrast.securityReport,
        content: [{ type: "text", text: `Contrast artifact "${res.contrastResourceUri}" blocked by static sandbox security inspection.` }],
      };
    }
    return {
      ...(verifiedContrast?._meta ? { _meta: verifiedContrast._meta } : {}),
      memoryEvent: res.event,
      snapshot: res.snapshot,
      ...(res.contrastResourceUri ? { contrastResourceUri: res.contrastResourceUri } : {}),
      ...(verifiedContrast ? { contrastArtifact: verifiedContrast } : {}),
      ...(inspectedMemContrast?.securityReport ? { securityReport: inspectedMemContrast.securityReport } : {}),
      jitCallouts: res.jitCallouts,
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              ok: true,
              event: res.event,
              summary: res.snapshot.summary,
              contrastResourceUri: res.contrastResourceUri || null,
              jitCalloutsCount: res.jitCallouts.length,
            },
            null,
            2
          ),
        },
        ...(inspectedMemContrast
          ? [
              {
                type: "resource",
                resource: {
                  uri: res.contrastResourceUri,
                  mimeType: MCP_APP_HTML_MIME,
                  text: inspectedMemContrast.html,
                },
              },
            ]
          : []),
      ],
    };
  }

  if (toolName === "get_memory_state") {
    if (!studyStore || typeof studyStore.getMemorySnapshot !== "function") {
      return { isError: true, content: [{ type: "text", text: "Study adaptive memory engine unavailable." }] };
    }
    const artifactId = String(args?.artifactId || args?.resourceUri || args?.uri || "").trim();
    const snapshot = studyStore.getMemorySnapshot(artifactId);
    return {
      snapshot,
      content: [
        {
          type: "text",
          text: JSON.stringify(snapshot, null, 2),
        },
      ],
    };
  }

  if (toolName === "create_contrast_artifact") {
    if (!studyStore || typeof studyStore.createContrastArtifact !== "function") {
      return { isError: true, content: [{ type: "text", text: "Study contrast artifact generator unavailable." }] };
    }
    const res = studyStore.createContrastArtifact({
      artifactId: typeof args?.artifactId === "string" ? args.artifactId : undefined,
      conceptAId: typeof args?.conceptAId === "string" ? args.conceptAId : undefined,
      conceptBId: typeof args?.conceptBId === "string" ? args.conceptBId : undefined,
    });
    if (!res.ok || !res.artifact) {
      return {
        isError: true,
        content: [{ type: "text", text: res.error || "Failed creating contrast artifact." }],
      };
    }
    const verifiedContrast =
      ensureVerifiedStudyArtifact(studyStore, res.resourceUri || res.artifact.uri) || res.artifact;
    const inspectedContrast = renderInspectedStudyArtifactHtml(studyStore, verifiedContrast);
    if (!inspectedContrast.ok) {
      return {
        isError: true,
        securityReport: inspectedContrast.securityReport,
        content: [{ type: "text", text: `Contrast artifact "${res.resourceUri}" blocked by static sandbox security inspection.` }],
      };
    }
    return {
      _meta: verifiedContrast._meta,
      resourceUri: res.resourceUri,
      contrastSpec: res.contrastSpec,
      artifact: verifiedContrast,
      ...(inspectedContrast.securityReport ? { securityReport: inspectedContrast.securityReport } : {}),
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              ok: true,
              resourceUri: res.resourceUri,
              contrastSpec: res.contrastSpec,
              ravVerified: Boolean(verifiedContrast.ravSummary?.verified),
              ravPassed: Boolean(verifiedContrast.ravSummary?.passed),
            },
            null,
            2
          ),
        },
        {
          type: "resource",
          resource: {
            uri: res.resourceUri,
            mimeType: MCP_APP_HTML_MIME,
            text: inspectedContrast.html,
          },
        },
      ],
    };
  }

  if (toolName === "inspect_artifact_security") {
    if (!studyStore || typeof studyStore.inspectArtifactSecurity !== "function") {
      return { isError: true, content: [{ type: "text", text: "Study security inspector unavailable." }] };
    }
    const report = studyStore.inspectArtifactSecurity({
      artifactId: typeof args?.artifactId === "string" ? args.artifactId : undefined,
      allowlistScriptOrigins: Array.isArray(args?.allowlistScriptOrigins) ? args.allowlistScriptOrigins : undefined,
      allowlistConnectOrigins: Array.isArray(args?.allowlistConnectOrigins) ? args.allowlistConnectOrigins : undefined,
      probeHtml: typeof args?.probeHtml === "string" ? args.probeHtml : undefined,
      probeTools: Array.isArray(args?.probeTools) ? args.probeTools : undefined,
      simulatePoisoning: args?.simulatePoisoning === true,
    });
    return {
      isError: report.blocked === true,
      securityReport: report,
      content: [{ type: "text", text: JSON.stringify(report, null, 2) }],
    };
  }

  return { isError: true, content: [{ type: "text", text: `Unknown built-in tool: ${toolName}` }] };
}

export function readBuiltinStudyResource(realRoot, uri, studyStore = null) {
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
      } catch (err) {
        if (err?.code !== "ENOENT") {
          console.warn(`[server-mcp] Failed reading tracker file ${f.name}:`, String(err?.message || err));
        }
      }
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

  if (isStudyArtifactUri(uri) && studyStore) {
    const artifact = ensureVerifiedStudyArtifact(studyStore, uri) || studyStore.getArtifact(uri);
    if (artifact) {
      const inspectedRes = renderInspectedStudyArtifactHtml(studyStore, artifact);
      if (!inspectedRes.ok) {
        return {
          isError: true,
          blocked: true,
          securityReport: inspectedRes.securityReport,
          contents: [],
        };
      }
      return {
        contents: [
          {
            uri: artifact.uri,
            name: artifact.title,
            mimeType: MCP_APP_HTML_MIME,
            text: inspectedRes.html,
            _meta: artifact._meta,
          },
        ],
      };
    }
  }

  return { contents: [] };
}
