/**
 * Pure runtime-agnostic Google Workspace 5-slot router, REST request builders,
 * Morning Brief & Schedule Digest builders, and Gemini Function Declarations.
 * Shared across Browser UI, Express server, Cloudflare Worker, and unit tests.
 */

import { bytesToBase64Url, utf8ToBytes } from './duet-core.mjs';
import { mergeToolSources } from './project-core.mjs';

export const WORKSPACE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/tasks',
];

export const WORKSPACE_SLOTS = [
  {
    id: 'reasoning',
    label: 'Reasoning',
    shortLabel: 'Reasoning',
    accent: '#8b5cf6',
    description: 'Puzzles, Seating Arrangement, Syllogisms, Critical Reasoning & Logic',
    defaultSubjects: ['reasoning', 'logic', 'puzzle'],
    keywords: [
      'reasoning', 'puzzle', 'seating', 'syllogism', 'inequality', 'blood relation',
      'direction sense', 'coding decoding', 'input output', 'alphanumeric',
      'critical reasoning', 'assumption', 'inference', 'course of action', 'order and ranking',
    ],
  },
  {
    id: 'maths',
    label: 'Maths & Quant',
    shortLabel: 'Maths',
    accent: '#3b82f6',
    description: 'Quantitative Aptitude, DI Sets, Arithmetic, Quadratic & Approximation',
    defaultSubjects: ['maths', 'quant', 'quantitative', 'arithmetic', 'di'],
    keywords: [
      'math', 'maths', 'quant', 'quantitative', 'arithmetic', 'data interpretation',
      'percentage', 'ratio', 'profit', 'loss', 'interest', 'si', 'ci', 'time and work',
      'time speed distance', 'tsd', 'boat', 'mixture', 'alligation', 'permutation',
      'combination', 'probability', 'mensuration', 'quadratic', 'number series', 'approximation',
    ],
  },
  {
    id: 'english',
    label: 'English',
    shortLabel: 'English',
    accent: '#10b981',
    description: 'Grammar, Adjectives/Verbs, RC Passages, Cloze Test, Para Jumbles & Vocab',
    defaultSubjects: ['english', 'grammar', 'vocab', 'rc'],
    keywords: [
      'english', 'grammar', 'adjective', 'adverb', 'preposition', 'conjunction',
      'tense', 'subject verb', 'error spotting', 'phrase replacement', 'cloze',
      'para jumble', 'parajumble', 'reading comprehension', 'vocabulary', 'synonym',
      'antonym', 'idiom', 'editorial', 'essay', 'letter',
    ],
  },
  {
    id: 'ga',
    label: 'General Awareness',
    shortLabel: 'GA',
    accent: '#f59e0b',
    description: 'Banking Awareness, RBI/SEBI/NABARD Circulars, Financial News & Current Affairs',
    defaultSubjects: ['ga', 'general awareness', 'banking', 'economy', 'current affairs'],
    keywords: [
      'general awareness', 'banking awareness', 'current affairs', 'rbi', 'sebi', 'nabard',
      'sbi po', 'ibps', 'monetary policy', 'repo rate', 'inflation', 'gdp', 'budget',
      'economic survey', 'psl', 'priority sector', 'basel', 'npa', 'upi', 'npci',
      'fiscal', 'financial', 'ga ', 'static gk',
    ],
  },
  {
    id: 'misc',
    label: 'Miscellaneous',
    shortLabel: 'Misc',
    accent: '#64748b',
    description: 'Master Schedule, Mock Scoreboard, Admin Notices & Fallback Inbox',
    defaultSubjects: ['misc', 'miscellaneous', 'general', 'schedule', 'admin'],
    keywords: [
      'misc', 'miscellaneous', 'schedule', 'mock', 'admit card', 'scorecard',
      'timetable', 'reminder', 'admin', 'descriptive', 'interview', 'gd', 'psychometric',
    ],
  },
];

const SLOT_MAP = new Map(WORKSPACE_SLOTS.map(s => [s.id, s]));

export const WORKSPACE_READ_TOOLS = new Set([
  'ws_calendar_list_events',
  'ws_gmail_search_messages',
  'ws_drive_search_files',
  'ws_drive_read_file',
  'ws_tasks_list',
  'ws_morning_brief_sync',
]);

export const WORKSPACE_WRITE_TOOLS = new Set([
  'ws_calendar_create_event',
  'ws_gmail_create_draft',
  'ws_gmail_send_draft',
  'ws_drive_save_note',
  'ws_tasks_upsert',
]);

export const WORKSPACE_TOOL_NAMES = new Set([
  ...WORKSPACE_READ_TOOLS,
  ...WORKSPACE_WRITE_TOOLS,
]);

export function isWorkspaceTool(name = '') {
  return WORKSPACE_TOOL_NAMES.has(String(name || '').trim());
}

export function isWorkspaceWriteTool(name = '') {
  return WORKSPACE_WRITE_TOOLS.has(String(name || '').trim());
}

export function normalizeWorkspaceSlotId(rawSlot = '') {
  const s = String(rawSlot || '').trim().toLowerCase();
  if (!s || s === 'auto') return '';
  if (s === 'reasoning' || s === 'reason' || s === 'lr') return 'reasoning';
  if (s === 'maths' || s === 'math' || s === 'quant' || s === 'qa' || s === 'di') return 'maths';
  if (s === 'english' || s === 'eng' || s === 'verbal' || s === 'rc') return 'english';
  if (s === 'ga' || s === 'general_awareness' || s === 'general-awareness' || s === 'banking' || s === 'awareness') return 'ga';
  if (s === 'misc' || s === 'miscellaneous' || s === 'other' || s === 'default') return 'misc';
  return SLOT_MAP.has(s) ? s : '';
}

export function getSlotConfig(slotId = 'misc') {
  const norm = normalizeWorkspaceSlotId(slotId) || 'misc';
  return SLOT_MAP.get(norm) || SLOT_MAP.get('misc');
}

/**
 * Deterministic 5-slot router:
 *   1) explicit `slot`
 *   2) explicit `subject` or `topicScope`
 *   3) keyword match on `query` (ordered Reasoning -> Maths -> English -> GA -> Misc)
 *   4) default `'misc'`
 */
