/**
 * Pure shared helpers for phone-off cloud background execution continuity,
 * exponential WebSocket reconnection, job settlement notifications,
 * and wake-up catch-up digests.
 *
 * Shared across Browser UI, Express server, Worker, and unit tests (no node:* imports).
 */

export const DEFAULT_CLOUD_JOB_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const DEFAULT_CLOUD_MAX_JOBS = 128;
export const DEFAULT_WAKE_CATCHUP_MIN_INTERVAL_MS = 3_000;

export interface HighlightMeta {
  priority: number;
  badge: string;
  actionLabel: string;
  url: string;
  summary: string;
}

export interface CatchupHighlight extends HighlightMeta {
  id: string;
  kind: string;
  status: string;
  threadId: string;
  modelUsed: string;
  updatedAt: string;
  updatedAtMs: number;
  error: string;
}

export interface MissedActivityBriefItem {
  id: string;
  status: string;
  badge: string;
  summary: string;
  actionLabel: string;
  url: string;
  threadId: string;
  updatedAtMs: number;
  kind: string;
  modelUsed: string;
}

export interface PhoneOffCatchupDigest {
  ok: true;
  checkedAt: string;
  checkedAtMs: number;
  sinceMs: number;
  offlineDurationMs: number;
  offlineDurationLabel: string;
  cloud: {
    runtime: 'worker' | 'express';
    alwaysOn: true;
    schedulerActive: boolean;
    checkpointing: boolean;
    uptimeSec: number;
    lastBootAtMs: number;
    retentionMs: number;
    retentionDays: number;
    maxJobs: number;
    nextWakeAtMs: number;
    nextWakeLabel: string;
    pushSubscriptionCount: number;
    pushReady: boolean;
    fallbackKeyCount: number;
    quotaCascadeReady: true;
    noWeeklyFreeze: true;
  };
  reaper: unknown;
  counts: {
    running: number;
    queued: number;
    pausedResumable: number;
    waitingApproval: number;
    completedSince: number;
    failedSince: number;
    totalCompleted: number;
    totalFailed: number;
  };
  needsAttention: boolean;
  recentHighlights: CatchupHighlight[];
}

export function parseSinceTimestampMs(raw: unknown = '', fallbackMs = 0): number {
  const safeFallback = Number.isFinite(Number(fallbackMs)) ? Math.max(0, Number(fallbackMs)) : 0;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.trunc(raw);
  const s = String(raw || '').trim();
  if (!s) return safeFallback;
  if (/^\d{10,16}$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : safeFallback;
  }
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : safeFallback;
}

export function computeReconnectBackoffMs(
  attempt = 0,
  { baseMs = 1500, maxMs = 30_000 }: { baseMs?: number; maxMs?: number } = {}
): number {
  const rawAttempt = Number(attempt);
  const safeAttempt = Math.max(0, Math.min(12, Math.trunc(Number.isFinite(rawAttempt) ? rawAttempt : 0)));
  const rawBase = Number(baseMs);
  const safeBase = Math.max(250, Number.isFinite(rawBase) && rawBase > 0 ? rawBase : 1500);
  const rawMax = Number(maxMs);
  const safeMax = Math.max(safeBase, Number.isFinite(rawMax) && rawMax > 0 ? rawMax : 30_000);
  return Math.min(safeMax, Math.round(safeBase * Math.pow(1.8, safeAttempt)));
}

export function shouldTriggerWakeCatchup({
  lastCatchupAtMs = 0,
  nowMs = Date.now(),
  minIntervalMs = DEFAULT_WAKE_CATCHUP_MIN_INTERVAL_MS,
}: {
  lastCatchupAtMs?: number;
  nowMs?: number;
  minIntervalMs?: number;
} = {}): boolean {
  const rawLast = Number(lastCatchupAtMs);
  const last = Number.isFinite(rawLast) ? rawLast : 0;
  const rawNow = Number(nowMs);
  const now = Number.isFinite(rawNow) && rawNow > 0 ? rawNow : Date.now();
  const rawGap = Number(minIntervalMs);
  const minGap = Math.max(500, Number.isFinite(rawGap) && rawGap > 0 ? rawGap : DEFAULT_WAKE_CATCHUP_MIN_INTERVAL_MS);
  if (!last || now < last) return true;
  return now - last >= minGap;
}

