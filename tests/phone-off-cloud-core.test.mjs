import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CLOUD_JOB_TTL_MS,
  buildJobSettlementNotification,
  buildMissedActivityBriefItems,
  buildPhoneOffCatchupDigest,
  computeNextScheduledWakeMs,
  computeReconnectBackoffMs,
  formatRelativeDurationShort,
  parseSinceTimestampMs,
  shouldTriggerWakeCatchup,
} from '../web/lib/phone-off-cloud-core.mjs';

test('parseSinceTimestampMs handles ISO strings, ms numbers, numeric strings, and fallbacks', () => {
  assert.equal(parseSinceTimestampMs(1700000000000), 1700000000000);
  assert.equal(parseSinceTimestampMs('1700000005000'), 1700000005000);
  assert.equal(parseSinceTimestampMs('2026-12-01T00:00:00.000Z'), Date.parse('2026-12-01T00:00:00.000Z'));
  assert.equal(parseSinceTimestampMs('invalid', 1234), 1234);
  assert.equal(parseSinceTimestampMs('', 55), 55);
});

test('computeReconnectBackoffMs scales exponentially and clamps at maxMs', () => {
  assert.equal(computeReconnectBackoffMs(0, { baseMs: 1500, maxMs: 30000 }), 1500);
  assert.equal(computeReconnectBackoffMs(1, { baseMs: 1500, maxMs: 30000 }), 2700);
  assert.equal(computeReconnectBackoffMs(10, { baseMs: 1500, maxMs: 30000 }), 30000);
  assert.equal(computeReconnectBackoffMs(-5, { baseMs: 1000, maxMs: 10000 }), 1000);
});

test('shouldTriggerWakeCatchup respects minimum interval and clock rollback', () => {
  assert.equal(shouldTriggerWakeCatchup({ lastCatchupAtMs: 0, nowMs: 1000, minIntervalMs: 3000 }), true);
  assert.equal(shouldTriggerWakeCatchup({ lastCatchupAtMs: 5000, nowMs: 6000, minIntervalMs: 3000 }), false);
  assert.equal(shouldTriggerWakeCatchup({ lastCatchupAtMs: 5000, nowMs: 8000, minIntervalMs: 3000 }), true);
  assert.equal(shouldTriggerWakeCatchup({ lastCatchupAtMs: 9000, nowMs: 2000, minIntervalMs: 3000 }), true);
});

test('formatRelativeDurationShort formats seconds, minutes, hours, and days', () => {
  assert.equal(formatRelativeDurationShort(4_200), '4s');
  assert.equal(formatRelativeDurationShort(15 * 60_000), '15m');
  assert.equal(formatRelativeDurationShort(2 * 3_600_000 + 30 * 60_000), '2h 30m');
  assert.equal(formatRelativeDurationShort(3 * 86_400_000), '3d');
});

test('computeNextScheduledWakeMs selects earliest future alarm, reminder, or enabled routine', () => {
  const now = 1_700_000_000_000;
  assert.equal(
    computeNextScheduledWakeMs({
      nowMs: now,
      alarmAtMs: now + 90_000,
      reminders: [
        { status: 'done', fireAtMs: now + 5_000 },
        { status: 'pending', fireAtMs: now + 45_000 },
      ],
      routines: [
        { enabled: false, nextRunAtMs: now + 10_000 },
        { enabled: true, nextRunAtMs: now + 120_000 },
      ],
      fallbackIntervalMs: 20_000,
    }),
    now + 45_000
  );
  assert.equal(
    computeNextScheduledWakeMs({ nowMs: now, fallbackIntervalMs: 20_000 }),
    now + 20_000
  );
});

test('buildJobSettlementNotification builds deep-linked push payloads for success and error', () => {
  const okNote = buildJobSettlementNotification({
    jobId: 'job-1',
    runId: 'run-job-1',
    threadId: 'thr-abc',
    status: 'done',
    text: '  Finished   research brief   with 5 sources. ',
    modelUsed: 'gemini-2.5-flash',
  });
  assert.equal(okNote.kind, 'job_completed');
  assert.equal(okNote.requiresInput, false);
  assert.equal(okNote.url, '/?mode=home&thread=thr-abc');
  assert.equal(okNote.body, 'Finished research brief with 5 sources.');

  const errNote = buildJobSettlementNotification({
    jobId: 'job-2',
    status: 'error',
    error: 'Rate limit exhausted',
  });
  assert.equal(errNote.kind, 'job_failed');
  assert.equal(errNote.requiresInput, true);
  assert.equal(errNote.url, '/?mode=tasks');
  assert.equal(errNote.body, 'Rate limit exhausted');
});