export function routeWorkspaceSlot({
  slot = '',
  subject = '',
  topicScope = '',
  query = '',
  connectedSlots = null,
} = {}) {
  const connectedSet = connectedSlots
    ? new Set((Array.isArray(connectedSlots) ? connectedSlots : Object.keys(connectedSlots)).map(normalizeWorkspaceSlotId).filter(Boolean))
    : null;

  const finalize = (slotId, reason) => {
    const cfg = getSlotConfig(slotId);
    const isConnected = connectedSet ? connectedSet.has(cfg.id) : false;
    return {
      slot: cfg.id,
      label: cfg.label,
      reason,
      connected: isConnected,
    };
  };

  const explicit = normalizeWorkspaceSlotId(slot);
  if (explicit) return finalize(explicit, 'explicit_slot');

  const subjNorm = normalizeWorkspaceSlotId(subject);
  if (subjNorm) return finalize(subjNorm, 'subject');

  function matchesSlotKeyword(hay, rawKw) {
    const kw = String(rawKw || '').trim().toLowerCase();
    if (!kw) return false;
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (kw.length <= 4) {
      return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`).test(hay);
    }
    return new RegExp(`(?:^|[^a-z0-9])${escaped}`).test(hay);
  }

  const subjHay = `${subject || ''} ${topicScope || ''}`.toLowerCase();
  if (subjHay.trim()) {
    for (const def of WORKSPACE_SLOTS) {
      if (def.id === 'misc') continue;
      if (def.defaultSubjects.some(ds => matchesSlotKeyword(subjHay, ds)) || def.keywords.some(kw => matchesSlotKeyword(subjHay, kw))) {
        return finalize(def.id, 'topic_scope');
      }
    }
  }

  const queryHay = String(query || '').toLowerCase();
  if (queryHay.trim()) {
    for (const def of WORKSPACE_SLOTS) {
      if (def.id === 'misc') continue;
      if (def.keywords.some(kw => matchesSlotKeyword(queryHay, kw))) {
        return finalize(def.id, 'query_keyword');
      }
    }
  }

  return finalize('misc', 'default_misc');
}

// ---------------------------------------------------------------------------
// Google Workspace API Request Builders & Normalizers (Calendar / Gmail / Drive / Tasks)
// ---------------------------------------------------------------------------

export function buildCalendarListRequest({
  timeMin = '',
  timeMax = '',
  maxResults = 15,
  q = '',
} = {}) {
  const now = new Date();
  const start = timeMin || new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0)).toISOString();
  const end = timeMax || new Date(Date.parse(start) + 7 * 24 * 60 * 60 * 1000).toISOString();
  const params = new URLSearchParams({
    singleEvents: 'true',
    orderBy: 'startTime',
    timeMin: start,
    timeMax: end,
    maxResults: String(Math.max(1, Math.min(50, Number(maxResults) || 15))),
  });
  if (q && String(q).trim()) params.set('q', String(q).trim().slice(0, 200));
  return {
    method: 'GET',
    url: `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
  };
}

export function normalizeCalendarEventItem(item = {}, slot = 'misc') {
  const startRaw = item?.start?.dateTime || item?.start?.date || '';
  const endRaw = item?.end?.dateTime || item?.end?.date || '';
  return {
    id: String(item?.id || ''),
    slot: normalizeWorkspaceSlotId(slot) || 'misc',
    summary: String(item?.summary || '(Untitled event)').slice(0, 240),
    description: String(item?.description || '').slice(0, 800),
    location: String(item?.location || '').slice(0, 160),
    start: String(startRaw),
    end: String(endRaw),
    allDay: Boolean(item?.start?.date && !item?.start?.dateTime),
    htmlLink: String(item?.htmlLink || ''),
    status: String(item?.status || 'confirmed'),
  };
}

export function normalizeCalendarListResponse(json = {}, slot = 'misc') {
  const items = Array.isArray(json?.items) ? json.items : [];
  return items
    .filter(it => it && it.status !== 'cancelled')
    .map(it => normalizeCalendarEventItem(it, slot));
}

export function buildCalendarCreateRequest({
  summary = '',
  startIso = '',
  endIso = '',
  description = '',
  location = '',
  timeZone = 'Asia/Kolkata',
} = {}) {
  const cleanSummary = String(summary || '').trim().slice(0, 240);
  if (!cleanSummary) throw new Error('Calendar event summary is required.');
  const startMs = Date.parse(String(startIso || ''));
  if (!Number.isFinite(startMs)) throw new Error('Valid ISO startIso timestamp is required.');
  const endMs = Number.isFinite(Date.parse(String(endIso || '')))
    ? Date.parse(String(endIso))
    : startMs + 45 * 60 * 1000;
  return {
    method: 'POST',
    url: 'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    body: {
      summary: cleanSummary,
      description: String(description || '').slice(0, 2000),
      ...(location ? { location: String(location).slice(0, 160) } : {}),
      start: { dateTime: new Date(startMs).toISOString(), timeZone: String(timeZone || 'Asia/Kolkata') },
      end: { dateTime: new Date(Math.max(endMs, startMs + 5 * 60_000)).toISOString(), timeZone: String(timeZone || 'Asia/Kolkata') },
    },
  };
}

export function buildGmailSearchRequest({ q = '', maxResults = 10, unreadOnly = false } = {}) {
  let finalQ = String(q || '').trim().slice(0, 240);
  if (unreadOnly && !/\bis:unread\b/i.test(finalQ)) {
    finalQ = finalQ ? `${finalQ} is:unread` : 'is:unread';
  }
  const params = new URLSearchParams({
    maxResults: String(Math.max(1, Math.min(25, Number(maxResults) || 10))),
  });
  if (finalQ) params.set('q', finalQ);
  return {
    method: 'GET',
    url: `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`,
  };
}

export function buildGmailMessageRequest(messageId = '') {
  const id = encodeURIComponent(String(messageId || '').trim());
  if (!id) throw new Error('Gmail message ID is required.');
  return {
    method: 'GET',
    url: `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`,
  };
}

const EXAM_ALERT_RE = /\b(sbi|ibps|rbi|sebi|nabard|admit card|scorecard|oliveboard|practicemock|guidely|smartkeeda|testbook|notification|exam|prelims|mains|cutoff|percentile|mock)\b/i;

export function classifyExamGmailMessage(msg = {}) {
  const hay = `${msg.subject || ''} ${msg.from || ''} ${msg.snippet || ''}`;
  const match = hay.match(EXAM_ALERT_RE);
  return {
    isExamAlert: Boolean(match),
    matchedKeyword: match ? match[1].toLowerCase() : '',
  };
}