export function formatRelativeDurationShort(ms = 0): string {
  const clean = Math.max(0, Number.isFinite(Number(ms)) ? Number(ms) : 0);
  const totalSec = Math.round(clean / 1000);
  if (totalSec < 60) return `${Math.max(1, totalSec)}s`;
  const totalMin = Math.round(clean / 60_000);
  if (totalMin < 60) return `${totalMin}m`;
  const totalHrs = Math.floor(totalMin / 60);
  const remMins = totalMin % 60;
  if (totalHrs < 24) {
    return remMins > 0 && totalHrs < 12 ? `${totalHrs}h ${remMins}m` : `${totalHrs}h`;
  }
  const days = Math.floor(totalHrs / 24);
  const remHrs = totalHrs % 24;
  return remHrs > 0 && days < 7 ? `${days}d ${remHrs}h` : `${days}d`;
}

export function buildJobSettlementNotification({
  jobId = '',
  runId = '',
  threadId = '',
  status = 'done',
  text = '',
  error = '',
  modelUsed = '',
}: {
  jobId?: string;
  runId?: string;
  threadId?: string;
  status?: string;
  text?: string;
  error?: string;
  modelUsed?: string;
} = {}) {
  const cleanStatus = String(status || 'done').toLowerCase();
  const isSuccess = cleanStatus === 'done' || cleanStatus === 'completed';
  const snippetSource = isSuccess ? String(text || '') : String(error || 'Background task failed.');
  const compactSnippet = snippetSource.replace(/\s+/g, ' ').trim().slice(0, 180);
  const targetUrl = threadId
    ? `/?mode=home&thread=${encodeURIComponent(String(threadId))}`
    : '/?mode=tasks';

  return {
    title: isSuccess ? 'Cloud Task Completed' : 'Cloud Task Needs Attention',
    body: compactSnippet || (isSuccess ? 'Your background cloud task finished while you were away.' : 'A background cloud task stopped with an error.'),
    kind: isSuccess ? 'job_completed' : 'job_failed',
    url: targetUrl,
    threadId: String(threadId || ''),
    runId: String(runId || ''),
    jobId: String(jobId || ''),
    requiresInput: !isSuccess,
    extraPush: {
      modelUsed: String(modelUsed || ''),
      status: isSuccess ? 'done' : 'error',
    },
  };
}

export function computeNextScheduledWakeMs({
  reminders = [],
  routines = [],
  alarmAtMs = 0,
  fallbackIntervalMs = 20_000,
  nowMs = Date.now(),
}: {
  reminders?: ReadonlyArray<Record<string, unknown>>;
  routines?: ReadonlyArray<Record<string, unknown>>;
  alarmAtMs?: number;
  fallbackIntervalMs?: number;
  nowMs?: number;
} = {}): number {
  const rawNow = Number(nowMs);
  const now = Math.max(0, Number.isFinite(rawNow) && rawNow > 0 ? rawNow : Date.now());
  let earliest = Infinity;
  const rawAlarm = Number(alarmAtMs);
  const alarm = Number.isFinite(rawAlarm) ? rawAlarm : 0;
  if (alarm > now && alarm < earliest) earliest = alarm;

  for (const rem of Array.isArray(reminders) ? reminders : []) {
    if (!rem || typeof rem !== 'object') continue;
    const st = String(rem.status || 'pending').toLowerCase();
    if (st !== 'pending' && st !== 'scheduled') continue;
    const ts = parseSinceTimestampMs(rem.fireAtMs ?? rem.fire_at_ms ?? rem.dueAtMs ?? rem.dueAt, 0);
    if (ts > now && ts < earliest) earliest = ts;
  }

  for (const rt of Array.isArray(routines) ? routines : []) {
    if (!rt || typeof rt !== 'object') continue;
    if (rt.enabled === false || rt.enabled === 0) continue;
    const ts = parseSinceTimestampMs(rt.nextRunAtMs ?? rt.next_run_at_ms ?? rt.nextRunAt, 0);
    if (ts > now && ts < earliest) earliest = ts;
  }

  if (Number.isFinite(earliest)) return earliest;
  const rawFallback = Number(fallbackIntervalMs);
  const safeInterval = Math.max(5_000, Number.isFinite(rawFallback) && rawFallback > 0 ? rawFallback : 20_000);
  return now + safeInterval;
}

