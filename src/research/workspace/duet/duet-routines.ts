/**
 * Autonomous routine scheduling, cron/natural-language parsing, connector scoping,
 * HITL editable tool field helpers, and rolling quota enforcement.
 */

import { randomTokenBase64Url } from './duet-crypto.js';

export const ROUTINE_TEMPLATES = [
  {
    id: 'morning-brief-radar',
    title: 'Morning Workspace Brief & Priority Radar',
    description: 'Synthesize pending reviews, tracked signals, and today’s top 3 priorities.',
    scheduleKind: 'daily',
    scheduleValue: '07:30',
    targetRole: 'coordinator',
    notifyMode: 'always',
    topicScope: 'Workspace',
    allowedConnectors: ['kb', 'workspace'],
    goalPrompt:
      'Review active signal clusters, open items, and any scheduled workspace events. Write a crisp 3-item action plan for today and save a concise summary note.',
  },
  {
    id: 'evening-pyq-drill',
    title: 'Evening Remediation & Verification Run',
    description: 'Targeted synthesis or verification checks based on logged issues and open gaps.',
    scheduleKind: 'daily',
    scheduleValue: '20:00',
    targetRole: 'worker',
    notifyMode: 'non_empty',
    topicScope: 'Verification & Quality',
    allowedConnectors: ['kb'],
    goalPrompt:
      'Inspect recent logged issues and unresolved clusters in the KB. Generate concrete verification steps, edge-case checks, and concise remediation notes.',
  },
  {
    id: 'ga-banking-scan',
    title: 'Scheduled Knowledge & Feed Digest Scan',
    description: 'Check newly indexed knowledge sources every 6 hours and summarize actionable changes.',
    scheduleKind: 'interval',
    scheduleValue: '360',
    targetRole: 'synthesizer',
    notifyMode: 'if_findings',
    topicScope: 'Knowledge Digest',
    allowedConnectors: ['kb', 'web'],
    goalPrompt:
      'Scan the latest updates indexed in the knowledge base. Highlight only high-signal changes, open discrepancies, and concrete follow-ups.',
  },
  {
    id: 'workspace-study-sync',
    title: 'Calendar & Tasks Priority Alignment',
    description: 'Check upcoming Workspace schedule blocks and stage today’s next action block.',
    scheduleKind: 'daily',
    scheduleValue: '06:45',
    targetRole: 'coordinator',
    notifyMode: 'if_findings',
    topicScope: 'Schedule & Tasks',
    allowedConnectors: ['kb', 'workspace'],
    goalPrompt:
      'Read workspace/schedule_digest.json or calendar context if present, align today’s focus blocks, and queue the highest-leverage next task.',
  },
];

const WEEKDAY_NAMES_SHORT = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WEEKDAY_TOKEN_MAP: Record<string, number> = {
  '0': 0, '7': 0, sun: 0, sunday: 0,
  '1': 1, mon: 1, monday: 1,
  '2': 2, tue: 2, tues: 2, tuesday: 2,
  '3': 3, wed: 3, weds: 3, wednesday: 3,
  '4': 4, thu: 4, thur: 4, thurs: 4, thursday: 4,
  '5': 5, fri: 5, friday: 5,
  '6': 6, sat: 6, saturday: 6,
};
const MONTH_TOKEN_MAP: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function padTwo(n: number): string {
  return String(Math.max(0, Math.trunc(Number(n) || 0))).padStart(2, '0');
}

export function parseClockTimeString(raw = ''): { hour: number; minute: number; formatted: string } | null {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'noon') return { hour: 12, minute: 0, formatted: '12:00' };
  if (s === 'midnight') return { hour: 0, minute: 0, formatted: '00:00' };
  const ampm = s.match(/(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i);
  if (ampm) {
    let h = Number.parseInt(ampm[1], 10);
    const m = Math.max(0, Math.min(59, Number.parseInt(ampm[2] || '0', 10) || 0));
    const isPm = /^p/i.test(ampm[3]);
    if (h < 1 || h > 12) return null;
    if (isPm && h < 12) h += 12;
    if (!isPm && h === 12) h = 0;
    return { hour: h, minute: m, formatted: `${padTwo(h)}:${padTwo(m)}` };
  }
  const mil = s.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (mil) {
    const h = Number.parseInt(mil[1], 10);
    const m = Number.parseInt(mil[2], 10);
    return { hour: h, minute: m, formatted: `${padTwo(h)}:${padTwo(m)}` };
  }
  return null;
}

export function parseWeeklyScheduleValue(val = '') {
  const raw = String(val || '').trim().toLowerCase();
  const [leftPart, rightPart] = raw.includes('@')
    ? raw.split('@', 2)
    : [raw.replace(/\d{1,2}:\d{2}/, '').trim(), raw];
  const clock = parseClockTimeString(rightPart) || parseClockTimeString(raw) || { hour: 9, minute: 0, formatted: '09:00' };
  const tokens = String(leftPart || '')
    .split(/[\s,;/|&]+/)
    .map(t => t.trim())
    .filter(Boolean);
  const days = new Set<number>();
  for (const tok of tokens) {
    if (tok === 'weekdays' || tok === 'weekday') {
      [1, 2, 3, 4, 5].forEach(d => days.add(d));
    } else if (tok === 'weekends' || tok === 'weekend') {
      [0, 6].forEach(d => days.add(d));
    } else if (tok in WEEKDAY_TOKEN_MAP) {
      days.add(WEEKDAY_TOKEN_MAP[tok]);
    }
  }
  if (!days.size) days.add(1);
  const sorted = Array.from(days).sort((a, b) => a - b);
  const dayTokens = sorted.map(d => WEEKDAY_NAMES_SHORT[d]);
  return {
    days,
    dayTokens,
    hour: clock.hour,
    minute: clock.minute,
    formatted: `${dayTokens.join(',')}@${clock.formatted}`,
  };
}