export function normalizeGmailMessageSummary(rawMsg = {}, slot = 'misc') {
  const headers = Array.isArray(rawMsg?.payload?.headers) ? rawMsg.payload.headers : [];
  const getHeader = name => {
    const h = headers.find(x => String(x?.name || '').toLowerCase() === name.toLowerCase());
    return String(h?.value || '').trim();
  };
  const subject = getHeader('Subject') || String(rawMsg?.subject || '(No Subject)');
  const from = getHeader('From') || String(rawMsg?.from || '');
  const date = getHeader('Date') || String(rawMsg?.date || '');
  const snippet = String(rawMsg?.snippet || '').replace(/\s+/g, ' ').trim().slice(0, 320);
  const labelIds = Array.isArray(rawMsg?.labelIds) ? rawMsg.labelIds : [];
  const base = {
    id: String(rawMsg?.id || ''),
    threadId: String(rawMsg?.threadId || ''),
    slot: normalizeWorkspaceSlotId(slot) || 'misc',
    subject: subject.slice(0, 220),
    from: from.slice(0, 160),
    date: date.slice(0, 80),
    snippet,
    unread: labelIds.includes('UNREAD'),
  };
  return {
    ...base,
    ...classifyExamGmailMessage(base),
  };
}

export function buildGmailSendOrDraftRequest({
  mode = 'draft',
  to = '',
  subject = '',
  body = '',
} = {}) {
  const cleanTo = String(to || '').trim().replace(/[\r\n]/g, '');
  const cleanSubject = String(subject || 'Study Follow-Up').trim().replace(/[\r\n]/g, '').slice(0, 220);
  const cleanBody = String(body || '').trim().slice(0, 12000);
  if (!cleanTo || !cleanTo.includes('@')) {
    throw new Error('Valid recipient email address ("to") is required.');
  }
  const mime = [
    `To: ${cleanTo}`,
    `Subject: ${cleanSubject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    cleanBody,
  ].join('\r\n');
  const raw = bytesToBase64Url(utf8ToBytes(mime));

  if (mode === 'send') {
    return {
      method: 'POST',
      url: 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
      body: { raw },
    };
  }
  return {
    method: 'POST',
    url: 'https://gmail.googleapis.com/gmail/v1/users/me/drafts',
    body: { message: { raw } },
  };
}

export function buildDriveListRequest({ q = '', pageSize = 12 } = {}) {
  const term = String(q || '').trim().replace(/'/g, "\\'");
  const qClause = term
    ? `trashed = false and (name contains '${term}' or fullText contains '${term}')`
    : 'trashed = false';
  const params = new URLSearchParams({
    q: qClause,
    pageSize: String(Math.max(1, Math.min(30, Number(pageSize) || 12))),
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,mimeType,modifiedTime,size,webViewLink)',
  });
  return {
    method: 'GET',
    url: `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
  };
}

export function buildDriveReadRequest(fileId = '', mimeType = '') {
  const id = encodeURIComponent(String(fileId || '').trim());
  if (!id) throw new Error('Google Drive fileId is required.');
  const mime = String(mimeType || '').toLowerCase();
  if (mime.startsWith('application/vnd.google-apps.document') || mime === 'application/vnd.google-apps.spreadsheet') {
    const exportMime = mime.endsWith('.spreadsheet') ? 'text/csv' : 'text/plain';
    return {
      method: 'GET',
      url: `https://www.googleapis.com/drive/v3/files/${id}/export?mimeType=${encodeURIComponent(exportMime)}`,
    };
  }
  return {
    method: 'GET',
    url: `https://www.googleapis.com/drive/v3/files/${id}?alt=media`,
  };
}

export function buildDriveCreateNoteRequest({
  name = '',
  content = '',
  mimeType = 'text/markdown',
} = {}) {
  const cleanName = String(name || `Study-Note-${Date.now()}.md`).trim().slice(0, 140);
  const cleanContent = String(content || '').slice(0, 60000);
  if (!cleanContent.trim()) {
    throw new Error('Note content cannot be empty.');
  }
  const boundary = `aikb_drive_${Date.now().toString(36)}`;
  const metaJson = JSON.stringify({ name: cleanName, mimeType });
  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    metaJson,
    `--${boundary}`,
    `Content-Type: ${mimeType}; charset=UTF-8`,
    '',
    cleanContent,
    `--${boundary}--`,
  ].join('\r\n');

  return {
    method: 'POST',
    url: 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink,modifiedTime',
    contentType: `multipart/related; boundary=${boundary}`,
    body: multipartBody,
  };
}

export function normalizeDriveFileItem(file = {}, slot = 'misc') {
  return {
    id: String(file?.id || ''),
    slot: normalizeWorkspaceSlotId(slot) || 'misc',
    name: String(file?.name || 'Untitled File').slice(0, 200),
    mimeType: String(file?.mimeType || ''),
    modifiedTime: String(file?.modifiedTime || ''),
    size: file?.size ? Number(file.size) : 0,
    webViewLink: String(file?.webViewLink || ''),
  };
}

export function buildTasksListRequest({
  tasklistId = '@default',
  showCompleted = false,
  maxResults = 20,
} = {}) {
  const listId = encodeURIComponent(String(tasklistId || '@default'));
  const params = new URLSearchParams({
    showCompleted: showCompleted ? 'true' : 'false',
    showHidden: 'false',
    maxResults: String(Math.max(1, Math.min(50, Number(maxResults) || 20))),
  });
  return {
    method: 'GET',
    url: `https://tasks.googleapis.com/tasks/v1/lists/${listId}/tasks?${params.toString()}`,
  };
}

export function buildTasksUpsertRequest({
  tasklistId = '@default',
  taskId = '',
  title = '',
  notes = '',
  dueIso = '',
  status = 'needsAction',
} = {}) {
  const listId = encodeURIComponent(String(tasklistId || '@default'));
  const cleanTitle = String(title || '').trim().slice(0, 240);
  if (!taskId && !cleanTitle) {
    throw new Error('Task title is required when creating a Google Task.');
  }
  const payload = {
    ...(cleanTitle ? { title: cleanTitle } : {}),
    ...(notes ? { notes: String(notes).slice(0, 4000) } : {}),
    ...(dueIso ? { due: new Date(Date.parse(String(dueIso))).toISOString() } : {}),
    status: status === 'completed' ? 'completed' : 'needsAction',
  };
  if (taskId) {
    return {
      method: 'PATCH',
      url: `https://tasks.googleapis.com/tasks/v1/lists/${listId}/tasks/${encodeURIComponent(String(taskId).trim())}`,
      body: payload,
    };
  }
  return {
    method: 'POST',
    url: `https://tasks.googleapis.com/tasks/v1/lists/${listId}/tasks`,
    body: payload,
  };
}

