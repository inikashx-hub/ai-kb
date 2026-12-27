import test from "node:test";
import assert from "node:assert/strict";
import {
  WORKSPACE_SLOTS,
  routeWorkspaceSlot,
  buildCalendarCreateRequest,
  buildGmailSendOrDraftRequest,
  buildMorningBriefPayload,
  buildScheduleDigest,
  buildWorkspaceWriteApprovalRequest,
  extractTransientWorkspaceTokens,
  executeWorkspaceProxyAction,
  executeMorningBriefSync,
  formatWorkspaceToolResultAsCitation,
} from "../web/lib/workspace-core.mjs";

test("workspace-core: exposes all 5 SBI PO slots and routes deterministically", () => {
  assert.deepEqual(
    WORKSPACE_SLOTS.map(s => s.id),
    ["reasoning", "maths", "english", "ga", "misc"]
  );
  assert.equal(routeWorkspaceSlot({ slot: "ga" }).slot, "ga");
  assert.equal(routeWorkspaceSlot({ topicScope: "sbi-po/english/adjectives" }).slot, "english");
  assert.equal(routeWorkspaceSlot({ topicScope: "Quantitative Aptitude DI", query: "ratio" }).slot, "maths");
  assert.equal(routeWorkspaceSlot({ query: "seating arrangement puzzle syllogism" }).slot, "reasoning");
  assert.equal(routeWorkspaceSlot({ query: "RBI monetary policy repo rate circular" }).slot, "ga");
  assert.equal(routeWorkspaceSlot({ query: "general weekly schedule" }).slot, "misc");
});

test("workspace-core: validates Calendar/Gmail request builders and sanitizes schedule digest", () => {
  assert.throws(() => buildCalendarCreateRequest({ summary: "" }), /summary/i);
  const calReq = buildCalendarCreateRequest({
    summary: "SBI PO Quant Speed Drill",
    startIso: "2026-12-13T09:00:00Z",
    endIso: "2026-12-13T09:45:00Z",
  });
  assert.equal(calReq.method, "POST");
  assert.equal(calReq.body.summary, "SBI PO Quant Speed Drill");

  const draftReq = buildGmailSendOrDraftRequest({
    mode: "draft",
    to: "mentor@example.com",
    subject: "Mock Analysis",
    bodyText: "Check Ratio mistakes.",
  });
  assert.match(draftReq.url, /\/drafts$/);
  assert.ok(draftReq.body.message.raw.length > 10);

  const brief = buildMorningBriefPayload({
    slotResults: {
      maths: { connected: true, events: [{ summary: "DI Practice", start: "2026-12-13T08:00:00Z" }] },
      ga: { connected: true, messages: [{ subject: "RBI Press Release", isExamAlert: true, accessToken: "secret-should-strip" }] },
      english: { connected: true, tasks: [{ title: "Revise Adjectives traps", status: "needsAction" }] },
    },
    weakTopics: ["Ratio & Proportion"],
  });
  const digest = buildScheduleDigest({
    slotStates: brief.slotSummaries,
    morningBrief: brief,
  });
  const serialized = JSON.stringify(digest);
  assert.ok(!serialized.includes("secret-should-strip"));
  assert.equal(digest.upcomingEvents.length, 1);
  assert.equal(digest.dueTasks.length, 1);
  assert.equal(digest.examAlerts.length, 1);
  assert.equal(digest.weakTopics[0], "Ratio & Proportion");
});