export function parseMonthlyScheduleValue(val = '') {
  const raw = String(val || '').trim();
  const [leftPart, rightPart] = raw.includes('@')
    ? raw.split('@', 2)
    : [raw, ''];
  const dayNum = Number.parseInt(String(leftPart || '1').replace(/[^0-9]/g, ''), 10);
  const dom = Number.isFinite(dayNum) ? Math.max(1, Math.min(31, dayNum)) : 1;
  const clock = parseClockTimeString(rightPart) || parseClockTimeString(raw) || { hour: 9, minute: 0, formatted: '09:00' };
  return {
    dayOfMonth: dom,
    hour: clock.hour,
    minute: clock.minute,
    formatted: `${dom}@${clock.formatted}`,
  };
}

function parseCronTokenValue(
  rawToken: string,
  minVal: number,
  maxVal: number,
  namedMap: Record<string, number> | null = null,
  map7To0 = false
): number | null {
  const clean = String(rawToken || '').trim().toLowerCase();
  if (!clean) return null;
  if (namedMap && clean in namedMap) {
    const v = namedMap[clean];
    return map7To0 && v === 7 ? 0 : v;
  }
  if (!/^\d+$/.test(clean)) return null;
  let num = Number.parseInt(clean, 10);
  if (map7To0 && num === 7) num = 0;
  if (num < minVal || num > maxVal) return null;
  return num;
}

function parseCronField(
  fieldStr: string,
  minVal: number,
  maxVal: number,
  { namedMap = null, map7To0 = false }: { namedMap?: Record<string, number> | null; map7To0?: boolean } = {}
): { any: boolean; set: Set<number> } | null {
  const raw = String(fieldStr || '').trim().toLowerCase();
  if (!raw) return null;
  if (raw === '*') {
    const all = new Set<number>();
    for (let i = minVal; i <= maxVal; i++) all.add(i);
    return { any: true, set: all };
  }
  const out = new Set<number>();
  const parts = raw.split(',');
  for (const part of parts) {
    const seg = part.trim();
    if (!seg) return null;
    const slashParts = seg.split('/');
    if (slashParts.length > 2) return null;
    const rangePart = slashParts[0];
    const step = slashParts.length === 2 ? Number.parseInt(slashParts[1], 10) : 1;
    if (!Number.isFinite(step) || step < 1 || step > 59) return null;

    let start = minVal;
    let end = maxVal;
    if (rangePart !== '*') {
      if (rangePart.includes('-')) {
        const [aRaw, bRaw] = rangePart.split('-', 2);
        const a = parseCronTokenValue(aRaw, minVal, maxVal, namedMap, map7To0);
        const b = parseCronTokenValue(bRaw, minVal, maxVal, namedMap, map7To0);
        if (a === null || b === null || a > b) return null;
        start = a;
        end = b;
      } else {
        const single = parseCronTokenValue(rangePart, minVal, maxVal, namedMap, map7To0);
        if (single === null) return null;
        if (slashParts.length === 1) {
          out.add(single);
          continue;
        }
        start = single;
        end = maxVal;
      }
    }
    for (let v = start; v <= end; v += step) {
      out.add(v);
    }
  }
  if (!out.size) return null;
  return { any: false, set: out };
}

export function parseCronExpression(expr = '') {
  const fields = String(expr || '').trim().split(/\s+/).filter(Boolean);
  if (fields.length !== 5) return null;
  const minute = parseCronField(fields[0], 0, 59);
  const hour = parseCronField(fields[1], 0, 23);
  const dom = parseCronField(fields[2], 1, 31);
  const month = parseCronField(fields[3], 1, 12, { namedMap: MONTH_TOKEN_MAP });
  const dow = parseCronField(fields[4], 0, 6, { namedMap: WEEKDAY_TOKEN_MAP, map7To0: true });
  if (!minute || !hour || !dom || !month || !dow) return null;
  return {
    minute,
    hour,
    dom,
    month,
    dow,
    normalized: fields.join(' '),
  };
}