export function buildHighlightMeta(status = '', error = '', threadId = ''): HighlightMeta {
  const st = String(status || '').toLowerCase();
  const hasThread = Boolean(String(threadId || '').trim());
  const targetUrl = hasThread
    ? `/?mode=home&thread=${encodeURIComponent(String(threadId))}`
    : '/?mode=tasks';

  if (st === 'waiting_approval' || st === 'paused_approval' || st === 'paused_browser_takeover') {
    return {
      priority: 1,
      badge: 'Approval needed',
      actionLabel: hasThread ? 'Review & Approve' : 'Open Queue',
      url: targetUrl,
      summary: String(error || 'Waiting for your confirmation before continuing.').trim().slice(0, 140),
    };
  }
  if (st === 'error' || st === 'failed') {
    return {
      priority: 2,
      badge: 'Needs attention',
      actionLabel: hasThread ? 'Inspect Run' : 'Open Tasks',
      url: targetUrl,
      summary: String(error || 'Stopped with an error while you were away.').trim().slice(0, 140),
    };
  }
  if (st === 'paused_resumable') {
    return {
      priority: 3,
      badge: 'Checkpointed',
      actionLabel: 'Resume',
      url: targetUrl,
      summary: String(error || 'Saved safely during a restart and ready to continue.').trim().slice(0, 140),
    };
  }
  if (st === 'running') {
    return {
      priority: 4,
      badge: 'Running now',
      actionLabel: hasThread ? 'Watch Live' : 'View',
      url: targetUrl,
      summary: 'Executing in the cloud right now.',
    };
  }
  if (st === 'queued') {
    return {
      priority: 5,
      badge: 'Queued',
      actionLabel: hasThread ? 'Open Thread' : 'View',
      url: targetUrl,
      summary: 'Queued for the next cloud execution slot.',
    };
  }
  return {
    priority: 6,
    badge: 'Completed',
    actionLabel: hasThread ? 'Open Result' : 'View',
    url: targetUrl,
    summary: 'Finished in the cloud while you were away.',
  };
}