export function normalizeTaskItem(item = {}, slot = 'misc') {
  return {
    id: String(item?.id || ''),
    slot: normalizeWorkspaceSlotId(slot) || 'misc',
    title: String(item?.title || '(Untitled Task)').slice(0, 220),
    notes: String(item?.notes || '').slice(0, 500),
    due: String(item?.due || ''),
    status: String(item?.status || 'needsAction'),
    updated: String(item?.updated || ''),
  };
}

// ---------------------------------------------------------------------------
// Morning Brief Aggregator & Schedule Digest Builder
// ---------------------------------------------------------------------------

export function buildMorningBriefPayload({
  slotResults = {},
  weakTopics = [],
  recentMistakes = [],
  connectedSlotProfiles = {},
  nowIso = new Date().toISOString(),
} = {}) {
  const calendarEvents = [];
  const gmailMessages = [];
  const alerts = [];
  const tasksDue = [];
  const slotSummaries = {};

  for (const def of WORKSPACE_SLOTS) {
    const res = slotResults?.[def.id] || {};
    const profile = connectedSlotProfiles?.[def.id] || {};
    const evs = Array.isArray(res.events) ? res.events : [];
    const msgs = Array.isArray(res.messages) ? res.messages : [];
    const tks = Array.isArray(res.tasks) ? res.tasks : [];

    for (const ev of evs) calendarEvents.push({ ...ev, slot: def.id, slotLabel: def.shortLabel });
    for (const m of msgs) {
      const enriched = { ...m, slot: def.id, slotLabel: def.shortLabel };
      gmailMessages.push(enriched);
      if (enriched.isExamAlert || enriched.unread) alerts.push(enriched);
    }
    for (const tk of tks) {
      if (tk.status !== 'completed') {
        tasksDue.push({ ...tk, slot: def.id, slotLabel: def.shortLabel });
      }
    }

    slotSummaries[def.id] = {
      slot: def.id,
      label: def.label,
      shortLabel: def.shortLabel,
      email: String(profile.email || ''),
      connected: Boolean(res.connected || profile.connected),
      eventCount: evs.length,
      unreadAlertCount: msgs.filter(m => m.isExamAlert || m.unread).length,
      openTaskCount: tks.filter(t => t.status !== 'completed').length,
      error: String(res.error || ''),
    };
  }

  calendarEvents.sort((a, b) => String(a.start || '').localeCompare(String(b.start || '')));
  tasksDue.sort((a, b) => {
    const da = a.due || '9999';
    const db = b.due || '9999';
    return da.localeCompare(db);
  });

  const normalizedWeak = (Array.isArray(weakTopics) ? weakTopics : [])
    .slice(0, 6)
    .map(w => (Array.isArray(w) ? { topic: String(w[0] || ''), count: Number(w[1] || 1) } : w));

  const normalizedMistakes = (Array.isArray(recentMistakes) ? recentMistakes : []).slice(0, 6);

  const recommendedActions = [];
  if (normalizedWeak.length > 0) {
    const topWeak = normalizedWeak[0];
    const routed = routeWorkspaceSlot({ query: topWeak.topic || '' });
    recommendedActions.push({
      id: 'act-weak-drill',
      kind: 'start_worker',
      label: `Drill: ${String(topWeak.topic || 'Weak Topic').slice(0, 42)}`,
      slot: routed.slot,
      topic: String(topWeak.topic || ''),
    });
  }
  if (alerts.length > 0) {
    recommendedActions.push({
      id: 'act-alert-task',
      kind: 'add_task',
      label: `Task from Alert: ${String(alerts[0].subject || 'Exam Update').slice(0, 36)}`,
      slot: alerts[0].slot || 'ga',
      title: `Review: ${String(alerts[0].subject || '').slice(0, 100)}`,
    });
  }
  if (calendarEvents.length === 0 && normalizedWeak.length > 0) {
    recommendedActions.push({
      id: 'act-schedule-block',
      kind: 'schedule_block',
      label: `Schedule 45m ${normalizedWeak[0].topic || 'SBI PO'} Block`,
      slot: routeWorkspaceSlot({ query: normalizedWeak[0].topic || '' }).slot,
      summary: `SBI PO Drill: ${String(normalizedWeak[0].topic || 'Revision').slice(0, 60)}`,
    });
  }

  return {
    generatedAt: nowIso,
    slotSummaries,
    calendarEvents: calendarEvents.slice(0, 12),
    alerts: alerts.slice(0, 10),
    gmailMessages: gmailMessages.slice(0, 12),
    tasksDue: tasksDue.slice(0, 14),
    weakTopics: normalizedWeak,
    recentMistakes: normalizedMistakes,
    recommendedActions,
  };
}

/**
 * Token-free Workspace schedule digest safe for storing in SQLite / B2 Vault.
 * Strictly excludes any OAuth tokens or secrets.
 */
export function buildScheduleDigest({
  slotStates = {},
  morningBrief = null,
  nowIso = new Date().toISOString(),
} = {}) {
  const slots = {};
  for (const def of WORKSPACE_SLOTS) {
    const st = slotStates?.[def.id] || {};
    slots[def.id] = {
      label: def.label,
      email: String(st.email || '').slice(0, 120),
      connected: Boolean(st.connected || st.email),
    };
  }
  return {
    version: 1,
    updatedAt: nowIso,
    slots,
    upcomingEvents: (morningBrief?.calendarEvents || []).slice(0, 8).map(ev => ({
      slot: ev.slot,
      summary: String(ev.summary || '').slice(0, 140),
      start: ev.start,
      end: ev.end,
    })),
    dueTasks: (morningBrief?.tasksDue || []).slice(0, 10).map(tk => ({
      slot: tk.slot,
      title: String(tk.title || '').slice(0, 140),
      due: tk.due || '',
    })),
    examAlerts: (morningBrief?.alerts || []).slice(0, 8).map(al => ({
      slot: al.slot,
      subject: String(al.subject || '').slice(0, 140),
      from: String(al.from || '').slice(0, 80),
      isExamAlert: Boolean(al.isExamAlert),
    })),
    weakTopics: (morningBrief?.weakTopics || []).slice(0, 6),
  };
}

// ---------------------------------------------------------------------------
// Gemini Function Declarations & HITL Approval Schema Definitions
// ---------------------------------------------------------------------------