export function parseNaturalLanguageSchedule(inputText = '') {
  const raw = String(inputText || '').trim();
  if (!raw) {
    return { ok: false, error: 'Enter a schedule phrase such as "Every Friday at 3 PM" or "Every 90 minutes".' };
  }
  const low = raw.toLowerCase();

  const directCron = parseCronExpression(raw);
  if (directCron) {
    return {
      ok: true,
      scheduleKind: 'cron',
      scheduleValue: directCron.normalized,
      summary: `Cron (${directCron.normalized})`,
    };
  }

  if (/\b(webhook|http\s*post|api\s*trigger)\b/.test(low)) {
    return { ok: true, scheduleKind: 'webhook', scheduleValue: '', summary: 'Webhook trigger' };
  }
  if (/\b(on\s+(?:gmail|email|calendar|event)|when\s+(?:email|mail|event|calendar))\b/.test(low)) {
    return { ok: true, scheduleKind: 'event', scheduleValue: '', summary: 'Event-driven trigger' };
  }

  const intervalHourMatch = low.match(/\bevery\s+(\d{1,3})\s*(?:hours?|hrs?|h)\b/) || (/\bhourly\b/.test(low) ? ['', '1'] : null);
  if (intervalHourMatch) {
    const mins = Math.max(5, Math.min(10080, Number.parseInt(intervalHourMatch[1], 10) * 60));
    return {
      ok: true,
      scheduleKind: 'interval',
      scheduleValue: String(mins),
      summary: `Every ${intervalHourMatch[1]} hour(s) (${mins} min)`,
    };
  }
  const intervalMinMatch = low.match(/\bevery\s+(\d{1,4})\s*(?:minutes?|mins?|m)\b/);
  if (intervalMinMatch) {
    const mins = Math.max(5, Math.min(10080, Number.parseInt(intervalMinMatch[1], 10)));
    return {
      ok: true,
      scheduleKind: 'interval',
      scheduleValue: String(mins),
      summary: `Every ${mins} minutes`,
    };
  }

  let clock = parseClockTimeString(low);
  if (!clock) {
    if (/\bmorning\b/.test(low)) clock = { hour: 8, minute: 0, formatted: '08:00' };
    else if (/\bafternoon\b/.test(low)) clock = { hour: 15, minute: 0, formatted: '15:00' };
    else if (/\bevening\b/.test(low)) clock = { hour: 19, minute: 0, formatted: '19:00' };
    else if (/\bnight\b/.test(low)) clock = { hour: 21, minute: 0, formatted: '21:00' };
  }
  const resolvedClock = clock || { hour: 9, minute: 0, formatted: '09:00' };

  const monthlyMatch = low.match(/\b(?:monthly|every\s+month)(?:\s+on)?(?:\s+the)?\s*(\d{1,2})(?:st|nd|rd|th)?\b/)
    || low.match(/\bon\s+the\s+(\d{1,2})(?:st|nd|rd|th)\s+of\s+(?:every|each)\s+month\b/);
  if (monthlyMatch || /\bmonthly\b|\bevery\s+month\b/.test(low)) {
    const dom = monthlyMatch ? Math.max(1, Math.min(31, Number.parseInt(monthlyMatch[1], 10) || 1)) : 1;
    return {
      ok: true,
      scheduleKind: 'monthly',
      scheduleValue: `${dom}@${resolvedClock.formatted}`,
      summary: `Monthly on day ${dom} at ${resolvedClock.formatted}`,
    };
  }

  const matchedDays = new Set<number>();
  if (/\bweekdays?\b|\bmon\s*-\s*fri\b|\bmonday\s*(?:through|to|-)\s*friday\b/.test(low)) {
    [1, 2, 3, 4, 5].forEach(d => matchedDays.add(d));
  }
  if (/\bweekends?\b|\bsat\s*-\s*sun\b/.test(low)) {
    [0, 6].forEach(d => matchedDays.add(d));
  }
  const dayWords = low.match(/\b(?:sundays?|sun|mondays?|mon|tuesdays?|tues?|wednesdays?|weds?|thursdays?|thurs?|fridays?|fri|saturdays?|sat)\b/gi) || [];
  for (const w of dayWords) {
    const key = w.replace(/s$/i, '').toLowerCase();
    if (key in WEEKDAY_TOKEN_MAP) matchedDays.add(WEEKDAY_TOKEN_MAP[key]);
  }
  if (matchedDays.size > 0) {
    const sorted = Array.from(matchedDays).sort((a, b) => a - b).map(d => WEEKDAY_NAMES_SHORT[d]);
    return {
      ok: true,
      scheduleKind: 'weekly',
      scheduleValue: `${sorted.join(',')}@${resolvedClock.formatted}`,
      summary: `Weekly (${sorted.join(', ')}) at ${resolvedClock.formatted}`,
    };
  }

  if (/\bdaily\b|\bevery\s+day\b|\beach\s+day\b|\bevery\s+(?:morning|afternoon|evening|night)\b/.test(low) || clock) {
    return {
      ok: true,
      scheduleKind: 'daily',
      scheduleValue: resolvedClock.formatted,
      summary: `Daily at ${resolvedClock.formatted}`,
    };
  }

  return {
    ok: false,
    error: `Could not understand "${raw}". Try "Every Friday at 3 PM", "Weekdays at 08:30", "Monthly on the 1st at 9am", or "Every 90 minutes".`,
  };
}

export function normalizeRoutineEventSource(raw: any = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const providerRaw = String(src.provider || 'all').trim().toLowerCase();
  const provider = ['all', 'gmail', 'calendar', 'webhook'].includes(providerRaw) ? providerRaw : 'all';
  return {
    provider,
    query: String(src.query || '').trim().slice(0, 160),
    slot: String(src.slot || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32),
    sourceId: String(src.sourceId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64),
  };
}