test('buildPhoneOffCatchupDigest counts missed items, prioritizes approvals, and reports push/cascade readiness', () => {
  const nowMs = 1_700_010_000_000;
  const sinceMs = nowMs - 3_600_000;
  const digest = buildPhoneOffCatchupDigest({
    sinceMs,
    nowMs,
    uptimeSec: 7200,
    schedulerActive: true,
    runtime: 'worker',
    nextWakeAtMs: nowMs + 10 * 60_000,
    pushSubscriptionCount: 2,
    fallbackKeyCount: 4,
    retentionMs: DEFAULT_CLOUD_JOB_TTL_MS,
    maxJobs: 128,
    jobs: [
      { jobId: 'j1', status: 'done', threadId: 'thr-1', updatedAtMs: nowMs - 60_000, updatedAt: new Date(nowMs - 60_000).toISOString(), kind: 'chat' },
      { jobId: 'j2', status: 'done', updatedAtMs: sinceMs - 60_000, updatedAt: new Date(sinceMs - 60_000).toISOString(), kind: 'chat' },
      { jobId: 'j3', status: 'waiting_approval', threadId: 'thr-3', updatedAtMs: nowMs - 30_000, kind: 'chat' },
      { jobId: 'j4', status: 'paused_resumable', updatedAtMs: nowMs - 10_000, kind: 'chat' },
      { jobId: 'j5', status: 'error', updatedAtMs: nowMs - 20_000, error: 'timeout' },
    ],
    runs: [
      { runId: 'run-j1', jobId: 'j1', status: 'completed', updatedAtMs: nowMs - 60_000 }, // deduped with j1
      { runId: 'run-orphan', jobId: '', status: 'queued', updatedAtMs: nowMs - 5_000 },
    ],
  });

  assert.equal(digest.ok, true);
  assert.equal(digest.offlineDurationLabel, '1h');
  assert.equal(digest.counts.completedSince, 1);
  assert.equal(digest.counts.totalCompleted, 2);
  assert.equal(digest.counts.waitingApproval, 1);
  assert.equal(digest.counts.pausedResumable, 1);
  assert.equal(digest.counts.failedSince, 1);
  assert.equal(digest.counts.queued, 1);
  assert.equal(digest.needsAttention, true);
  assert.equal(digest.cloud.runtime, 'worker');
  assert.equal(digest.cloud.retentionDays, 7);
  assert.equal(digest.cloud.maxJobs, 128);
  assert.equal(digest.cloud.nextWakeLabel, 'in 10m');
  assert.equal(digest.cloud.pushReady, true);
  assert.equal(digest.cloud.pushSubscriptionCount, 2);
  assert.equal(digest.cloud.fallbackKeyCount, 4);
  assert.equal(digest.cloud.noWeeklyFreeze, true);

  const brief = buildMissedActivityBriefItems(digest, 3);
  assert.equal(brief.length, 3);
  assert.equal(brief[0].badge, 'Approval needed');
  assert.equal(brief[0].actionLabel, 'Review & Approve');
  assert.equal(brief[0].url, '/?mode=home&thread=thr-3');
  assert.equal(brief[1].badge, 'Needs attention');
  assert.equal(brief[2].badge, 'Checkpointed');
});

test('buildPhoneOffCatchupDigest P2: dedupes canonical IDs, aligns approval statuses, and caps top-12 highlights', () => {
  const nowMs = 1_700_050_000_000;
  const jobs = [
    { jobId: 'j-dup', runId: 'r-dup', status: 'paused_approval', updatedAtMs: nowMs - 1000 },
    ...Array.from({ length: 20 }, (_, i) => ({
      jobId: `j-${i}`,
      status: 'done',
      updatedAtMs: nowMs - (i + 1) * 1000,
    })),
  ];
  const runs = [
    { runId: 'r-dup', status: 'paused_approval', updatedAtMs: nowMs - 1000 }, // deduped by runId
    { runId: 'r-wait', jobId: 'j-wait', status: 'waiting_approval', updatedAtMs: nowMs - 500 },
  ];
  const digest = buildPhoneOffCatchupDigest({ jobs, runs, sinceMs: nowMs - 60_000, nowMs });
  assert.equal(digest.counts.waitingApproval, 2);
  assert.equal(digest.counts.totalCompleted, 20);
  assert.equal(digest.recentHighlights.length, 12);
  assert.equal(digest.recentHighlights[0].id, 'r-wait');
  assert.equal(digest.recentHighlights[1].id, 'j-dup');
});

test('phone-off-cloud P3: guards Infinity and NaN across backoff, wake, and digest numeric inputs', () => {
  assert.equal(parseSinceTimestampMs('', Number.POSITIVE_INFINITY), 0);
  assert.equal(Number.isFinite(computeReconnectBackoffMs(2, { baseMs: Number.POSITIVE_INFINITY, maxMs: Number.POSITIVE_INFINITY })), true);
  assert.equal(shouldTriggerWakeCatchup({ lastCatchupAtMs: Number.POSITIVE_INFINITY, nowMs: 10_000, minIntervalMs: Number.POSITIVE_INFINITY }), true);
  const nowMs = 1_700_000_000_000;
  assert.equal(computeNextScheduledWakeMs({ nowMs, alarmAtMs: Number.POSITIVE_INFINITY, fallbackIntervalMs: Number.POSITIVE_INFINITY }), nowMs + 20_000);
  const digest = buildPhoneOffCatchupDigest({
    nowMs,
    uptimeSec: Number.POSITIVE_INFINITY,
    lastBootAtMs: Number.POSITIVE_INFINITY,
    nextWakeAtMs: Number.POSITIVE_INFINITY,
    maxJobs: Number.POSITIVE_INFINITY,
  });
  assert.equal(digest.cloud.uptimeSec, 0);
  assert.equal(digest.cloud.lastBootAtMs, 0);
  assert.equal(digest.cloud.nextWakeAtMs, 0);
  assert.equal(digest.cloud.maxJobs, 128);
});