const WORKSPACE_TOOL_DEFS = [
  {
    name: 'ws_calendar_list_events',
    accessLevel: 'read',
    description: 'Read upcoming Google Calendar study events for a subject account slot (reasoning, maths, english, ga, misc). Auto-routes by subject/query when slot is omitted.',
    parameters: {
      type: 'OBJECT',
      properties: {
        slot: { type: 'STRING', enum: ['auto', 'reasoning', 'maths', 'english', 'ga', 'misc'], description: 'Target Google account slot or "auto".' },
        subject: { type: 'STRING', description: 'Optional subject hint for slot routing.' },
        timeMin: { type: 'STRING', description: 'Optional ISO-8601 start bound.' },
        timeMax: { type: 'STRING', description: 'Optional ISO-8601 end bound.' },
        q: { type: 'STRING', description: 'Optional search filter.' },
        maxResults: { type: 'INTEGER', description: 'Max events (1-30).' },
      },
    },
  },
  {
    name: 'ws_calendar_create_event',
    accessLevel: 'write',
    description: '[WRITE — requires user approval] Schedule a study block on Google Calendar for the routed subject slot.',
    parameters: {
      type: 'OBJECT',
      properties: {
        slot: { type: 'STRING', enum: ['auto', 'reasoning', 'maths', 'english', 'ga', 'misc'], description: 'Target Google account slot.' },
        summary: { type: 'STRING', description: 'Calendar event title.' },
        startIso: { type: 'STRING', description: 'Start time in ISO-8601 format.' },
        endIso: { type: 'STRING', description: 'End time in ISO-8601 format (defaults to +45m).' },
        description: { type: 'STRING', description: 'Study drill notes or topic focus.' },
        location: { type: 'STRING', description: 'Optional location or platform.' },
      },
      required: ['summary', 'startIso'],
    },
  },
  {
    name: 'ws_gmail_search_messages',
    accessLevel: 'read',
    description: 'Search Gmail messages across a subject Google Workspace slot (e.g., exam circulars, mock alerts, study emails).',
    parameters: {
      type: 'OBJECT',
      properties: {
        slot: { type: 'STRING', enum: ['auto', 'reasoning', 'maths', 'english', 'ga', 'misc'], description: 'Target Google account slot.' },
        q: { type: 'STRING', description: 'Gmail search query (e.g., "SBI PO OR Oliveboard").' },
        unreadOnly: { type: 'BOOLEAN', description: 'Filter unread emails only.' },
        maxResults: { type: 'INTEGER', description: 'Max messages to return (1-20).' },
      },
    },
  },
  {
    name: 'ws_gmail_create_draft',
    accessLevel: 'write',
    description: '[WRITE — requires user approval] Create a Gmail draft in the routed Google Workspace slot.',
    parameters: {
      type: 'OBJECT',
      properties: {
        slot: { type: 'STRING', enum: ['auto', 'reasoning', 'maths', 'english', 'ga', 'misc'], description: 'Target Google account slot.' },
        to: { type: 'STRING', description: 'Recipient email address.' },
        subject: { type: 'STRING', description: 'Email subject line.' },
        body: { type: 'STRING', description: 'Plain-text email body.' },
      },
      required: ['to', 'subject', 'body'],
    },
  },
  {
    name: 'ws_gmail_send_draft',
    accessLevel: 'write',
    description: '[WRITE — requires user approval] Send an email via Gmail from the routed Google Workspace slot.',
    parameters: {
      type: 'OBJECT',
      properties: {
        slot: { type: 'STRING', enum: ['auto', 'reasoning', 'maths', 'english', 'ga', 'misc'], description: 'Target Google account slot.' },
        to: { type: 'STRING', description: 'Recipient email address.' },
        subject: { type: 'STRING', description: 'Email subject line.' },
        body: { type: 'STRING', description: 'Plain-text email body.' },
      },
      required: ['to', 'subject', 'body'],
    },
  },
  {
    name: 'ws_drive_search_files',
    accessLevel: 'read',
    description: 'Search files/notes in Google Drive for the routed subject slot.',
    parameters: {
      type: 'OBJECT',
      properties: {
        slot: { type: 'STRING', enum: ['auto', 'reasoning', 'maths', 'english', 'ga', 'misc'], description: 'Target Google account slot.' },
        q: { type: 'STRING', description: 'Filename or keyword query.' },
        pageSize: { type: 'INTEGER', description: 'Max files (1-25).' },
      },
    },
  },
  {
    name: 'ws_drive_read_file',
    accessLevel: 'read',
    description: 'Read text/markdown/CSV contents from a Google Drive file ID in the routed subject slot.',
    parameters: {
      type: 'OBJECT',
      properties: {
        slot: { type: 'STRING', enum: ['auto', 'reasoning', 'maths', 'english', 'ga', 'misc'], description: 'Target Google account slot.' },
        fileId: { type: 'STRING', description: 'Google Drive file ID.' },
        mimeType: { type: 'STRING', description: 'Optional MIME type hint.' },
      },
      required: ['fileId'],
    },
  },
  {
    name: 'ws_drive_save_note',
    accessLevel: 'write',
    description: '[WRITE — requires user approval] Save a revision sheet or study note to Google Drive in the routed slot.',
    parameters: {
      type: 'OBJECT',
      properties: {
        slot: { type: 'STRING', enum: ['auto', 'reasoning', 'maths', 'english', 'ga', 'misc'], description: 'Target Google account slot.' },
        name: { type: 'STRING', description: 'Filename (e.g., SBI-PO-Puzzles-Mistake-Note.md).' },
        content: { type: 'STRING', description: 'Markdown or text note content.' },
      },
      required: ['name', 'content'],
    },
  },
  {
    name: 'ws_tasks_list',
    accessLevel: 'read',
    description: 'List pending Google Tasks in the routed subject slot.',
    parameters: {
      type: 'OBJECT',
      properties: {
        slot: { type: 'STRING', enum: ['auto', 'reasoning', 'maths', 'english', 'ga', 'misc'], description: 'Target Google account slot.' },
        showCompleted: { type: 'BOOLEAN', description: 'Include completed tasks.' },
        maxResults: { type: 'INTEGER', description: 'Max tasks (1-30).' },
      },
    },
  },
  {
    name: 'ws_tasks_upsert',
    accessLevel: 'write',
    description: '[WRITE — requires user approval] Create or update a study task in Google Tasks for the routed slot.',
    parameters: {
      type: 'OBJECT',
      properties: {
        slot: { type: 'STRING', enum: ['auto', 'reasoning', 'maths', 'english', 'ga', 'misc'], description: 'Target Google account slot.' },
        taskId: { type: 'STRING', description: 'Optional existing task ID to update.' },
        title: { type: 'STRING', description: 'Task title.' },
        notes: { type: 'STRING', description: 'Optional drill details.' },
        dueIso: { type: 'STRING', description: 'Optional due date ISO-8601.' },
        status: { type: 'STRING', enum: ['needsAction', 'completed'], description: 'Task status.' },
      },
      required: ['title'],
    },
  },
  {
    name: 'ws_morning_brief_sync',
    accessLevel: 'read',
    description: 'Aggregate today’s Calendar events, exam/banking Gmail alerts, and due Google Tasks across all connected Workspace slots alongside Weak Radar.',
    parameters: {
      type: 'OBJECT',
      properties: {
        focusSlot: { type: 'STRING', enum: ['all', 'reasoning', 'maths', 'english', 'ga', 'misc'], description: 'Optional slot filter or "all".' },
      },
    },
  },
];