export function getPackRoutineRoles(pack: any = null): Array<{ id: string; label: string }> {
  const custom = Array.isArray(pack?.workflows?.routineRoles) ? pack.workflows.routineRoles : [];
  if (custom.length > 0) {
    return custom
      .map((r: any) => ({
        id: String(r?.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32),
        label: String(r?.label || r?.id || '').trim().slice(0, 64),
      }))
      .filter((r: any) => r.id && r.label);
  }
  const base = [
    { id: 'coordinator', label: 'Project Coordinator' },
    { id: 'worker', label: 'Focused Worker' },
  ];
  if (pack?.id === 'sbi-po-2027') {
    return [
      ...base,
      { id: 'quant', label: 'Quant Specialist Worker' },
      { id: 'reasoning', label: 'Reasoning Specialist Worker' },
      { id: 'english', label: 'English Specialist Worker' },
      { id: 'synthesizer', label: 'GA / Briefing Synthesizer' },
      { id: 'critic', label: 'Review Critic' },
    ];
  }
  const roles = [...base, { id: 'synthesizer', label: 'Briefing Synthesizer' }, { id: 'critic', label: 'Review & QA Critic' }];
  const seen = new Set(roles.map(r => r.id));
  const slots = Array.isArray(pack?.workspaceSlots) ? pack.workspaceSlots : [];
  for (const s of slots) {
    const slug = String(s?.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const label = String(s?.shortLabel || s?.label || slug).trim().slice(0, 40);
    roles.push({ id: slug, label: `${label} Specialist` });
  }
  return roles;
}

export function getPackRoutineTemplates(pack: any = null) {
  const templates = pack?.workflows?.routineTemplates;
  return Array.isArray(templates) && templates.length ? templates : ROUTINE_TEMPLATES;
}

export function computeNextRoutineRunMs(routine: any, nowMs = Date.now()): number {
  if (!routine || routine.enabled === false || routine.enabled === 0) return 0;
  const kind = String(routine.scheduleKind || routine.schedule_kind || 'daily').toLowerCase();
  const val = String(routine.scheduleValue || routine.schedule_value || '').trim();
  if (kind === 'webhook' || kind === 'manual' || kind === 'event') return 0;
  if (kind === 'interval') {
    const mins = Math.max(5, Math.min(10080, Number.parseInt(val || '60', 10) || 60));
    return nowMs + mins * 60_000;
  }

  const tzOffsetMin = Number.isFinite(Number(routine.timezoneOffsetMin ?? routine.timezone_offset_min))
    ? Number(routine.timezoneOffsetMin ?? routine.timezone_offset_min)
    : 330;
  const offsetMs = tzOffsetMin * 60_000;
  const localNow = new Date(nowMs + offsetMs);

  if (kind === 'weekly') {
    const parsed = parseWeeklyScheduleValue(val);
    const baseYear = localNow.getUTCFullYear();
    const baseMonth = localNow.getUTCMonth();
    const baseDate = localNow.getUTCDate();
    for (let dayOffset = 0; dayOffset <= 8; dayOffset++) {
      const localTargetUtcMs = Date.UTC(baseYear, baseMonth, baseDate + dayOffset, parsed.hour, parsed.minute, 0, 0);
      const localDay = new Date(localTargetUtcMs).getUTCDay();
      if (!parsed.days.has(localDay)) continue;
      const candidateUtcMs = localTargetUtcMs - offsetMs;
      if (candidateUtcMs > nowMs + 5_000) return candidateUtcMs;
    }
    return 0;
  }

  if (kind === 'monthly') {
    const parsed = parseMonthlyScheduleValue(val);
    const baseYear = localNow.getUTCFullYear();
    const baseMonth = localNow.getUTCMonth();
    for (let monthOffset = 0; monthOffset <= 3; monthOffset++) {
      const probe = new Date(Date.UTC(baseYear, baseMonth + monthOffset, 1));
      const y = probe.getUTCFullYear();
      const m = probe.getUTCMonth();
      const maxDom = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      const dom = Math.min(parsed.dayOfMonth, maxDom);
      const candidateUtcMs = Date.UTC(y, m, dom, parsed.hour, parsed.minute, 0, 0) - offsetMs;
      if (candidateUtcMs > nowMs + 5_000) return candidateUtcMs;
    }
    return 0;
  }

  if (kind === 'cron') {
    const parsed = parseCronExpression(val);
    if (!parsed) return 0;
    const baseYear = localNow.getUTCFullYear();
    const baseMonth = localNow.getUTCMonth();
    const baseDate = localNow.getUTCDate();
    const sortedHours = Array.from(parsed.hour.set).sort((a, b) => a - b);
    const sortedMins = Array.from(parsed.minute.set).sort((a, b) => a - b);
    for (let dayOffset = 0; dayOffset <= 366; dayOffset++) {
      const d = new Date(Date.UTC(baseYear, baseMonth, baseDate + dayOffset, 0, 0, 0, 0));
      const month1 = d.getUTCMonth() + 1;
      if (!parsed.month.set.has(month1)) continue;
      const dom = d.getUTCDate();
      const dow = d.getUTCDay();
      const domOk = parsed.dom.set.has(dom);
      const dowOk = parsed.dow.set.has(dow);
      const dayMatches = (!parsed.dom.any && !parsed.dow.any) ? (domOk || dowOk) : (domOk && dowOk);
      if (!dayMatches) continue;
      for (const h of sortedHours) {
        for (const m of sortedMins) {
          const candidateUtcMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), dom, h, m, 0, 0) - offsetMs;
          if (candidateUtcMs > nowMs + 5_000) return candidateUtcMs;
        }
      }
    }
    return 0;
  }

  const match = val.match(/^(\d{1,2}):(\d{2})$/);
  const hour = match ? Math.max(0, Math.min(23, Number.parseInt(match[1], 10))) : 8;
  const minute = match ? Math.max(0, Math.min(59, Number.parseInt(match[2], 10))) : 0;
  const localTargetUtcMs = Date.UTC(
    localNow.getUTCFullYear(),
    localNow.getUTCMonth(),
    localNow.getUTCDate(),
    hour,
    minute,
    0,
    0
  );
  let targetUtcMs = localTargetUtcMs - offsetMs;
  if (targetUtcMs <= nowMs + 5_000) {
    targetUtcMs += 24 * 60 * 60_000;
  }
  return targetUtcMs;
}

export const SPECIALIST_THREAD_ROLES = [
  'quant',
  'reasoning',
  'english',
  'synthesizer',
  'critic',
];

const BUILT_IN_THREAD_ROLES = new Set(['coordinator', 'worker', ...SPECIALIST_THREAD_ROLES]);

export function resolveRoutineTargetRole(
  rawRole = 'worker',
  { defaultRole = 'worker', allowSide = false }: { defaultRole?: string; allowSide?: boolean } = {}
): string {
  const clean = String(rawRole || '').trim().toLowerCase();
  if (allowSide && clean === 'side') return 'side';
  if (BUILT_IN_THREAD_ROLES.has(clean)) return clean;
  if (/^[a-z][a-z0-9_-]{1,31}$/.test(clean) && clean !== 'side') return clean;
  return BUILT_IN_THREAD_ROLES.has(defaultRole) ? defaultRole : 'worker';
}

export function normalizeRoutineRunRecord(raw: any = {}, nowMs = Date.now()) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const runId = String(src.runId || src.run_id || `rrun_${randomTokenBase64Url(6)}`)
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
  const routineId = String(src.routineId || src.routine_id || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
  const threadId = String(src.threadId || src.thread_id || (routineId ? `routine-${routineId}` : '')).slice(0, 96);
  const targetRole = resolveRoutineTargetRole(src.targetRole || src.target_role || 'worker');
  const rawStatus = String(src.status || 'running').trim().toLowerCase();
  const status = ['running', 'completed', 'failed', 'abstained', 'waiting_approval'].includes(rawStatus)
    ? rawStatus
    : 'running';
  const startedAtMs = Number(src.startedAtMs || src.started_at_ms) || Date.parse(src.startedAt || src.started_at || '') || nowMs;
  const finishedAtMs = Number(src.finishedAtMs || src.finished_at_ms) || Date.parse(src.finishedAt || src.finished_at || '') || 0;
  const durationMs = finishedAtMs > 0 && startedAtMs > 0
    ? Math.max(0, finishedAtMs - startedAtMs)
    : Math.max(0, Number(src.durationMs ?? src.duration_ms ?? 0) || 0);
  let toolCalls: any[] = [];
  if (Array.isArray(src.toolCalls)) {
    toolCalls = src.toolCalls;
  } else if (typeof src.toolCallsJson === 'string' && src.toolCallsJson.trim()) {
    try { toolCalls = JSON.parse(src.toolCallsJson); } catch {}
  } else if (typeof src.tool_calls_json === 'string' && src.tool_calls_json.trim()) {
    try { toolCalls = JSON.parse(src.tool_calls_json); } catch {}
  }
  const outputText = String(src.outputText ?? src.output_text ?? '').slice(0, 48_000);
  return {
    runId: runId || `rrun_${nowMs.toString(36)}`,
    routineId,
    threadId,
    targetRole,
    jobId: String(src.jobId || src.job_id || '').slice(0, 80),
    triggerSource: String(src.triggerSource || src.trigger_source || 'schedule').slice(0, 48),
    status,
    startedAt: String(src.startedAt || src.started_at || new Date(startedAtMs).toISOString()),
    startedAtMs,
    finishedAt: finishedAtMs > 0 ? new Date(finishedAtMs).toISOString() : String(src.finishedAt || src.finished_at || ''),
    finishedAtMs,
    durationMs,
    modelUsed: String(src.modelUsed || src.model_used || '').slice(0, 80),
    summary: String(src.summary || outputText.slice(0, 260) || '').replace(/\s+/g, ' ').trim().slice(0, 280),
    outputText,
    toolCalls: Array.isArray(toolCalls) ? toolCalls.slice(0, 32) : [],
    findingsHash: String(src.findingsHash || src.findings_hash || '').slice(0, 80),
    deliveryStatus: String(src.deliveryStatus || src.delivery_status || 'pending').slice(0, 32),
    error: String(src.error || '').slice(0, 400),
  };
}

