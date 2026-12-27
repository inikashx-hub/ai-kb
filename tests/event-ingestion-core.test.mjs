import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCalendarSyncRequest,
  buildCalendarWatchRequest,
  buildGmailHistoryListRequest,
  buildGmailProfileRequest,
  buildGmailWatchRequest,
  computeEventDedupHash,
  decodePubSubPushMessage,
  evaluateGmailAlertEvent,
  extractGmailAddedMessageIds,
  normalizeCalendarSyncDelta,
  normalizeIngestedEvent,
  normalizeWebhookPayloadToEvent,
  normalizeWebhookSourceRecord,
  sanitizeShallowPayloadMeta,
} from "../web/lib/event-ingestion-core.mjs";
import {
  evaluateIngestedEventCandidate,
  evaluateProspectiveIntentions,
  mergeServerStudyState,
  normalizeProspectiveIntention,
} from "../web/lib/proactivity-core.mjs";

test("event-ingestion-core: sanitization, dedup hashes, and webhook normalization", () => {
  const safeMeta = sanitizeShallowPayloadMeta({
    portal: "IBPS",
    accessToken: "ya29.must-be-stripped",
    secretKey: "should-strip",
    score: 88,
    nested: { ignored: true },
  });
  assert.deepEqual(safeMeta, { portal: "IBPS", score: 88 });

  const source = normalizeWebhookSourceRecord({
    label: "SBI Mock Portal",
    subject: "Quant",
    topicTags: "ratio, di, prelims",
    defaultPriority: "high",
    targetRoutineId: "rtn-triage-1",
    autoTriage: true,
  });
  assert.ok(source.id.startsWith("wh-"));
  assert.deepEqual(source.topicTags, ["ratio", "di", "prelims"]);
  assert.equal(source.autoTriage, true);

  const evt1 = normalizeWebhookPayloadToEvent({
    source,
    body: {
      eventId: "ext-42",
      title: "Mock #7 Result Published",
      summary: "Accuracy dropped to 58% in Quant DI.",
      urgency: "urgent",
      apiToken: "strip-me",
    },
    nowMs: 1_765_000_000_000,
  });
  const evt2 = normalizeWebhookPayloadToEvent({
    source,
    body: {
      eventId: "ext-42",
      title: "Mock #7 Result Published",
    },
    nowMs: 1_765_000_050_000,
  });
  assert.equal(evt1.sourceKind, "webhook_event");
  assert.equal(evt1.urgency, "urgent");
  assert.equal(evt1.dedupHash, evt2.dedupHash);
  assert.equal(evt1.payloadMeta.apiToken, undefined);

  const hashA = computeEventDedupHash({ sourceKind: "gmail_alert", sourceId: "gmail:misc", externalId: "m1" });
  const hashB = computeEventDedupHash({ sourceKind: "gmail_alert", sourceId: "gmail:misc", externalId: "m2" });
  assert.notEqual(hashA, hashB);
});