const WORKSPACE_TOOL_DEF_MAP = new Map(WORKSPACE_TOOL_DEFS.map(d => [d.name, d]));

export function getWorkspaceToolDeclarations({ includeWrites = true } = {}) {
  return WORKSPACE_TOOL_DEFS
    .filter(d => includeWrites || d.accessLevel !== 'write')
    .map(({ name, description, parameters }) => ({ name, description, parameters }));
}

export function getWorkspaceToolSchema(toolName = '') {
  const def = WORKSPACE_TOOL_DEF_MAP.get(String(toolName || '').trim());
  if (!def) return { type: 'object', properties: {} };
  const props = {};
  for (const [k, v] of Object.entries(def.parameters?.properties || {})) {
    props[k] = {
      type: String(v.type || 'STRING').toLowerCase(),
      ...(v.description ? { description: v.description } : {}),
      ...(Array.isArray(v.enum) ? { enum: v.enum } : {}),
    };
  }
  return {
    type: 'object',
    properties: props,
    required: Array.isArray(def.parameters?.required) ? [...def.parameters.required] : [],
  };
}

export function buildWorkspaceWriteApprovalRequest({
  approvalId = '',
  callId = '',
  toolName = '',
  args = {},
  slot = '',
  subject = '',
  topicScope = '',
  modelNodeId = '',
  jobId = '',
  runtime = 'express',
} = {}) {
  const routed = routeWorkspaceSlot({
    slot: args?.slot || slot,
    subject,
    topicScope,
    query: JSON.stringify(args || {}),
  });
  const schema = getWorkspaceToolSchema(toolName);
  const cleanArgs = {
    ...(args && typeof args === 'object' && !Array.isArray(args) ? args : {}),
    slot: routed.slot,
  };
  let summaryParts = [];
  for (const [k, v] of Object.entries(cleanArgs).slice(0, 5)) {
    if (v === undefined || v === '') continue;
    summaryParts.push(`${k}: ${String(v).slice(0, 64)}`);
  }
  const detail = summaryParts.join(' · ') || 'Review editable Google Workspace parameters below before executing.';

  return {
    kind: 'mcp_write_approval',
    approvalCategory: 'workspace',
    question: `Approve Google Workspace action "${toolName}" on ${routed.label} account?`,
    detail,
    options: ['Approve & Run', 'Deny'],
    modelNodeId: String(modelNodeId || ''),
    resolvedAnswer: '',
    pendingToolAction: {
      approvalId: String(approvalId || `appr-ws-${Date.now().toString(36)}`).slice(0, 80),
      callId: String(callId || `tc-ws-${Date.now().toString(36)}`).slice(0, 80),
      category: 'workspace',
      slot: routed.slot,
      slotLabel: routed.label,
      serverId: `google-workspace:${routed.slot}`,
      serverName: `Google Workspace (${routed.label})`,
      toolName: String(toolName || '').slice(0, 64),
      rawToolName: String(toolName || '').slice(0, 64),
      args: cleanArgs,
      inputSchema: schema,
      summary: `Workspace (${routed.label}) → ${toolName}(${detail})`.slice(0, 320),
      jobId: String(jobId || '').slice(0, 64),
      runtime: String(runtime || 'express').slice(0, 24),
    },
  };
}

export function formatWorkspaceToolResultAsCitation({
  slot = 'misc',
  toolName = '',
  title = '',
  textSummary = '',
  url = '',
  existingSources = [],
} = {}) {
  const cfg = getSlotConfig(slot);
  const cleanText = String(textSummary || '').trim().slice(0, 12000);
  if (!cleanText) {
    return {
      citeKey: '',
      addedSources: [],
      allSources: Array.isArray(existingSources) ? existingSources : [],
    };
  }
  const sourceId = `ws-${cfg.id}-${toolName}-${cleanText.length}`;
  const merged = mergeToolSources(existingSources, [
    {
      id: sourceId,
      title: title || `${cfg.label} Workspace · ${toolName}`,
      category: `Workspace · ${cfg.shortLabel}`,
      url: String(url || ''),
      relPath: '',
      subject: cfg.label,
      text: cleanText,
    },
  ]);
  const assigned = merged.addedSources[0] || merged.allSources.find(s => s.id === sourceId) || null;
  return {
    citeKey: assigned?.citeKey || '',
    addedSources: merged.addedSources,
    allSources: merged.allSources,
  };
}

// ---------------------------------------------------------------------------
// Runtime-Agnostic Transient Workspace Token Parser & REST Proxy Executor
// ---------------------------------------------------------------------------

export function extractTransientWorkspaceTokens(rawHeaderOrReq) {
  let rawHeader = '';
  if (typeof rawHeaderOrReq === 'string') {
    rawHeader = rawHeaderOrReq;
  } else if (rawHeaderOrReq?.headers) {
    if (typeof rawHeaderOrReq.headers.get === 'function') {
      rawHeader = rawHeaderOrReq.headers.get('x-google-workspace-tokens') || '';
    } else if (typeof rawHeaderOrReq.headers === 'object') {
      rawHeader =
        rawHeaderOrReq.headers['x-google-workspace-tokens'] ||
        rawHeaderOrReq.headers['X-Google-Workspace-Tokens'] ||
        '';
    }
  } else if (typeof rawHeaderOrReq?.get === 'function') {
    rawHeader = rawHeaderOrReq.get('x-google-workspace-tokens') || '';
  }

  const out = {};
  const trimmed = String(rawHeader || '').trim();
  if (!trimmed) return out;
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
    for (const def of WORKSPACE_SLOTS) {
      const tok = parsed[def.id];
      if (typeof tok === 'string') {
        const clean = tok.replace(/[\r\n\x00-\x1f]/g, '').trim();
        if (clean.length >= 16 && clean.length <= 4096) {
          out[def.id] = clean;
        }
      }
    }
  } catch {}
  return out;
}