export function normalizeRoutineRecord(input: any, nowMs = Date.now(), opts: any = {}) {
  const id = String(input?.id || `rtn_${randomTokenBase64Url(6)}`)
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 48);
  const allowedKinds = ['daily', 'weekly', 'monthly', 'cron', 'interval', 'webhook', 'event', 'manual'];
  const rawKind = String(input?.scheduleKind || '').toLowerCase();
  const scheduleKind = allowedKinds.includes(rawKind) ? rawKind : 'daily';

  let scheduleValue = '';
  if (scheduleKind === 'interval') {
    scheduleValue = String(Math.max(5, Math.min(10080, Number.parseInt(input?.scheduleValue || '60', 10) || 60)));
  } else if (scheduleKind === 'daily') {
    scheduleValue = /^\d{1,2}:\d{2}$/.test(String(input?.scheduleValue || '')) ? String(input.scheduleValue) : '08:00';
  } else if (scheduleKind === 'weekly') {
    scheduleValue = parseWeeklyScheduleValue(input?.scheduleValue || 'mon@09:00').formatted;
  } else if (scheduleKind === 'monthly') {
    scheduleValue = parseMonthlyScheduleValue(input?.scheduleValue || '1@09:00').formatted;
  } else if (scheduleKind === 'cron') {
    const cron = parseCronExpression(input?.scheduleValue || '');
    scheduleValue = cron ? cron.normalized : '0 9 * * 1-5';
  }

  const enabled = input?.enabled !== false && input?.enabled !== 0;
  const timezoneOffsetMin = Number.isFinite(Number(input?.timezoneOffsetMin))
    ? Math.max(-720, Math.min(840, Math.trunc(Number(input.timezoneOffsetMin))))
    : 330;
  const targetRole = resolveRoutineTargetRole(input?.targetRole, { defaultRole: 'coordinator' });
  const notifyMode = ['always', 'non_empty', 'if_findings', 'never'].includes(
    String(input?.notifyMode || '').toLowerCase()
  )
    ? String(input.notifyMode).toLowerCase()
    : 'always';
  const allowedConnectors = normalizeAllowedConnectors(input?.allowedConnectors);
  const defaultScope = String(opts?.defaultTopicScope || 'General').trim().slice(0, 120) || 'General';
  const eventSource = normalizeRoutineEventSource(input?.eventSource);

  const normalized: any = {
    id: id || `rtn_${Date.now().toString(36)}`,
    title: String(input?.title || 'Autonomous Routine').trim().slice(0, 120) || 'Autonomous Routine',
    enabled,
    scheduleKind,
    scheduleValue,
    timezoneOffsetMin,
    goalPrompt: String(input?.goalPrompt || '').trim().slice(0, 4000),
    topicScope: String(input?.topicScope || defaultScope).trim().slice(0, 120),
    targetRole,
    allowedConnectors,
    notifyMode,
    eventSource,
    webhookSecret: String(input?.webhookSecret || '').trim().slice(0, 128),
    lastRunAt: String(input?.lastRunAt || ''),
    lastJobId: String(input?.lastJobId || ''),
    lastStatus: String(input?.lastStatus || ''),
    nextRunMs: 0,
    updatedAt: new Date(nowMs).toISOString(),
  };
  normalized.nextRunMs = computeNextRoutineRunMs(normalized, nowMs);
  return normalized;
}

export function shouldDeliverRoutineResult(notifyMode: string, text: string, toolCalls: any[] = [], opts: any = {}): boolean {
  const mode = String(notifyMode || 'always').toLowerCase();
  if (mode === 'never') return false;
  const clean = String(text || '').trim();
  if (/^(?:abstain|defer[_\s-]?wait|no[_\s-]?action[_\s-]?needed)\b\s*:?/i.test(clean)) {
    return false;
  }
  if (opts?.focusState === 'dnd' && mode !== 'always') {
    return false;
  }
  if (Array.isArray(opts?.recentHashes) && opts.findingHash && opts.recentHashes.includes(opts.findingHash)) {
    return false;
  }
  if (mode === 'non_empty') return clean.length > 0;
  if (mode === 'if_findings') {
    if (!clean) return false;
    return (Array.isArray(toolCalls) && toolCalls.length > 0) || clean.length >= 40;
  }
  return true;
}