test("workspace-core: extracts transient tokens and enforces confirmation gate on writes", async () => {
  const hdrJson = JSON.stringify({
    maths: "ya29.maths-access-token-123456",
    invalidSlot: "ya29.ignored-slot-token-123456",
    ga: { accessToken: "ya29.object-must-be-ignored" },
    short: "too-short",
  });
  const parsed = extractTransientWorkspaceTokens({ headers: { "x-google-workspace-tokens": hdrJson } });
  assert.equal(parsed.maths, "ya29.maths-access-token-123456");
  assert.equal(parsed.ga, undefined);
  assert.equal(parsed.invalidSlot, undefined);

  // Unconfirmed write must reject
  await assert.rejects(
    () =>
      executeWorkspaceProxyAction({
        action: "ws_tasks_upsert",
        slot: "maths",
        args: { title: "Solve 20 DI sets" },
        confirmed: false,
        tokensMap: { maths: "ya29.maths-access-token-123456" },
        fetchFn: async () => new Response("{}", { status: 200 }),
      }),
    /confirmation/i
  );

  // Missing token reports clear reconnect/sign-in error
  await assert.rejects(
    () =>
      executeWorkspaceProxyAction({
        action: "ws_calendar_list_events",
        slot: "reasoning",
        tokensMap: { maths: "ya29.maths-access-token-123456" },
        fetchFn: async () => new Response("{}", { status: 200 }),
      }),
    /not signed in/i
  );

  // Confirmed write executes with Bearer token in Authorization header
  let authUsed = "";
  const writeRes = await executeWorkspaceProxyAction({
    action: "ws_tasks_upsert",
    slot: "maths",
    args: { title: "Solve 20 DI sets" },
    confirmed: true,
    tokensMap: { maths: "ya29.maths-access-token-123456" },
    fetchFn: async (_url, init) => {
      authUsed = init.headers.Authorization;
      return new Response(JSON.stringify({ id: "t-1", title: "Solve 20 DI sets", status: "needsAction" }), { status: 200 });
    },
  });
  assert.equal(authUsed, "Bearer ya29.maths-access-token-123456");
  assert.equal(writeRes.slot, "maths");
  assert.equal(writeRes.task.title, "Solve 20 DI sets");

  const approval = buildWorkspaceWriteApprovalRequest({
    callId: "c1",
    toolName: "ws_calendar_create_event",
    args: { slot: "reasoning", summary: "Puzzle Drill" },
    runtime: "express",
  });
  assert.equal(approval.kind, "mcp_write_approval");
  assert.equal(approval.pendingToolAction.category, "workspace");
});

test("workspace-core: executeMorningBriefSync aggregates across connected slots tolerating partial slot errors", async () => {
  const brief = await executeMorningBriefSync({
    tokensMap: {
      maths: "ya29.tok-maths-access-token-1",
      ga: "ya29.tok-ga-access-token-2",
    },
    weakTopics: ["Quant: Ratio"],
    fetchFn: async url => {
      if (String(url).includes("calendar")) {
        return new Response(JSON.stringify({ items: [{ id: "e1", summary: "Maths Mock", start: { dateTime: "2026-12-13T09:00:00Z" } }] }), { status: 200 });
      }
      if (String(url).includes("tasks")) {
        return new Response(JSON.stringify({ items: [{ id: "tk1", title: "Revise Tables", status: "needsAction" }] }), { status: 200 });
      }
      if (String(url).includes("messages")) {
        return new Response(JSON.stringify({ error: { message: "Forbidden" } }), { status: 403 });
      }
      return new Response("{}", { status: 200 });
    },
  });
  assert.equal(brief.slotSummaries.maths.connected, true);
  assert.equal(brief.slotSummaries.ga.connected, true);
  assert.ok(brief.calendarEvents.length >= 1);
  assert.ok(brief.tasksDue.length >= 1);
  assert.match(brief.slotSummaries.maths.error, /Forbidden/i);

  const cite = formatWorkspaceToolResultAsCitation({
    slot: "maths",
    toolName: "ws_calendar_list_events",
    textSummary: JSON.stringify(brief.calendarEvents),
    existingSources: [],
  });
  assert.equal(cite.citeKey, "S1");
  assert.equal(cite.addedSources[0].category, "Workspace · Maths");
});

test("workspace-core: Step 3 choice patches route ws_gmail_send_draft draftOnly to /drafts and append action footer", async () => {
  let calledUrl = "";
  const draftFallback = await executeWorkspaceProxyAction({
    action: "ws_gmail_send_draft",
    slot: "english",
    args: {
      to: "mentor@example.com",
      subject: "Essay Feedback",
      body: "Here is my draft intro.",
      draftOnly: true,
    },
    confirmed: true,
    tokensMap: { english: "ya29.english-access-token-999999" },
    fetchFn: async url => {
      calledUrl = String(url);
      return new Response(JSON.stringify({ id: "dr-1", message: { id: "msg-1" } }), { status: 200 });
    },
  });
  assert.match(calledUrl, /\/drafts$/);
  assert.equal(draftFallback.draftOnly, true);
  assert.equal(draftFallback.draftId, "dr-1");

  let rawBodySent = "";
  await executeWorkspaceProxyAction({
    action: "ws_gmail_create_draft",
    slot: "misc",
    args: {
      to: "peer@example.com",
      subject: "Study Sync",
      body: "Let us review GS2.",
      appendActionFooter: true,
    },
    confirmed: true,
    tokensMap: { misc: "ya29.misc-access-token-999999" },
    fetchFn: async (_url, init) => {
      const parsed = JSON.parse(String(init?.body || "{}"));
      rawBodySent = Buffer.from(parsed.message.raw, "base64url").toString("utf8");
      return new Response(JSON.stringify({ id: "dr-2" }), { status: 200 });
    },
  });
  assert.match(rawBodySent, /Next steps:/);
  assert.match(rawBodySent, /Review & follow up/);
});