export function buildPhoneOffCatchupDigest({
  jobs = [],
  runs = [],
  sinceMs = 0,
  nowMs = Date.now(),
  uptimeSec = 0,
  schedulerActive = true,
  retentionMs = DEFAULT_CLOUD_JOB_TTL_MS,
  maxJobs = DEFAULT_CLOUD_MAX_JOBS,
  lastBootAtMs = 0,
  reaperStats = null,
  runtime = 'express',
  nextWakeAtMs = 0,
  pushSubscriptionCount = 0,
  fallbackKeyCount = 0,
  checkpointing = true,
}: {
  jobs?: ReadonlyArray<Record<string, unknown>>;
  runs?: ReadonlyArray<Record<string, unknown>>;
  sinceMs?: number;
  nowMs?: number;
  uptimeSec?: number;
  schedulerActive?: boolean;
  retentionMs?: number;
  maxJobs?: number;
  lastBootAtMs?: number;
  reaperStats?: unknown;
  runtime?: string;
  nextWakeAtMs?: number;
  pushSubscriptionCount?: number;
  fallbackKeyCount?: number;
  checkpointing?: boolean;
} = {}): PhoneOffCatchupDigest {
  const safeJobs = Array.isArray(jobs) ? jobs : [];
  const safeRuns = Array.isArray(runs) ? runs : [];
  const rawSince = Number(sinceMs);
  const cutoff = Number.isFinite(rawSince) ? Math.max(0, rawSince) : 0;
  const rawNow = Number(nowMs);
  const now = Math.max(cutoff, Number.isFinite(rawNow) && rawNow > 0 ? rawNow : Date.now());

  const counts = {
    running: 0,
    queued: 0,
    pausedResumable: 0,
    waitingApproval: 0,
    completedSince: 0,
    failedSince: 0,
    totalCompleted: 0,
    totalFailed: 0,
  };

  const MAX_HIGHLIGHTS = 12;
  const recentHighlights: CatchupHighlight[] = [];
  const seenIds = new Set<string>();

  const insertHighlight = (entry: CatchupHighlight) => {
    const compare = (a: CatchupHighlight, b: CatchupHighlight) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return (b.updatedAtMs || 0) - (a.updatedAtMs || 0);
    };
    if (recentHighlights.length >= MAX_HIGHLIGHTS && compare(entry, recentHighlights[recentHighlights.length - 1]) >= 0) {
      return;
    }
    let idx = recentHighlights.length;
    while (idx > 0 && compare(entry, recentHighlights[idx - 1]) < 0) {
      idx -= 1;
    }
    recentHighlights.splice(idx, 0, entry);
    if (recentHighlights.length > MAX_HIGHLIGHTS) {
      recentHighlights.pop();
    }
  };

  const recordActivityItem = (item: Record<string, unknown>, idCandidates: string[], displayId: string) => {
    const nonEmptyIds = idCandidates.filter(Boolean);
    if (nonEmptyIds.some(candidate => seenIds.has(candidate))) return;
    for (const candidate of nonEmptyIds) seenIds.add(candidate);

    const st = String(item.status || '').toLowerCase();
    const updatedMs = parseSinceTimestampMs(item.updatedAtMs ?? item.updatedAt, 0);
    const isNewSince = cutoff === 0 ? true : updatedMs >= cutoff;
    const isApprovalWait = st === 'waiting_approval' || st === 'paused_approval' || st === 'paused_browser_takeover';

    if (st === 'running') counts.running += 1;
    else if (st === 'queued') counts.queued += 1;
    else if (st === 'paused_resumable') counts.pausedResumable += 1;
    else if (isApprovalWait) counts.waitingApproval += 1;
    else if (st === 'done' || st === 'completed') {
      counts.totalCompleted += 1;
      if (isNewSince) counts.completedSince += 1;
    } else if (st === 'error' || st === 'failed') {
      counts.totalFailed += 1;
      if (isNewSince) counts.failedSince += 1;
    }

    if (isNewSince || st === 'running' || st === 'queued' || st === 'paused_resumable' || isApprovalWait) {
      const threadId = String(item.threadId || '');
      const errText = String(item.error || '').slice(0, 160);
      const meta = buildHighlightMeta(st, errText, threadId);
      insertHighlight({
        id: displayId,
        kind: String(item.kind || 'chat'),
        status: st,
        threadId,
        modelUsed: String(item.modelUsed || ''),
        updatedAt: String(item.updatedAt || ''),
        updatedAtMs: updatedMs,
        error: errText,
        badge: meta.badge,
        summary: meta.summary,
        actionLabel: meta.actionLabel,
        url: meta.url,
        priority: meta.priority,
      });
    }
  };

  for (const job of safeJobs) {
    if (!job || typeof job !== 'object') continue;
    const jobId = String(job.jobId || '').trim();
    const rawId = String(job.id || '').trim();
    const runId = String(job.runId || '').trim();
    const displayId = jobId || rawId || runId;
    recordActivityItem(job, [jobId, rawId, runId], displayId);
  }

  for (const run of safeRuns) {
    if (!run || typeof run !== 'object') continue;
    const jobId = String(run.jobId || '').trim();
    const runId = String(run.runId || '').trim();
    const rawId = String(run.id || '').trim();
    const displayId = runId || jobId || rawId;
    recordActivityItem(run, [jobId, runId, rawId], displayId);
  }

  const needsAttention = counts.waitingApproval > 0 || counts.failedSince > 0 || counts.pausedResumable > 0;
  const offlineDurationMs = cutoff > 0 && now > cutoff ? now - cutoff : 0;
  const rawWake = Number(nextWakeAtMs);
  const wakeMs = Number.isFinite(rawWake) && rawWake > 0 ? rawWake : 0;
  const wakeDeltaMs = wakeMs > now ? wakeMs - now : 0;
  const safePushCount = Number.isFinite(Number(pushSubscriptionCount)) ? Math.max(0, Math.trunc(Number(pushSubscriptionCount))) : 0;
  const safeKeyCount = Number.isFinite(Number(fallbackKeyCount)) ? Math.max(0, Math.trunc(Number(fallbackKeyCount))) : 0;
  const safeRetentionMs = Math.max(60_000, Number.isFinite(Number(retentionMs)) && Number(retentionMs) > 0 ? Number(retentionMs) : DEFAULT_CLOUD_JOB_TTL_MS);
  const rawUptime = Number(uptimeSec);
  const safeUptimeSec = Number.isFinite(rawUptime) ? Math.max(0, Math.round(rawUptime)) : 0;
  const rawBoot = Number(lastBootAtMs);
  const safeLastBootAtMs = Number.isFinite(rawBoot) && rawBoot > 0 ? rawBoot : 0;
  const rawMaxJobs = Number(maxJobs);
  const safeMaxJobs = Math.max(2, Number.isFinite(rawMaxJobs) && rawMaxJobs > 0 ? Math.trunc(rawMaxJobs) : DEFAULT_CLOUD_MAX_JOBS);
  const normalizedRuntime = String(runtime || 'express').toLowerCase() === 'worker' ? 'worker' : 'express';

  return {
    ok: true,
    checkedAt: new Date(now).toISOString(),
    checkedAtMs: now,
    sinceMs: cutoff,
    offlineDurationMs,
    offlineDurationLabel: offlineDurationMs > 0 ? formatRelativeDurationShort(offlineDurationMs) : '',
    cloud: {
      runtime: normalizedRuntime,
      alwaysOn: true,
      schedulerActive: Boolean(schedulerActive),
      checkpointing: Boolean(checkpointing),
      uptimeSec: safeUptimeSec,
      lastBootAtMs: safeLastBootAtMs,
      retentionMs: safeRetentionMs,
      retentionDays: Math.max(1, Math.round(safeRetentionMs / 86_400_000)),
      maxJobs: safeMaxJobs,
      nextWakeAtMs: wakeMs,
      nextWakeLabel: wakeDeltaMs > 0 ? `in ${formatRelativeDurationShort(wakeDeltaMs)}` : '',
      pushSubscriptionCount: safePushCount,
      pushReady: safePushCount > 0,
      fallbackKeyCount: safeKeyCount,
      quotaCascadeReady: true,
      noWeeklyFreeze: true,
    },
    reaper: reaperStats || null,
    counts,
    needsAttention,
    recentHighlights: recentHighlights.slice(0, 12),
  };
}