export function validateEditedToolArgs(
  schema: any,
  rawArgsOrJson: any
): { ok: true; args: Record<string, any> } | { ok: false; error: string } {
  let parsed = rawArgsOrJson;
  if (typeof rawArgsOrJson === 'string') {
    const trimmed = rawArgsOrJson.trim();
    if (!trimmed) {
      parsed = {};
    } else {
      try {
        parsed = JSON.parse(trimmed);
      } catch (err: any) {
        return { ok: false, error: `Invalid JSON arguments: ${err?.message || 'parse error'}` };
      }
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Tool arguments must be a JSON object.' };
  }

  const out: Record<string, any> = { ...parsed };
  const props = schema && typeof schema.properties === 'object' ? schema.properties : {};
  const requiredList = Array.isArray(schema?.required) ? schema.required : [];

  for (const [key, propSchema] of Object.entries<any>(props)) {
    if (!(key in out) || out[key] === undefined) continue;
    const t = String(propSchema?.type || '').toLowerCase();
    const val = out[key];
    if (t === 'number' || t === 'integer') {
      if (typeof val === 'string' && val.trim() !== '') {
        const num = Number(val);
        if (!Number.isFinite(num)) {
          return { ok: false, error: `Field "${key}" must be a valid ${t}.` };
        }
        out[key] = t === 'integer' ? Math.trunc(num) : num;
      } else if (typeof val !== 'number' || !Number.isFinite(val)) {
        return { ok: false, error: `Field "${key}" must be a ${t}.` };
      }
    } else if (t === 'boolean') {
      if (typeof val === 'string') {
        if (val.toLowerCase() === 'true') out[key] = true;
        else if (val.toLowerCase() === 'false') out[key] = false;
        else return { ok: false, error: `Field "${key}" must be true or false.` };
      } else {
        out[key] = Boolean(val);
      }
    }
  }

  for (const reqKey of requiredList) {
    const val = out[reqKey];
    if (val === undefined || val === null || (typeof val === 'string' && !val.trim())) {
      return { ok: false, error: `Required field "${reqKey}" cannot be empty.` };
    }
  }

  return { ok: true, args: out };
}

export function buildEditableToolFields(schema: any, currentArgs: Record<string, any> = {}) {
  const props = schema && typeof schema.properties === 'object' ? schema.properties : {};
  const reqSet = new Set(Array.isArray(schema?.required) ? schema.required : []);
  const argObj = currentArgs && typeof currentArgs === 'object' ? currentArgs : {};
  const keys = Array.from(new Set([...Object.keys(props), ...Object.keys(argObj)]));
  return keys.map(name => {
    const def = props[name] && typeof props[name] === 'object' ? props[name] : {};
    const type = String(def.type || (typeof argObj[name] === 'number' ? 'number' : typeof argObj[name] === 'boolean' ? 'boolean' : typeof argObj[name] === 'object' ? 'json' : 'string')).toLowerCase();
    return {
      name,
      type,
      description: String(def.description || ''),
      required: reqSet.has(name),
      enumValues: Array.isArray(def.enum) ? def.enum : null,
      value: name in argObj ? argObj[name] : def.default ?? '',
    };
  });
}

export function summarizeTaskCounts(jobs: any[] = [], reminders: any[] = [], routines: any[] = []) {
  let needsApproval = 0;
  let running = 0;
  let completed = 0;
  for (const j of Array.isArray(jobs) ? jobs : []) {
    const status = String(j?.status || '').toLowerCase();
    if (status === 'waiting_approval' || status === 'paused_browser_takeover' || status === 'paused_resumable') needsApproval++;
    else if (status === 'running' || status === 'queued' || status === 'pending') running++;
    else if (status === 'completed' || status === 'done' || status === 'failed' || status === 'error') completed++;
  }
  const activeReminders = (Array.isArray(reminders) ? reminders : []).filter(
    r => String(r?.status || 'pending') === 'pending'
  ).length;
  const activeRoutines = (Array.isArray(routines) ? routines : []).filter(
    r => r && r.enabled !== false && r.enabled !== 0 && Number(r.nextRunMs || 0) > 0
  ).length;
  return {
    needsApproval,
    running,
    scheduled: activeReminders + activeRoutines,
    completed,
  };
}

export const DEFAULT_CONNECTOR_SCOPES = [
  { id: 'kb', label: 'Local Study KB', description: 'Search syllabus packs, Weak Radar & Topic Mastery' },
  { id: 'workspace', label: 'Google Workspace', description: 'Calendar, Gmail, Tasks & Drive notes' },
  { id: 'web', label: 'Web Browser', description: 'Public URL extraction & interactive steps' },
  { id: 'sandbox', label: 'Cloud VM & WASM Sandbox', description: 'Persistent workspace VM files, commands & isolated Python/JS runner' },
  { id: 'coding', label: 'Coding Worktree & LSP', description: 'Isolated git worktree sessions, dev toolchain, LSP diagnostics & PR creation' },
  { id: 'mcp', label: 'MCP Connectors', description: 'Connected external MCP tools' },
];

export function normalizeAllowedConnectors(raw: any): string[] {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(',').map(s => s.trim())
      : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of arr) {
    const clean = String(item || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_:*.-]/g, '')
      .slice(0, 64);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 16) break;
  }
  return out.includes('*') ? ['*'] : out;
}

export function isToolAllowedByConnectors(
  toolName = '',
  allowedConnectors: any = [],
  mcpBundle: any = null
): boolean {
  const cleanName = String(toolName || '').trim();
  if (!cleanName) return false;
  const scope = normalizeAllowedConnectors(allowedConnectors);
  if (!scope.length || scope.includes('*')) return true;

  const scopeSet = new Set(scope);
  if (scopeSet.has(cleanName.toLowerCase())) return true;

  if (cleanName.startsWith('ws_')) {
    return scopeSet.has('workspace') || scopeSet.has('workspace:*');
  }
  if (cleanName.startsWith('web_')) {
    return scopeSet.has('web') || scopeSet.has('browser') || scopeSet.has('web:*');
  }
  if (cleanName.startsWith('wasm_') || cleanName.startsWith('vm_')) {
    return scopeSet.has('sandbox') || scopeSet.has('wasm') || scopeSet.has('vm') || scopeSet.has('sandbox:*');
  }
  if (cleanName.startsWith('code_')) {
    return scopeSet.has('coding') || scopeSet.has('code') || scopeSet.has('sandbox') || scopeSet.has('coding:*');
  }
  if (cleanName === 'discover_mcp_tools') {
    if (scopeSet.has('mcp') || scopeSet.has('mcp:*')) return true;
    return scope.some(s => s.startsWith('mcp:'));
  }
  if (cleanName.startsWith('mcp__')) {
    if (scopeSet.has('mcp') || scopeSet.has('mcp:*')) return true;
    const mcpEntry = mcpBundle?.toolLookup?.get?.(cleanName);
    const serverId = String(
      mcpEntry?.connector?.id || mcpEntry?.connectorRow?.id || cleanName.split('__')[1] || ''
    )
      .trim()
      .toLowerCase();
    if (!serverId) return false;
    return scopeSet.has(`mcp:${serverId}`) || scopeSet.has(serverId);
  }
  return scopeSet.has('kb') || scopeSet.has('kb:*');
}