test("event-ingestion-core: Gmail history extraction, Pub/Sub decoding, and alert classification", () => {
  assert.equal(buildGmailProfileRequest().url.endsWith("/users/me/profile"), true);
  assert.match(buildGmailHistoryListRequest({ startHistoryId: "9001" }).url, /startHistoryId=9001/);
  assert.throws(() => buildGmailHistoryListRequest({}), /startHistoryId/);

  const watchReq = buildGmailWatchRequest({ topicName: "projects/my-proj/topics/gmail-events" });
  assert.equal(watchReq.body.topicName, "projects/my-proj/topics/gmail-events");
  assert.throws(() => buildGmailWatchRequest({ topicName: "bad-topic" }), /Pub\/Sub/);

  const extracted = extractGmailAddedMessageIds({
    historyId: "9055",
    history: [
      {
        messagesAdded: [
          { message: { id: "m-inbox-1", labelIds: ["INBOX", "UNREAD"] } },
          { message: { id: "m-draft-1", labelIds: ["DRAFT"] } },
          { message: { id: "m-spam-1", labelIds: ["SPAM"] } },
          { message: { id: "m-inbox-1", labelIds: ["INBOX"] } },
        ],
      },
    ],
  });
  assert.deepEqual(extracted.messageIds, ["m-inbox-1"]);
  assert.equal(extracted.historyId, "9055");

  const b64Payload = Buffer.from(JSON.stringify({ emailAddress: "Student@Gmail.com", historyId: 9055 })).toString("base64url");
  const decoded = decodePubSubPushMessage({
    message: { data: b64Payload, messageId: "ps-1", publishTime: "2026-12-13T05:00:00Z" },
    subscription: "projects/p/subscriptions/s",
  });
  assert.equal(decoded.ok, true);
  assert.equal(decoded.emailAddress, "student@gmail.com");
  assert.equal(decoded.historyId, "9055");
  assert.equal(decodePubSubPushMessage({}).ok, false);
  const oversized = decodePubSubPushMessage({ message: { data: "A".repeat(16 * 1024 + 1) } });
  assert.equal(oversized.ok, false);
  assert.match(oversized.error || "", /maximum allowed size/i);

  const urgentEvt = evaluateGmailAlertEvent(
    {
      id: "msg-99",
      subject: "SBI PO Prelims Admit Card Released",
      from: "ibps@alerts.example.com",
      snippet: "Download admit card before exam date cutoff.",
      unread: true,
    },
    { slot: "misc" }
  );
  assert.equal(urgentEvt.sourceKind, "gmail_alert");
  assert.equal(urgentEvt.urgency, "urgent");
  assert.ok(urgentEvt.expectedUtility >= 0.85);
});

test("event-ingestion-core: Calendar syncToken requests, watch validation, and delta normalization", () => {
  const bootReq = buildCalendarSyncRequest({});
  assert.match(bootReq.url, /timeMin=/);
  assert.doesNotMatch(bootReq.url, /syncToken=/);

  const incReq = buildCalendarSyncRequest({ syncToken: "tok-123" });
  assert.match(incReq.url, /syncToken=tok-123/);

  assert.throws(
    () => buildCalendarWatchRequest({ channelId: "c1", address: "http://insecure.local/hook" }),
    /HTTPS/
  );
  const calWatch = buildCalendarWatchRequest({
    channelId: "cal-1",
    address: "https://study.example.com/api/edge/ingest/push/calendar",
    token: "secret-chan-tok",
  });
  assert.equal(calWatch.body.type, "web_hook");

  const nowMs = Date.parse("2026-12-13T06:00:00Z");
  const delta = normalizeCalendarSyncDelta(
    {
      nextSyncToken: "sync-next-2",
      items: [
        {
          id: "ev-cancelled",
          status: "cancelled",
          summary: "Quant Live Mock",
          start: { dateTime: "2026-12-13T12:00:00Z" },
        },
        {
          id: "ev-later",
          status: "confirmed",
          summary: "Monthly CA Review",
          start: { dateTime: "2026-12-20T09:00:00Z" },
        },
      ],
    },
    { slot: "maths", nowMs, emitEvents: true }
  );
  assert.equal(delta.nextSyncToken, "sync-next-2");
  assert.equal(delta.events.length, 2);
  assert.equal(delta.events[0].urgency, "urgent");
  assert.match(delta.events[0].title, /Cancelled/);
  assert.equal(delta.events[1].urgency, "normal");
});