async function googleFetchJsonOrText({
  url,
  method = 'GET',
  token = '',
  body = null,
  contentType = 'application/json',
  fetchFn = globalThis.fetch,
  signal = null,
}) {
  const headers = {
    Authorization: `Bearer ${token}`,
  };
  let payload = undefined;
  if (method !== 'GET' && body !== null && body !== undefined) {
    headers['Content-Type'] = contentType;
    payload = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const resp = await fetchFn(url, {
    method,
    headers,
    ...(payload !== undefined ? { body: payload } : {}),
    ...(signal ? { signal } : {}),
  });
  const text = await resp.text();
  if (!resp.ok) {
    let errMsg = `Google Workspace API returned HTTP ${resp.status}`;
    try {
      const parsed = JSON.parse(text);
      if (parsed?.error?.message) errMsg = `${parsed.error.message} (HTTP ${resp.status})`;
    } catch {}
    const err = new Error(errMsg);
    err.status = resp.status === 401 || resp.status === 403 ? resp.status : 502;
    throw err;
  }
  const respCt = String(resp.headers?.get?.('content-type') || '').toLowerCase();
  if (respCt.includes('application/json') || text.trim().startsWith('{') || text.trim().startsWith('[')) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

export async function executeWorkspaceProxyAction({
  action = '',
  slot = '',
  subject = '',
  topicScope = '',
  args = {},
  tokensMap = {},
  confirmed = false,
  fetchFn = globalThis.fetch,
  signal = null,
} = {}) {
  const normalizedAction = String(action || '').trim();
  const writeMap = {
    calendar_create_event: 'ws_calendar_create_event',
    ws_calendar_create_event: 'ws_calendar_create_event',
    gmail_create_draft: 'ws_gmail_create_draft',
    ws_gmail_create_draft: 'ws_gmail_create_draft',
    gmail_send_draft: 'ws_gmail_send_draft',
    ws_gmail_send_draft: 'ws_gmail_send_draft',
    drive_save_note: 'ws_drive_save_note',
    ws_drive_save_note: 'ws_drive_save_note',
    tasks_upsert: 'ws_tasks_upsert',
    ws_tasks_upsert: 'ws_tasks_upsert',
  };
  const isMutation = Boolean(writeMap[normalizedAction]);
  if (isMutation && confirmed !== true) {
    const err = new Error('Explicit user confirmation (confirmed: true) is required before mutating Google Workspace.');
    err.status = 403;
    throw err;
  }

  const routed = routeWorkspaceSlot({
    slot: args?.slot || slot,
    subject,
    topicScope,
    query: args?.q || args?.summary || args?.title || args?.subject || args?.name || '',
    connectedSlots: Object.keys(tokensMap || {}),
  });
  const token = tokensMap?.[routed.slot] || '';
  if (!token) {
    const err = new Error(
      `Google account slot "${routed.label}" (${routed.slot}) is not signed in. Click Sign In and connect your ${routed.label} Google account first.`
    );
    err.status = 401;
    err.slot = routed.slot;
    throw err;
  }

  if (normalizedAction === 'calendar_list_events' || normalizedAction === 'ws_calendar_list_events') {
    const reqDef = buildCalendarListRequest(args);
    const json = await googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal });
    const events = normalizeCalendarListResponse(json, routed.slot);
    return { ok: true, slot: routed.slot, slotLabel: routed.label, events };
  }

  if (normalizedAction === 'calendar_create_event' || normalizedAction === 'ws_calendar_create_event') {
    const reqDef = buildCalendarCreateRequest(args);
    const json = await googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal });
    return {
      ok: true,
      slot: routed.slot,
      slotLabel: routed.label,
      event: normalizeCalendarEventItem(json, routed.slot),
    };
  }

  if (normalizedAction === 'gmail_search_messages' || normalizedAction === 'ws_gmail_search_messages') {
    const listReq = buildGmailSearchRequest(args);
    const listJson = await googleFetchJsonOrText({ ...listReq, token, fetchFn, signal });
    const refs = Array.isArray(listJson?.messages) ? listJson.messages.slice(0, Number(args?.maxResults) || 8) : [];
    const details = await Promise.all(
      refs.map(async m => {
        try {
          const msgReq = buildGmailMessageRequest(m.id);
          const rawMsg = await googleFetchJsonOrText({ ...msgReq, token, fetchFn, signal });
          return normalizeGmailMessageSummary(rawMsg, routed.slot);
        } catch {
          return null;
        }
      })
    );
    return {
      ok: true,
      slot: routed.slot,
      slotLabel: routed.label,
      messages: details.filter(Boolean),
    };
  }

  if (normalizedAction === 'gmail_create_draft' || normalizedAction === 'ws_gmail_create_draft') {
    const reqDef = buildGmailSendOrDraftRequest({ mode: 'draft', ...args });
    const json = await googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal });
    return { ok: true, slot: routed.slot, slotLabel: routed.label, draftId: json?.id || '', messageId: json?.message?.id || '' };
  }

  if (normalizedAction === 'gmail_send_draft' || normalizedAction === 'ws_gmail_send_draft') {
    const reqDef = buildGmailSendOrDraftRequest({ mode: 'send', ...args });
    const json = await googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal });
    return { ok: true, slot: routed.slot, slotLabel: routed.label, messageId: json?.id || '', threadId: json?.threadId || '' };
  }

  if (normalizedAction === 'drive_search_files' || normalizedAction === 'ws_drive_search_files') {
    const reqDef = buildDriveListRequest(args);
    const json = await googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal });
    const files = (Array.isArray(json?.files) ? json.files : []).map(f => normalizeDriveFileItem(f, routed.slot));
    return { ok: true, slot: routed.slot, slotLabel: routed.label, files };
  }

  if (normalizedAction === 'drive_read_file' || normalizedAction === 'ws_drive_read_file') {
    const reqDef = buildDriveReadRequest(args?.fileId, args?.mimeType);
    const content = await googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal });
    const textContent = typeof content === 'string' ? content.slice(0, 12000) : JSON.stringify(content, null, 2).slice(0, 12000);
    return { ok: true, slot: routed.slot, slotLabel: routed.label, fileId: args?.fileId || '', content: textContent };
  }

  if (normalizedAction === 'drive_save_note' || normalizedAction === 'ws_drive_save_note') {
    const reqDef = buildDriveCreateNoteRequest(args);
    const json = await googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal });
    return { ok: true, slot: routed.slot, slotLabel: routed.label, file: normalizeDriveFileItem(json, routed.slot) };
  }

  if (normalizedAction === 'tasks_list' || normalizedAction === 'ws_tasks_list') {
    const reqDef = buildTasksListRequest(args);
    const json = await googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal });
    const tasks = (Array.isArray(json?.items) ? json.items : []).map(t => normalizeTaskItem(t, routed.slot));
    return { ok: true, slot: routed.slot, slotLabel: routed.label, tasks };
  }

  if (normalizedAction === 'tasks_upsert' || normalizedAction === 'ws_tasks_upsert') {
    const reqDef = buildTasksUpsertRequest(args);
    const json = await googleFetchJsonOrText({ ...reqDef, token, fetchFn, signal });
    return { ok: true, slot: routed.slot, slotLabel: routed.label, task: normalizeTaskItem(json, routed.slot) };
  }

  const err = new Error(`Unsupported Workspace action: ${normalizedAction}`);
  err.status = 400;
  throw err;
}