export function filterToolDeclarationsByScope({
  allowedConnectors = [],
  kbDeclarations = [],
  workspaceDeclarations = [],
  webDeclarations = [],
  sandboxDeclarations = [],
  codingDeclarations = [],
  mcpBundle = { declarations: [], toolLookup: new Map() },
}: {
  allowedConnectors?: any;
  kbDeclarations?: any[];
  workspaceDeclarations?: any[];
  webDeclarations?: any[];
  sandboxDeclarations?: any[];
  codingDeclarations?: any[];
  mcpBundle?: any;
} = {}) {
  const scope = normalizeAllowedConnectors(allowedConnectors);
  const unrestricted = !scope.length || scope.includes('*');
  if (unrestricted) {
    return {
      scope,
      unrestricted: true,
      kbDeclarations: Array.isArray(kbDeclarations) ? kbDeclarations : [],
      workspaceDeclarations: Array.isArray(workspaceDeclarations) ? workspaceDeclarations : [],
      webDeclarations: Array.isArray(webDeclarations) ? webDeclarations : [],
      sandboxDeclarations: Array.isArray(sandboxDeclarations) ? sandboxDeclarations : [],
      codingDeclarations: Array.isArray(codingDeclarations) ? codingDeclarations : [],
      mcpBundle: mcpBundle || { declarations: [], toolLookup: new Map() },
      allDeclarations: [
        ...(Array.isArray(kbDeclarations) ? kbDeclarations : []),
        ...(Array.isArray(workspaceDeclarations) ? workspaceDeclarations : []),
        ...(Array.isArray(webDeclarations) ? webDeclarations : []),
        ...(Array.isArray(sandboxDeclarations) ? sandboxDeclarations : []),
        ...(Array.isArray(codingDeclarations) ? codingDeclarations : []),
        ...(Array.isArray(mcpBundle?.declarations) ? mcpBundle.declarations : []),
      ],
    };
  }

  const nextKb = (Array.isArray(kbDeclarations) ? kbDeclarations : []).filter(d =>
    isToolAllowedByConnectors(d?.name, scope, mcpBundle)
  );
  const nextWs = (Array.isArray(workspaceDeclarations) ? workspaceDeclarations : []).filter(d =>
    isToolAllowedByConnectors(d?.name, scope, mcpBundle)
  );
  const nextWeb = (Array.isArray(webDeclarations) ? webDeclarations : []).filter(d =>
    isToolAllowedByConnectors(d?.name, scope, mcpBundle)
  );
  const nextSandbox = (Array.isArray(sandboxDeclarations) ? sandboxDeclarations : []).filter(d =>
    isToolAllowedByConnectors(d?.name, scope, mcpBundle)
  );
  const nextCoding = (Array.isArray(codingDeclarations) ? codingDeclarations : []).filter(d =>
    isToolAllowedByConnectors(d?.name, scope, mcpBundle)
  );
  const nextMcpDecls = (Array.isArray(mcpBundle?.declarations) ? mcpBundle.declarations : []).filter(d =>
    isToolAllowedByConnectors(d?.name, scope, mcpBundle)
  );
  const nextLookup = new Map();
  if (mcpBundle?.toolLookup instanceof Map) {
    for (const [k, v] of mcpBundle.toolLookup.entries()) {
      if (isToolAllowedByConnectors(k, scope, mcpBundle)) {
        nextLookup.set(k, v);
      }
    }
  }

  return {
    scope,
    unrestricted: false,
    kbDeclarations: nextKb,
    workspaceDeclarations: nextWs,
    webDeclarations: nextWeb,
    sandboxDeclarations: nextSandbox,
    codingDeclarations: nextCoding,
    mcpBundle: { declarations: nextMcpDecls, toolLookup: nextLookup },
    allDeclarations: [...nextKb, ...nextWs, ...nextWeb, ...nextSandbox, ...nextCoding, ...nextMcpDecls],
  };
}

export const DEFAULT_QUOTA_POLICY = {
  window5hMs: 5 * 60 * 60 * 1000,
  window24hMs: 24 * 60 * 60 * 1000,
  max5hTotal: 120,
  max24hTotal: 480,
  max5hAutonomous: 30,
  max24hAutonomous: 96,
  softWarnRatio: 0.7,
  throttleRatio: 0.9,
};

export interface QuotaLogEvent {
  ts: number;
  kind: 'autonomous' | 'interactive';
  model: string;
  routineId: string;
  role: string;
  creditKey?: string;
}

export function normalizeQuotaLog(rawEvents: any[] = [], nowMs = Date.now(), window24hMs = DEFAULT_QUOTA_POLICY.window24hMs): QuotaLogEvent[] {
  const cutoff = Number(nowMs) - Math.max(60_000, Number(window24hMs) || DEFAULT_QUOTA_POLICY.window24hMs);
  const arr = Array.isArray(rawEvents) ? rawEvents : [];
  const out: QuotaLogEvent[] = [];
  for (const ev of arr) {
    if (!ev || typeof ev !== 'object') continue;
    const ts = Number(ev.ts || 0);
    if (!Number.isFinite(ts) || ts < cutoff || ts > Number(nowMs) + 60_000) continue;
    const creditKey = String(ev.creditKey || '').trim().slice(0, 96);
    out.push({
      ts: Math.trunc(ts),
      kind: ev.kind === 'autonomous' ? 'autonomous' : 'interactive',
      model: String(ev.model || '').slice(0, 64),
      routineId: String(ev.routineId || '').slice(0, 48),
      role: String(ev.role || '').slice(0, 24),
      ...(creditKey ? { creditKey } : {}),
    });
  }
  out.sort((a, b) => a.ts - b.ts);
  return out.slice(-600);
}