test("proactivity-core: server state merging, new ingestion trigger types, and POSDP event gating", () => {
  const nowMs = 1_765_000_000_000;
  const gmailEvt = normalizeIngestedEvent(
    {
      sourceKind: "gmail_alert",
      sourceId: "gmail:misc",
      slotId: "misc",
      subject: "General",
      title: "Admit Card Out",
      summary: "SBI PO admit card live",
      urgency: "urgent",
      expectedUtility: 0.91,
      externalId: "gm-1",
      ingestedAtMs: nowMs - 60_000,
    },
    { nowMs }
  );

  const merged = mergeServerStudyState({
    telemetry: {
      dueCards: 12,
      mistakes: [{ subject: "Quant", topic: "Ratio", tag: "ratio" }],
      mocks: [{ title: "Mock 4", accuracyPct: 54 }],
    },
    trackerRadar: {
      mistakes: [
        { subject: "Quant", topic: "Ratio", tag: "ratio" }, // duplicate should dedupe
        { subject: "Reasoning", topic: "Seating", tag: "puzzles" },
      ],
      topTopics: [{ topic: "DI", subject: "Quant", count: 4 }],
    },
    scheduleDigest: {
      upcomingEvents: [{ summary: "Quant Mock", start: "2026-12-13T10:00:00Z" }],
    },
    ingestedEvents: [gmailEvt],
    nowMs,
  });

  assert.equal(merged.dueCards, 12);
  assert.equal(merged.mistakes.length, 2);
  assert.equal(merged.ingestedEvents.length, 1);

  const intention = normalizeProspectiveIntention({
    title: "Exam Gmail Alerts",
    triggerType: "gmail_alert",
    subject: "General",
    topicPattern: "admit card|exam",
    threshold: 1,
    cooldownHours: 12,
    targetRoutineId: "rtn-exam-brief",
  });
  assert.equal(intention.triggerType, "gmail_alert");
  assert.equal(intention.targetRoutineId, "rtn-exam-brief");

  // Alias mapping check
  assert.equal(normalizeProspectiveIntention({ triggerType: "schedule_gap" }).triggerType, "calendar_change");
  assert.equal(normalizeProspectiveIntention({ triggerType: "mock_score_drop" }).triggerType, "mock_dip");

  const evalAll = evaluateProspectiveIntentions({
    intentions: [intention],
    studyState: merged,
    focusState: "idle",
    nowMs,
  });
  assert.equal(evalAll.results.length, 1);
  assert.equal(evalAll.results[0].cueMatch.matched, true);
  assert.equal(evalAll.topIntervene?.intention.id, intention.id);

  // When user is idle -> INTERVENE_NOW; when in active_quiz -> QUEUE_OUTBOX_SILENT
  const idleDecision = evaluateIngestedEventCandidate({
    event: gmailEvt,
    intentions: [intention],
    focusState: "idle",
    nowMs,
  });
  assert.equal(idleDecision.posdp.decision, "INTERVENE_NOW");

  const quizDecision = evaluateIngestedEventCandidate({
    event: gmailEvt,
    intentions: [intention],
    focusState: "active_quiz",
    nowMs,
  });
  assert.equal(quizDecision.posdp.decision, "QUEUE_OUTBOX_SILENT");
});

test("event-ingestion-core P2: caps inspected payload keys and bounds webhook tags", () => {
  const manyInvalid = {};
  for (let i = 0; i < 120; i += 1) {
    manyInvalid[`secret_${i}`] = `val_${i}`;
  }
  manyInvalid.safeAfterCap = "should-not-be-reached";
  assert.deepEqual(sanitizeShallowPayloadMeta(manyInvalid, 4), {});

  const proto = { inheritedProp: "leak" };
  const withProto = Object.create(proto);
  withProto.okKey = "kept";
  assert.deepEqual(sanitizeShallowPayloadMeta(withProto, 4), { okKey: "kept" });

  const evt = normalizeWebhookPayloadToEvent({
    source: { id: "wh-tags", topicTags: ["a", "b"] },
    body: {
      title: "Tag Flood",
      tags: Array.from({ length: 100 }, (_, i) => `t${i}`),
    },
    nowMs: 1_765_000_000_000,
  });
  assert.equal(evt.topicTags.length, 10);
  assert.deepEqual(evt.topicTags.slice(0, 3), ["a", "b", "t0"]);

  const src = normalizeWebhookSourceRecord({ label: "Finite", lastEventAtMs: Number.POSITIVE_INFINITY });
  assert.equal(src.lastEventAtMs, 0);
  assert.match(buildGmailHistoryListRequest({ startHistoryId: "1", maxResults: 12.7 }).url, /maxResults=12(&|$)/);
  assert.match(buildCalendarSyncRequest({ syncToken: "t", maxResults: 22.9 }).url, /maxResults=22(&|$)/);
  assert.equal(buildCalendarWatchRequest({ channelId: "c", address: "https://example.com/hook", ttlSec: 600.9 }).body.params.ttl, "600");
});