export function buildMissedActivityBriefItems(
  digest: { recentHighlights?: ReadonlyArray<Record<string, unknown>> } | null = null,
  maxItems = 4
): MissedActivityBriefItem[] {
  if (!digest || typeof digest !== 'object') return [];
  const highlights = Array.isArray(digest.recentHighlights) ? digest.recentHighlights : [];
  const rawLimit = Number(maxItems);
  const limit = Math.max(1, Math.min(8, Math.trunc(Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 4)));
  const out: MissedActivityBriefItem[] = [];
  for (const h of highlights) {
    if (!h || typeof h !== 'object') continue;
    const meta = buildHighlightMeta(
      String(h.status || ''),
      String(h.error || h.summary || ''),
      String(h.threadId || '')
    );
    const rawUpdated = Number(h.updatedAtMs);
    out.push({
      id: String(h.id || ''),
      status: String(h.status || ''),
      badge: String(h.badge || meta.badge),
      summary: String(h.summary || meta.summary),
      actionLabel: String(h.actionLabel || meta.actionLabel),
      url: String(h.url || meta.url),
      threadId: String(h.threadId || ''),
      updatedAtMs: Number.isFinite(rawUpdated) && rawUpdated > 0 ? rawUpdated : 0,
      kind: String(h.kind || 'chat'),
      modelUsed: String(h.modelUsed || ''),
    });
    if (out.length >= limit) break;
  }
  return out;
}