export async function executeMorningBriefSync({
  tokensMap = {},
  focusSlot = 'all',
  weakTopics = [],
  recentMistakes = [],
  connectedSlotProfiles = {},
  fetchFn = globalThis.fetch,
  signal = null,
} = {}) {
  const slotResults = {};
  const targetSlots = focusSlot && focusSlot !== 'all'
    ? WORKSPACE_SLOTS.filter(s => s.id === normalizeWorkspaceSlotId(focusSlot))
    : WORKSPACE_SLOTS;

  const now = new Date();
  const timeMin = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0)).toISOString();
  const timeMax = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();

  await Promise.all(
    targetSlots.map(async def => {
      const token = tokensMap?.[def.id] || '';
      if (!token) {
        slotResults[def.id] = { connected: false, events: [], messages: [], tasks: [] };
        return;
      }
      const res = { connected: true, events: [], messages: [], tasks: [], error: '' };
      await Promise.all([
        executeWorkspaceProxyAction({
          action: 'calendar_list_events',
          slot: def.id,
          args: { timeMin, timeMax, maxResults: 8 },
          tokensMap,
          fetchFn,
          signal,
        })
          .then(out => { res.events = out.events || []; })
          .catch(e => { res.error = res.error || e.message; }),
        executeWorkspaceProxyAction({
          action: 'gmail_search_messages',
          slot: def.id,
          args: { q: 'SBI OR IBPS OR RBI OR Mock OR Oliveboard OR PracticeMock OR newer_than:7d', maxResults: 6 },
          tokensMap,
          fetchFn,
          signal,
        })
          .then(out => { res.messages = out.messages || []; })
          .catch(e => { res.error = res.error || e.message; }),
        executeWorkspaceProxyAction({
          action: 'tasks_list',
          slot: def.id,
          args: { showCompleted: false, maxResults: 10 },
          tokensMap,
          fetchFn,
          signal,
        })
          .then(out => { res.tasks = out.tasks || []; })
          .catch(e => { res.error = res.error || e.message; }),
      ]);
      slotResults[def.id] = res;
    })
  );

  return buildMorningBriefPayload({
    slotResults,
    weakTopics,
    recentMistakes,
    connectedSlotProfiles,
  });
}

export async function executeWorkspaceTool({
  toolName = '',
  args = {},
  tokensMap = {},
  topicScope = '',
  citedSources = [],
  confirmed = false,
  getWeakRadar = null,
  fetchFn = globalThis.fetch,
  signal = null,
} = {}) {
  const t0 = Date.now();
  const name = String(toolName || '').trim();

  if (name === 'ws_morning_brief_sync') {
    const radar = typeof getWeakRadar === 'function' ? await getWeakRadar() : { topTopics: [], mistakes: [] };
    const brief = await executeMorningBriefSync({
      tokensMap,
      focusSlot: args?.focusSlot || 'all',
      weakTopics: radar?.topTopics || [],
      recentMistakes: radar?.mistakes || [],
      fetchFn,
      signal,
    });
    const textSummary = [
      `Morning Brief (${brief.generatedAt})`,
      `Calendar Events: ${brief.calendarEvents.map(e => `[${e.slotLabel}] ${e.summary} (${e.start})`).join('; ') || 'None'}`,
      `Exam/Gmail Alerts: ${brief.alerts.map(a => `[${a.slotLabel}] ${a.subject}`).join('; ') || 'None'}`,
      `Due Tasks: ${brief.tasksDue.map(t => `[${t.slotLabel}] ${t.title}`).join('; ') || 'None'}`,
      `Weak Radar: ${brief.weakTopics.map(w => `${w.topic} (${w.count})`).join(', ') || 'None'}`,
    ].join('\n');
    const cited = formatWorkspaceToolResultAsCitation({
      slot: 'misc',
      toolName: name,
      title: 'Morning Workspace Brief & Weak Radar',
      textSummary,
      existingSources: citedSources,
    });
    return {
      toolResult: { ok: true, citeKey: cited.citeKey, brief },
      addedSources: cited.addedSources,
      allSources: cited.allSources,
      summary: `Morning Brief: ${brief.calendarEvents.length} events, ${brief.tasksDue.length} tasks, ${brief.alerts.length} alerts${cited.citeKey ? ` [${cited.citeKey}]` : ''}`,
      layerLabel: 'Workspace · Morning Brief',
      durationMs: Date.now() - t0,
    };
  }

  try {
    const res = await executeWorkspaceProxyAction({
      action: name,
      slot: args?.slot || '',
      topicScope,
      args,
      tokensMap,
      confirmed,
      fetchFn,
      signal,
    });
    const textSummary = JSON.stringify(res, null, 2);
    const cited = formatWorkspaceToolResultAsCitation({
      slot: res.slot,
      toolName: name,
      title: `${res.slotLabel} · ${name.replace(/^ws_/, '')}`,
      textSummary,
      existingSources: citedSources,
    });
    return {
      toolResult: { ...res, citeKey: cited.citeKey },
      addedSources: cited.addedSources,
      allSources: cited.allSources,
      summary: `${res.slotLabel}: ${name.replace(/^ws_/, '')}${cited.citeKey ? ` [${cited.citeKey}]` : ''}`,
      layerLabel: `Workspace · ${res.slotLabel}`,
      durationMs: Date.now() - t0,
    };
  } catch (err) {
    return {
      toolResult: { error: String(err?.message || 'Workspace action failed') },
      addedSources: [],
      allSources: citedSources,
      summary: `Workspace error: ${String(err?.message || '').slice(0, 72)}`,
      layerLabel: 'Workspace',
      durationMs: Date.now() - t0,
    };
  }
}