export function recordQuotaEventToLog(rawEvents: any[] = [], evt: any = {}, nowMs = Date.now()): QuotaLogEvent[] {
  const list = normalizeQuotaLog(rawEvents, nowMs);
  const creditKey = String(evt?.creditKey || '').trim().slice(0, 96);
  if (creditKey && list.some(existing => existing.creditKey === creditKey)) {
    return list;
  }
  list.push({
    ts: Math.trunc(Number(evt?.ts || nowMs)),
    kind: evt?.kind === 'autonomous' ? 'autonomous' : 'interactive',
    model: String(evt?.model || '').slice(0, 64),
    routineId: String(evt?.routineId || '').slice(0, 48),
    role: String(evt?.role || '').slice(0, 24),
    ...(creditKey ? { creditKey } : {}),
  });
  return normalizeQuotaLog(list, nowMs);
}

export function summarizeQuotaUsage(rawEvents: any[] = [], policyInput: any = {}, nowMs = Date.now()) {
  const policy = { ...DEFAULT_QUOTA_POLICY, ...(policyInput || {}) };
  const events = normalizeQuotaLog(rawEvents, nowMs, policy.window24hMs);
  const cut5h = Number(nowMs) - policy.window5hMs;

  let used5hTotal = 0;
  let used5hAutonomous = 0;
  const used24hTotal = events.length;
  let used24hAutonomous = 0;
  let oldest5hTs = 0;

  for (const ev of events) {
    const isAuto = ev.kind === 'autonomous';
    if (isAuto) used24hAutonomous += 1;
    if (ev.ts >= cut5h) {
      used5hTotal += 1;
      if (isAuto) used5hAutonomous += 1;
      if (!oldest5hTs || ev.ts < oldest5hTs) oldest5hTs = ev.ts;
    }
  }

  const pct5hTotal = policy.max5hTotal > 0 ? used5hTotal / policy.max5hTotal : 0;
  const pct24hTotal = policy.max24hTotal > 0 ? used24hTotal / policy.max24hTotal : 0;
  const pct5hAutonomous = policy.max5hAutonomous > 0 ? used5hAutonomous / policy.max5hAutonomous : 0;
  const pct24hAutonomous = policy.max24hAutonomous > 0 ? used24hAutonomous / policy.max24hAutonomous : 0;
  const peakRatio = Math.max(pct5hTotal, pct24hTotal, pct5hAutonomous, pct24hAutonomous);

  const allowAutonomous =
    used5hAutonomous < policy.max5hAutonomous &&
    used24hAutonomous < policy.max24hAutonomous &&
    used5hTotal < policy.max5hTotal &&
    used24hTotal < policy.max24hTotal;

  let tier = 'nominal';
  if (!allowAutonomous || peakRatio >= 1) tier = 'exhausted';
  else if (peakRatio >= policy.throttleRatio) tier = 'throttled';
  else if (peakRatio >= policy.softWarnRatio) tier = 'conserving';

  return {
    used5hTotal,
    used5hAutonomous,
    used5hInteractive: Math.max(0, used5hTotal - used5hAutonomous),
    used24hTotal,
    used24hAutonomous,
    used24hInteractive: Math.max(0, used24hTotal - used24hAutonomous),
    max5hTotal: policy.max5hTotal,
    max24hTotal: policy.max24hTotal,
    max5hAutonomous: policy.max5hAutonomous,
    max24hAutonomous: policy.max24hAutonomous,
    pct5hTotal: Math.min(1, Number(pct5hTotal.toFixed(3))),
    pct5hAutonomous: Math.min(1, Number(pct5hAutonomous.toFixed(3))),
    pct24hTotal: Math.min(1, Number(pct24hTotal.toFixed(3))),
    pct24hAutonomous: Math.min(1, Number(pct24hAutonomous.toFixed(3))),
    peakRatio: Number(peakRatio.toFixed(3)),
    allowAutonomous,
    tier,
    nextReset5hMs: oldest5hTs ? oldest5hTs + policy.window5hMs : 0,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

const THINKING_RANK: Record<string, number> = { LOW: 1, MEDIUM: 2, HIGH: 3, XHIGH: 4 };

export function resolveQuotaAdaptiveThinking(
  requestedLevel = 'HIGH',
  quotaSummary: any = null,
  { isAutonomous = false }: { isAutonomous?: boolean } = {}
) {
  const cleanReq = ['LOW', 'MEDIUM', 'HIGH', 'XHIGH'].includes(String(requestedLevel || '').toUpperCase())
    ? String(requestedLevel).toUpperCase()
    : 'HIGH';
  if (!quotaSummary || typeof quotaSummary !== 'object') {
    return { effectiveRequestedLevel: cleanReq, throttled: false, reason: '' };
  }

  let capLevel = 'XHIGH';
  let reason = '';
  const autoPressure = Math.max(Number(quotaSummary.pct5hAutonomous || 0), Number(quotaSummary.pct24hAutonomous || 0));
  const totalPressure = Math.max(Number(quotaSummary.pct5hTotal || 0), Number(quotaSummary.pct24hTotal || 0));

  if (isAutonomous) {
    if (autoPressure >= 0.9 || totalPressure >= 0.9) {
      capLevel = 'LOW';
      reason = 'Autonomous quota conservation (>=90%): stepped reasoning down to LOW.';
    } else if (autoPressure >= 0.7 || totalPressure >= 0.7) {
      capLevel = 'MEDIUM';
      reason = 'Autonomous quota conservation (>=70%): stepped reasoning down to MEDIUM.';
    }
  } else if (totalPressure >= 0.9) {
    capLevel = 'MEDIUM';
    reason = 'Rolling quota conservation (>=90%): stepped reasoning down to MEDIUM.';
  }

  if (THINKING_RANK[cleanReq] > THINKING_RANK[capLevel]) {
    return { effectiveRequestedLevel: capLevel, throttled: true, reason };
  }
  return { effectiveRequestedLevel: cleanReq, throttled: false, reason: '' };
}
