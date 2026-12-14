/**
 * Pure runtime-agnostic Entity & Episodic Knowledge Graph + SQLite State-Diffing core.
 * Zero Node/DOM globals — runs identically on Express (node:sqlite), Cloudflare Durable Objects,
 * browser previews, and node:test unit suites.
 */

import { assessMemoryPoisoningRisk } from './security-core.mjs';
import { makeThreadUid } from './project-core.mjs';

export const KG_ENTITY_TYPES = [
  'topic',
  'exam_event',
  'document',
  'web_page',
  'person',
  'mistake_pattern',
  'routine',
  'concept',
];

export const KG_SOURCE_KINDS = [
  'chat',
  'tracker',
  'workspace_doc',
  'gmail_alert',
  'calendar_change',
  'webhook_event',
  'browser_session',
];

export function createKgHash(text = '') {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  const s = String(text || '');
  for (let i = 0; i < s.length; i += 1) {
    const ch = s.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `kg-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function stableSortValue(val) {
  if (val === null || val === undefined) return null;
  if (typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(stableSortValue);
  const out = {};
  for (const k of Object.keys(val).sort()) {
    out[k] = stableSortValue(val[k]);
  }
  return out;
}

export function computeStableJsonDigest(obj) {
  try {
    return createKgHash(JSON.stringify(stableSortValue(obj)));
  } catch {
    return createKgHash(String(obj || ''));
  }
}

function cleanText(raw = '', maxLen = 240) {
  return String(raw ?? '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function makeEntityKey(type = 'concept', name = '') {
  const cleanType = KG_ENTITY_TYPES.includes(String(type || '').trim().toLowerCase())
    ? String(type).trim().toLowerCase()
    : 'concept';
  const slug = cleanText(name, 96)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return `${cleanType}:${slug || 'unknown'}`;
}

export function normalizeKgEntity(raw = {}, nowMs = Date.now()) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const type = KG_ENTITY_TYPES.includes(String(src.type || '').trim().toLowerCase())
    ? String(src.type).trim().toLowerCase()
    : 'concept';
  const label = cleanText(src.label || src.name || src.title || 'Entity', 120) || 'Entity';
  const key = String(src.key || makeEntityKey(type, label)).slice(0, 96);
  const sourceKind = KG_SOURCE_KINDS.includes(String(src.sourceKind || '').trim().toLowerCase())
    ? String(src.sourceKind).trim().toLowerCase()
    : 'chat';
  const salienceRaw = Number(src.salience);
  const salience = Number.isFinite(salienceRaw) ? Number(Math.max(0.1, Math.min(1.0, salienceRaw)).toFixed(3)) : 0.65;
  return {
    key,
    type,
    label,
    summary: cleanText(src.summary || '', 240),
    sourceKind,
    salience,
    mentionCount: Math.max(1, Number.parseInt(String(src.mentionCount ?? 1), 10) || 1),
    lastSeenMs: Math.max(0, Number(src.lastSeenMs) || nowMs),
    meta: src.meta && typeof src.meta === 'object' && !Array.isArray(src.meta) ? src.meta : {},
  };
}

export function normalizeKgEdge(raw = {}, nowMs = Date.now()) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const fromKey = String(src.fromKey || '').trim().slice(0, 96);
  const toKey = String(src.toKey || '').trim().slice(0, 96);
  const relation = cleanText(src.relation || 'relates_to', 40)
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_') || 'relates_to';
  if (!fromKey || !toKey || fromKey === toKey) return null;
  const weightRaw = Number(src.weight);
  const weight = Number.isFinite(weightRaw) ? Number(Math.max(0.1, Math.min(10.0, weightRaw)).toFixed(3)) : 1.0;
  return {
    id: String(src.id || createKgHash(`${fromKey}:${relation}:${toKey}`)).slice(0, 64),
    fromKey,
    toKey,
    relation,
    weight,
    sourceKind: KG_SOURCE_KINDS.includes(String(src.sourceKind || '').trim().toLowerCase())
      ? String(src.sourceKind).trim().toLowerCase()
      : 'chat',
    lastSeenMs: Math.max(0, Number(src.lastSeenMs) || nowMs),
  };
}

export function normalizeKgEpisode(raw = {}, nowMs = Date.now()) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const sourceKind = KG_SOURCE_KINDS.includes(String(src.sourceKind || '').trim().toLowerCase())
    ? String(src.sourceKind).trim().toLowerCase()
    : 'chat';
  const summary = cleanText(src.summary || src.text || '', 360);
  if (summary.length < 4) return null;
  const taintStatus = src.taintStatus === 'quarantined' ? 'quarantined' : 'approved';
  const entityKeys = Array.isArray(src.entityKeys)
    ? Array.from(new Set(src.entityKeys.map(k => String(k || '').trim().slice(0, 96)).filter(Boolean))).slice(0, 12)
    : [];
  const salienceRaw = Number(src.salience);
  const salience = Number.isFinite(salienceRaw) ? Number(Math.max(0.1, Math.min(1.0, salienceRaw)).toFixed(3)) : 0.7;
  const sourceRef = cleanText(src.sourceRef || '', 120);
  const contentHash = String(src.contentHash || createKgHash(`${sourceKind}:${sourceRef}:${summary.toLowerCase()}`)).slice(0, 64);
  return {
    id: String(src.id || `ep-${contentHash.slice(-10)}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64),
    contentHash,
    sourceKind,
    sourceRef,
    title: cleanText(src.title || '', 120),
    summary,
    entityKeys,
    salience,
    taintStatus,
    taintedReason: cleanText(src.taintedReason || '', 180),
    occurredAtMs: Math.max(0, Number(src.occurredAtMs) || nowMs),
  };
}

// ---------------------------------------------------------------------------
// Cross-Source Extractors (Chats, Tracker, Workspace Docs, Gmail/Cal, Browser)
// ---------------------------------------------------------------------------

export function extractGraphUpdatesFromChatTurn({
  thread = {},
  userText = '',
  assistantText = '',
  memoryNotes = [],
  trackTags = [],
  tainted = false,
  taintedReason = '',
  nowMs = Date.now(),
} = {}) {
  const entities = [];
  const edges = [];
  const episodes = [];

  const threadId = String(thread?.id || '').slice(0, 80);
  const threadTitle = cleanText(thread?.title || 'Study Thread', 96);
  const topicScope = cleanText(thread?.topicScope || '', 80);

  let scopeEntity = null;
  if (topicScope && topicScope.toLowerCase() !== 'general') {
    scopeEntity = normalizeKgEntity({
      type: 'topic',
      label: topicScope,
      sourceKind: 'chat',
      salience: 0.76,
    }, nowMs);
    entities.push(scopeEntity);
  }

  for (const tag of Array.isArray(trackTags) ? trackTags : []) {
    const subj = cleanText(tag?.subject || '', 48);
    const topic = cleanText(tag?.topic || '', 80);
    const err = cleanText(tag?.error || '', 120);
    const act = cleanText(tag?.action || '', 120);
    const topicEnt = topic
      ? normalizeKgEntity({ type: 'topic', label: subj ? `${subj}: ${topic}` : topic, sourceKind: 'tracker', salience: 0.84 }, nowMs)
      : null;
    if (topicEnt) entities.push(topicEnt);
    const patEnt = err
      ? normalizeKgEntity({ type: 'mistake_pattern', label: err, summary: act, sourceKind: 'tracker', salience: 0.82 }, nowMs)
      : null;
    if (patEnt) entities.push(patEnt);
    if (topicEnt && patEnt) {
      const edge = normalizeKgEdge({ fromKey: topicEnt.key, toKey: patEnt.key, relation: 'exhibits_error', sourceKind: 'tracker', weight: 1.4 }, nowMs);
      if (edge) edges.push(edge);
    }
    const ep = normalizeKgEpisode({
      sourceKind: 'tracker',
      sourceRef: threadId,
      title: `Track: ${subj || topic || 'Study Gap'}`,
      summary: `${subj ? `${subj} · ` : ''}${topic}${err ? ` — Error: ${err}` : ''}${act ? ` (Action: ${act})` : ''}`,
      entityKeys: [topicEnt?.key, patEnt?.key, scopeEntity?.key].filter(Boolean),
      salience: 0.84,
      taintStatus: 'approved',
      occurredAtMs: nowMs,
    }, nowMs);
    if (ep) episodes.push(ep);
  }

  for (const rawNote of Array.isArray(memoryNotes) ? memoryNotes : []) {
    const clean = cleanText(rawNote, 320);
    if (clean.length < 4) continue;
    const guard = assessMemoryPoisoningRisk(clean, { tainted });
    const ep = normalizeKgEpisode({
      sourceKind: 'chat',
      sourceRef: threadId,
      title: threadTitle,
      summary: clean,
      entityKeys: scopeEntity ? [scopeEntity.key] : [],
      salience: guard.quarantine ? 0.55 : 0.85,
      taintStatus: guard.quarantine ? 'quarantined' : 'approved',
      taintedReason: guard.quarantine ? (guard.reasons.join('; ') || taintedReason || 'External tool taint') : '',
      occurredAtMs: nowMs,
    }, nowMs);
    if (ep) episodes.push(ep);
  }

  // Record a lightweight summary episode for substantial chat answers when no explicit <kb-memory> was emitted
  if (!episodes.length && cleanText(userText, 120) && cleanText(assistantText, 120)) {
    const summary = `Thread "${threadTitle}": ${cleanText(userText, 100)} -> ${cleanText(assistantText, 160)}`;
    const guard = assessMemoryPoisoningRisk(summary, { tainted });
    const ep = normalizeKgEpisode({
      sourceKind: 'chat',
      sourceRef: threadId,
      title: threadTitle,
      summary,
      entityKeys: scopeEntity ? [scopeEntity.key] : [],
      salience: 0.58,
      taintStatus: guard.quarantine ? 'quarantined' : 'approved',
      taintedReason: guard.quarantine ? (guard.reasons.join('; ') || taintedReason) : '',
      occurredAtMs: nowMs,
    }, nowMs);
    if (ep) episodes.push(ep);
  }

  return { entities, edges, episodes };
}

export function extractGraphUpdatesFromWorkspaceDoc({ keyPath = '', content = '', digest = null, nowMs = Date.now() } = {}) {
  const entities = [];
  const edges = [];
  const episodes = [];
  const cleanKey = cleanText(keyPath, 140);
  if (!cleanKey) return { entities, edges, episodes };

  if (cleanKey === 'workspace/schedule_digest.json' || digest) {
    let parsed = digest;
    if (!parsed && typeof content === 'string' && content.trim()) {
      try { parsed = JSON.parse(content); } catch { parsed = null; }
    }
    if (parsed && typeof parsed === 'object') {
      const events = Array.isArray(parsed.upcomingEvents) ? parsed.upcomingEvents : [];
      const tasks = Array.isArray(parsed.dueTasks) ? parsed.dueTasks : [];
      const alerts = Array.isArray(parsed.examAlerts) ? parsed.examAlerts : [];

      for (const ev of events.slice(0, 12)) {
        const title = cleanText(ev?.summary || 'Calendar Event', 100);
        const slot = cleanText(ev?.slot || 'misc', 32);
        const evEnt = normalizeKgEntity({ type: 'exam_event', label: title, summary: cleanText(ev?.start || '', 64), sourceKind: 'calendar_change', salience: 0.78 }, nowMs);
        const slotEnt = normalizeKgEntity({ type: 'topic', label: slot, sourceKind: 'calendar_change', salience: 0.65 }, nowMs);
        entities.push(evEnt, slotEnt);
        const edge = normalizeKgEdge({ fromKey: evEnt.key, toKey: slotEnt.key, relation: 'scheduled_for', sourceKind: 'calendar_change' }, nowMs);
        if (edge) edges.push(edge);
        const ep = normalizeKgEpisode({
          sourceKind: 'calendar_change',
          sourceRef: `digest:${slot}:${title}`,
          title,
          summary: `Upcoming event (${slot}): ${title}${ev?.start ? ` at ${ev.start}` : ''}`,
          entityKeys: [evEnt.key, slotEnt.key],
          salience: 0.74,
          taintStatus: 'approved',
          occurredAtMs: nowMs,
        }, nowMs);
        if (ep) episodes.push(ep);
      }

      for (const tk of tasks.slice(0, 10)) {
        const title = cleanText(tk?.title || 'Task', 100);
        const slot = cleanText(tk?.slot || 'misc', 32);
        const ep = normalizeKgEpisode({
          sourceKind: 'workspace_doc',
          sourceRef: `digest:task:${slot}:${title}`,
          title: `Task · ${slot}`,
          summary: `Due Google Task (${slot}): ${title}`,
          entityKeys: [makeEntityKey('topic', slot)],
          salience: 0.7,
          taintStatus: 'approved',
          occurredAtMs: nowMs,
        }, nowMs);
        if (ep) episodes.push(ep);
      }

      for (const al of alerts.slice(0, 8)) {
        const subj = cleanText(al?.subject || 'Exam Alert', 120);
        const slot = cleanText(al?.slot || 'misc', 32);
        const guard = assessMemoryPoisoningRisk(subj, { tainted: true });
        const ep = normalizeKgEpisode({
          sourceKind: 'gmail_alert',
          sourceRef: `digest:alert:${slot}`,
          title: subj,
          summary: `Workspace exam alert (${slot}): ${subj}`,
          entityKeys: [makeEntityKey('topic', slot)],
          salience: 0.8,
          taintStatus: guard.quarantine ? 'quarantined' : 'approved',
          taintedReason: guard.quarantine ? guard.reasons.join('; ') : '',
          occurredAtMs: nowMs,
        }, nowMs);
        if (ep) episodes.push(ep);
      }
      return { entities, edges, episodes };
    }
  }

  const docEnt = normalizeKgEntity({
    type: 'document',
    label: cleanKey,
    summary: cleanText(String(content || '').slice(0, 220), 220),
    sourceKind: 'workspace_doc',
    salience: 0.68,
  }, nowMs);
  entities.push(docEnt);
  const firstLines = cleanText(String(content || '').slice(0, 280), 280);
  if (firstLines.length >= 8) {
    const ep = normalizeKgEpisode({
      sourceKind: 'workspace_doc',
      sourceRef: cleanKey,
      title: cleanKey,
      summary: `Workspace doc updated (${cleanKey}): ${firstLines}`,
      entityKeys: [docEnt.key],
      salience: 0.66,
      taintStatus: 'approved',
      occurredAtMs: nowMs,
    }, nowMs);
    if (ep) episodes.push(ep);
  }
  return { entities, edges, episodes };
}

export function extractGraphUpdatesFromIngestedEvent({
  event = {},
  tier1Entities = [],
  tainted = false,
  taintedReason = '',
  nowMs = Date.now(),
} = {}) {
  const entities = [];
  const edges = [];
  const episodes = [];
  const ev = event && typeof event === 'object' ? event : {};
  const sourceKind = KG_SOURCE_KINDS.includes(String(ev.sourceKind || ''))
    ? String(ev.sourceKind)
    : 'webhook_event';

  const subjLabel = cleanText(ev.subject || ev.slotId || '', 64);
  const subjEnt = subjLabel && subjLabel.toLowerCase() !== 'general'
    ? normalizeKgEntity({ type: 'topic', label: subjLabel, sourceKind, salience: 0.74 }, nowMs)
    : null;
  if (subjEnt) entities.push(subjEnt);

  const eventEnt = normalizeKgEntity({
    type: sourceKind === 'calendar_change' ? 'exam_event' : 'concept',
    label: cleanText(ev.title || 'Workspace Event', 110),
    summary: cleanText(ev.summary || '', 200),
    sourceKind,
    salience: ev.urgency === 'urgent' ? 0.9 : ev.urgency === 'high' ? 0.82 : 0.68,
  }, nowMs);
  entities.push(eventEnt);

  if (subjEnt) {
    const edge = normalizeKgEdge({ fromKey: eventEnt.key, toKey: subjEnt.key, relation: 'tagged_with', sourceKind }, nowMs);
    if (edge) edges.push(edge);
  }

  for (const rawEnt of Array.isArray(tier1Entities) ? tier1Entities.slice(0, 6) : []) {
    if (!rawEnt || !rawEnt.name) continue;
    const ent = normalizeKgEntity({
      type: rawEnt.kind || 'concept',
      label: rawEnt.name,
      sourceKind,
      salience: 0.76,
    }, nowMs);
    entities.push(ent);
    const e = normalizeKgEdge({
      fromKey: eventEnt.key,
      toKey: ent.key,
      relation: rawEnt.relation || 'mentions',
      sourceKind,
    }, nowMs);
    if (e) edges.push(e);
  }

  const epSummary = `${cleanText(ev.title || 'Event', 120)}${ev.summary ? ` — ${cleanText(ev.summary, 200)}` : ''}`;
  const isExternalUntrusted = sourceKind === 'gmail_alert' || sourceKind === 'webhook_event' || Boolean(tainted);
  const guard = assessMemoryPoisoningRisk(epSummary, { tainted: isExternalUntrusted });
  const ep = normalizeKgEpisode({
    sourceKind,
    sourceRef: String(ev.id || ev.externalId || ev.sourceId || ''),
    title: cleanText(ev.title || 'Event', 120),
    summary: epSummary,
    entityKeys: entities.map(e => e.key),
    salience: ev.urgency === 'urgent' ? 0.92 : ev.urgency === 'high' ? 0.82 : 0.66,
    taintStatus: guard.quarantine ? 'quarantined' : 'approved',
    taintedReason: guard.quarantine ? (guard.reasons.join('; ') || taintedReason || `Inbound ${sourceKind} payload`) : '',
    occurredAtMs: Number(ev.ingestedAtMs) || nowMs,
  }, nowMs);
  if (ep) episodes.push(ep);

  return { entities, edges, episodes };
}

export function extractGraphUpdatesFromBrowserSession({ session = {}, nowMs = Date.now() } = {}) {
  const entities = [];
  const edges = [];
  const episodes = [];
  const s = session && typeof session === 'object' ? session : {};
  const urlStr = String(s.url || '').trim();
  if (!urlStr) return { entities, edges, episodes };

  let hostLabel = urlStr.slice(0, 96);
  try {
    const u = new URL(urlStr);
    hostLabel = `${u.hostname}${u.pathname && u.pathname !== '/' ? u.pathname.slice(0, 48) : ''}`;
  } catch {}

  const title = cleanText(s.title || hostLabel, 110);
  const pageEnt = normalizeKgEntity({
    type: 'web_page',
    label: title || hostLabel,
    summary: cleanText(urlStr, 200),
    sourceKind: 'browser_session',
    salience: 0.72,
  }, nowMs);
  entities.push(pageEnt);

  const threadId = String(s.threadId || s.thread_id || '').trim();
  if (threadId) {
    const thEnt = normalizeKgEntity({
      type: 'routine',
      label: threadId,
      sourceKind: 'chat',
      salience: 0.6,
    }, nowMs);
    entities.push(thEnt);
    const edge = normalizeKgEdge({ fromKey: thEnt.key, toKey: pageEnt.key, relation: 'browsed_page', sourceKind: 'browser_session' }, nowMs);
    if (edge) edges.push(edge);
  }

  const reason = cleanText(s.reason || '', 120);
  const summary = `Browser session (${s.controller || 'human'}): "${title}" at ${hostLabel}${reason ? ` [${reason}]` : ''}`;
  const guard = assessMemoryPoisoningRisk(summary, { tainted: true });
  const ep = normalizeKgEpisode({
    sourceKind: 'browser_session',
    sourceRef: String(s.sessionId || s.session_id || hostLabel),
    title,
    summary,
    entityKeys: entities.map(e => e.key),
    salience: 0.68,
    taintStatus: guard.quarantine ? 'quarantined' : 'approved',
    taintedReason: guard.quarantine ? guard.reasons.join('; ') : '',
    occurredAtMs: nowMs,
  }, nowMs);
  if (ep) episodes.push(ep);

  return { entities, edges, episodes };
}

export function extractGraphUpdatesFromTrackerState({ mistakes = [], mocks = [], topTopics = [], nowMs = Date.now() } = {}) {
  const entities = [];
  const edges = [];
  const episodes = [];

  for (const m of (Array.isArray(mistakes) ? mistakes : []).slice(0, 20)) {
    const subj = cleanText(typeof m === 'string' ? '' : (m?.subject || ''), 48);
    const topic = cleanText(typeof m === 'string' ? m : (m?.topic || m?.title || ''), 80);
    const tag = cleanText(typeof m === 'string' ? '' : (m?.tag || m?.error || ''), 80);
    if (!topic && !tag) continue;
    const tEnt = normalizeKgEntity({ type: 'topic', label: subj ? `${subj}: ${topic || tag}` : (topic || tag), sourceKind: 'tracker', salience: 0.78 }, nowMs);
    entities.push(tEnt);
    if (tag) {
      const pEnt = normalizeKgEntity({ type: 'mistake_pattern', label: tag, sourceKind: 'tracker', salience: 0.76 }, nowMs);
      entities.push(pEnt);
      const e = normalizeKgEdge({ fromKey: tEnt.key, toKey: pEnt.key, relation: 'exhibits_error', sourceKind: 'tracker' }, nowMs);
      if (e) edges.push(e);
    }
  }

  for (const mk of (Array.isArray(mocks) ? mocks : []).slice(0, 10)) {
    if (!mk || typeof mk !== 'object') continue;
    const title = cleanText(mk.title || mk.exam || 'Mock', 96);
    const pct = Number(mk.accuracyPct ?? mk.accuracy ?? mk.scorePct ?? mk.score);
    const mEnt = normalizeKgEntity({ type: 'exam_event', label: title, summary: Number.isFinite(pct) ? `Score ${pct}%` : '', sourceKind: 'tracker', salience: 0.74 }, nowMs);
    entities.push(mEnt);
    if (Number.isFinite(pct) && pct < 70) {
      const ep = normalizeKgEpisode({
        sourceKind: 'tracker',
        sourceRef: title,
        title,
        summary: `Mock accuracy dip: ${title} scored ${pct}%${mk.weakest_area ? ` (weakest: ${cleanText(mk.weakest_area, 64)})` : ''}`,
        entityKeys: [mEnt.key],
        salience: 0.8,
        taintStatus: 'approved',
        occurredAtMs: nowMs,
      }, nowMs);
      if (ep) episodes.push(ep);
    }
  }

  for (const tp of (Array.isArray(topTopics) ? topTopics : []).slice(0, 10)) {
    const label = cleanText(typeof tp === 'string' ? tp : Array.isArray(tp) ? tp[0] : (tp?.topic || ''), 80);
    if (!label) continue;
    entities.push(normalizeKgEntity({ type: 'topic', label, sourceKind: 'tracker', salience: 0.75 }, nowMs));
  }

  return { entities, edges, episodes };
}

// ---------------------------------------------------------------------------
// Shared SQLite Store (Express DatabaseSync & Cloudflare DO Storage)
// ---------------------------------------------------------------------------

export function createKnowledgeGraphStore({ sql, makeUid = makeThreadUid } = {}) {
  if (!sql || typeof sql.all !== 'function' || typeof sql.get !== 'function' || typeof sql.run !== 'function') {
    throw new Error('createKnowledgeGraphStore requires a valid sql adapter');
  }

  let schemaReady = false;
  const ensureSchema = () => {
    if (schemaReady) return;
    sql.exec(`
      CREATE TABLE IF NOT EXISTS source_state_snapshots (
        source_key TEXT PRIMARY KEY,
        source_kind TEXT NOT NULL,
        content_digest TEXT NOT NULL,
        state_json TEXT NOT NULL DEFAULT '{}',
        last_seen_ms INTEGER NOT NULL,
        last_diff_ms INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS kg_entities (
        entity_key TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL,
        label TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        source_kind TEXT NOT NULL DEFAULT 'chat',
        salience REAL NOT NULL DEFAULT 0.65,
        mention_count INTEGER NOT NULL DEFAULT 1,
        meta_json TEXT NOT NULL DEFAULT '{}',
        last_seen_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS kg_edges (
        edge_id TEXT PRIMARY KEY,
        from_key TEXT NOT NULL,
        to_key TEXT NOT NULL,
        relation TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 1.0,
        source_kind TEXT NOT NULL DEFAULT 'chat',
        last_seen_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS kg_episodes (
        episode_id TEXT PRIMARY KEY,
        content_hash TEXT NOT NULL UNIQUE,
        source_kind TEXT NOT NULL,
        source_ref TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL,
        entity_keys_json TEXT NOT NULL DEFAULT '[]',
        salience REAL NOT NULL DEFAULT 0.7,
        taint_status TEXT NOT NULL DEFAULT 'approved',
        tainted_reason TEXT NOT NULL DEFAULT '',
        occurred_at_ms INTEGER NOT NULL
      );
    `);
    schemaReady = true;
  };

  const computeAndRecordSourceDiff = ({ sourceKind = 'workspace_doc', sourceKey = '', stateObj = {}, nowMs = Date.now() } = {}) => {
    ensureSchema();
    const cleanKey = String(sourceKey || '').trim().slice(0, 160);
    if (!cleanKey) return { changed: false, isNew: false, changedFields: [], prevDigest: '', nextDigest: '' };
    const nextDigest = computeStableJsonDigest(stateObj);
    const prev = sql.get('SELECT content_digest, state_json FROM source_state_snapshots WHERE source_key = ?', cleanKey);
    const isNew = !prev;
    const prevDigest = String(prev?.content_digest || '');
    const changed = isNew || prevDigest !== nextDigest;

    let changedFields = [];
    if (changed) {
      let prevState = {};
      try { prevState = prev?.state_json ? JSON.parse(prev.state_json) : {}; } catch {}
      if (stateObj && typeof stateObj === 'object' && !Array.isArray(stateObj)) {
        const allKeys = new Set([...Object.keys(prevState || {}), ...Object.keys(stateObj)]);
        for (const k of allKeys) {
          if (computeStableJsonDigest(prevState?.[k]) !== computeStableJsonDigest(stateObj[k])) {
            changedFields.push(k);
          }
        }
      }
      sql.run(
        `INSERT INTO source_state_snapshots (source_key, source_kind, content_digest, state_json, last_seen_ms, last_diff_ms)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(source_key) DO UPDATE SET
           source_kind=excluded.source_kind,
           content_digest=excluded.content_digest,
           state_json=excluded.state_json,
           last_seen_ms=excluded.last_seen_ms,
           last_diff_ms=excluded.last_diff_ms`,
        cleanKey,
        String(sourceKind || 'workspace_doc').slice(0, 48),
        nextDigest,
        JSON.stringify(stateObj || {}).slice(0, 16_000),
        nowMs,
        nowMs
      );
    } else {
      sql.run('UPDATE source_state_snapshots SET last_seen_ms = ? WHERE source_key = ?', nowMs, cleanKey);
    }

    return { changed, isNew, changedFields, prevDigest, nextDigest };
  };

  const upsertGraphUpdates = ({ entities = [], edges = [], episodes = [], nowMs = Date.now() } = {}) => {
    ensureSchema();
    let entityUpserts = 0;
    let edgeUpserts = 0;
    let episodeUpserts = 0;
    let quarantinedAdded = 0;

    for (const rawEnt of Array.isArray(entities) ? entities : []) {
      const ent = normalizeKgEntity(rawEnt, nowMs);
      const existing = sql.get('SELECT mention_count, salience, summary FROM kg_entities WHERE entity_key = ?', ent.key);
      const nextMentions = existing ? Number(existing.mention_count || 1) + 1 : ent.mentionCount;
      const nextSalience = existing
        ? Number(Math.min(1.0, Math.max(Number(existing.salience || 0.5), ent.salience) + 0.02).toFixed(3))
        : ent.salience;
      const nextSummary = ent.summary || String(existing?.summary || '');
      sql.run(
        `INSERT INTO kg_entities (entity_key, entity_type, label, summary, source_kind, salience, mention_count, meta_json, last_seen_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(entity_key) DO UPDATE SET
           label=excluded.label,
           summary=excluded.summary,
           salience=excluded.salience,
           mention_count=excluded.mention_count,
           last_seen_ms=excluded.last_seen_ms`,
        ent.key,
        ent.type,
        ent.label,
        nextSummary,
        ent.sourceKind,
        nextSalience,
        nextMentions,
        JSON.stringify(ent.meta || {}),
        ent.lastSeenMs || nowMs
      );
      entityUpserts += 1;
    }

    for (const rawEdge of Array.isArray(edges) ? edges : []) {
      const edge = normalizeKgEdge(rawEdge, nowMs);
      if (!edge) continue;
      const existing = sql.get('SELECT weight FROM kg_edges WHERE edge_id = ?', edge.id);
      const nextWeight = existing ? Number(Math.min(10.0, Number(existing.weight || 1.0) + 0.25).toFixed(3)) : edge.weight;
      sql.run(
        `INSERT INTO kg_edges (edge_id, from_key, to_key, relation, weight, source_kind, last_seen_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(edge_id) DO UPDATE SET weight=excluded.weight, last_seen_ms=excluded.last_seen_ms`,
        edge.id,
        edge.fromKey,
        edge.toKey,
        edge.relation,
        nextWeight,
        edge.sourceKind,
        edge.lastSeenMs || nowMs
      );
      edgeUpserts += 1;
    }

    for (const rawEp of Array.isArray(episodes) ? episodes : []) {
      const ep = normalizeKgEpisode(rawEp, nowMs);
      if (!ep) continue;
      const existing = sql.get('SELECT episode_id, taint_status FROM kg_episodes WHERE content_hash = ?', ep.contentHash);
      if (existing) {
        sql.run('UPDATE kg_episodes SET occurred_at_ms = ?, salience = MAX(salience, ?) WHERE episode_id = ?', ep.occurredAtMs, ep.salience, existing.episode_id);
        continue;
      }
      const id = ep.id || makeUid('ep');
      sql.run(
        `INSERT INTO kg_episodes (
          episode_id, content_hash, source_kind, source_ref, title, summary,
          entity_keys_json, salience, taint_status, tainted_reason, occurred_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        ep.contentHash,
        ep.sourceKind,
        ep.sourceRef,
        ep.title,
        ep.summary,
        JSON.stringify(ep.entityKeys),
        ep.salience,
        ep.taintStatus,
        ep.taintedReason,
        ep.occurredAtMs
      );
      episodeUpserts += 1;
      if (ep.taintStatus === 'quarantined') quarantinedAdded += 1;
    }

    return { entityUpserts, edgeUpserts, episodeUpserts, quarantinedAdded };
  };

  const queryRelevantGraphContext = ({
    query = '',
    topicScope = '',
    sourceKind = 'all',
    limitEntities = 10,
    limitEpisodes = 10,
    includeQuarantined = false,
  } = {}) => {
    ensureSchema();
    const tokens = cleanText(`${query} ${topicScope}`, 200)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(t => t.length >= 2)
      .slice(0, 12);

    const rawEntities = sql.all('SELECT * FROM kg_entities ORDER BY salience DESC, last_seen_ms DESC LIMIT 120');
    const scoredEntities = rawEntities
      .map(r => {
        const hay = `${r.label} ${r.summary} ${r.entity_type}`.toLowerCase();
        const hits = tokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0);
        const score = Number(r.salience || 0.5) + hits * 0.35 + Math.min(0.25, (Number(r.mention_count || 1) - 1) * 0.04);
        return {
          key: r.entity_key,
          type: r.entity_type,
          label: r.label,
          summary: r.summary,
          sourceKind: r.source_kind,
          salience: Number(r.salience),
          mentionCount: Number(r.mention_count),
          lastSeenMs: Number(r.last_seen_ms),
          score,
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, limitEntities);

    const rawEpisodes = includeQuarantined
      ? sql.all('SELECT * FROM kg_episodes ORDER BY occurred_at_ms DESC LIMIT 160')
      : sql.all("SELECT * FROM kg_episodes WHERE taint_status = 'approved' ORDER BY occurred_at_ms DESC LIMIT 160");

    const scoredEpisodes = rawEpisodes
      .filter(r => sourceKind === 'all' || r.source_kind === sourceKind)
      .map(r => {
        let entityKeys = [];
        try { entityKeys = JSON.parse(r.entity_keys_json || '[]'); } catch {}
        const hay = `${r.title} ${r.summary} ${entityKeys.join(' ')}`.toLowerCase();
        const hits = tokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0);
        const score = Number(r.salience || 0.6) + hits * 0.4;
        return {
          id: r.episode_id,
          sourceKind: r.source_kind,
          sourceRef: r.source_ref,
          title: r.title,
          summary: r.summary,
          entityKeys,
          salience: Number(r.salience),
          taintStatus: r.taint_status,
          taintedReason: r.tainted_reason,
          occurredAtMs: Number(r.occurred_at_ms),
          score,
        };
      })
      .sort((a, b) => b.score - a.score || b.occurredAtMs - a.occurredAtMs)
      .slice(0, limitEpisodes);

    const entKeys = new Set(scoredEntities.map(e => e.key));
    const rawEdges = sql.all('SELECT * FROM kg_edges ORDER BY weight DESC, last_seen_ms DESC LIMIT 120');
    const relatedEdges = rawEdges
      .filter(e => entKeys.has(e.from_key) || entKeys.has(e.to_key))
      .slice(0, 12)
      .map(e => ({
        id: e.edge_id,
        fromKey: e.from_key,
        toKey: e.to_key,
        relation: e.relation,
        weight: Number(e.weight),
        sourceKind: e.source_kind,
      }));

    const lines = [];
    if (scoredEntities.length) {
      lines.push(
        'Entities: ' +
          scoredEntities
            .slice(0, 8)
            .map(e => `[${e.type}] ${e.label}${e.summary ? ` (${e.summary.slice(0, 60)})` : ''}`)
            .join(' · ')
      );
    }
    if (scoredEpisodes.length) {
      for (const ep of scoredEpisodes.slice(0, 8)) {
        lines.push(`- [${ep.sourceKind}] ${ep.summary}`);
      }
    }

    return {
      entities: scoredEntities,
      edges: relatedEdges,
      episodes: scoredEpisodes,
      contextText: lines.join('\n').slice(0, 3200),
    };
  };

  const listGraphSnapshot = ({ sourceKind = 'all', taintStatus = 'all', query = '', limit = 50 } = {}) => {
    ensureSchema();
    const q = cleanText(query, 80).toLowerCase();
    const allEntities = sql.all('SELECT * FROM kg_entities ORDER BY salience DESC, last_seen_ms DESC LIMIT 200');
    const allEdges = sql.all('SELECT * FROM kg_edges ORDER BY weight DESC, last_seen_ms DESC LIMIT 200');
    const allEpisodes = sql.all('SELECT * FROM kg_episodes ORDER BY occurred_at_ms DESC LIMIT 250');

    const bySource = {};
    let quarantinedCount = 0;
    for (const ep of allEpisodes) {
      bySource[ep.source_kind] = (bySource[ep.source_kind] || 0) + 1;
      if (ep.taint_status === 'quarantined') quarantinedCount += 1;
    }

    const filterText = (str = '') => !q || String(str).toLowerCase().includes(q);
    const entities = allEntities
      .filter(e => (sourceKind === 'all' || e.source_kind === sourceKind) && filterText(`${e.label} ${e.summary} ${e.entity_type}`))
      .slice(0, limit)
      .map(e => ({
        key: e.entity_key,
        type: e.entity_type,
        label: e.label,
        summary: e.summary,
        sourceKind: e.source_kind,
        salience: Number(e.salience),
        mentionCount: Number(e.mention_count),
        lastSeenMs: Number(e.last_seen_ms),
      }));

    const episodes = allEpisodes
      .filter(ep => {
        if (sourceKind !== 'all' && ep.source_kind !== sourceKind) return false;
        if (taintStatus !== 'all' && ep.taint_status !== taintStatus) return false;
        return filterText(`${ep.title} ${ep.summary} ${ep.source_ref}`);
      })
      .slice(0, limit)
      .map(ep => {
        let entityKeys = [];
        try { entityKeys = JSON.parse(ep.entity_keys_json || '[]'); } catch {}
        return {
          id: ep.episode_id,
          sourceKind: ep.source_kind,
          sourceRef: ep.source_ref,
          title: ep.title,
          summary: ep.summary,
          entityKeys,
          salience: Number(ep.salience),
          taintStatus: ep.taint_status,
          taintedReason: ep.tainted_reason,
          occurredAtMs: Number(ep.occurred_at_ms),
        };
      });

    const edges = allEdges
      .filter(ed => sourceKind === 'all' || ed.source_kind === sourceKind)
      .slice(0, limit)
      .map(ed => ({
        id: ed.edge_id,
        fromKey: ed.from_key,
        toKey: ed.to_key,
        relation: ed.relation,
        weight: Number(ed.weight),
        sourceKind: ed.source_kind,
      }));

    return {
      entities,
      edges,
      episodes,
      stats: {
        entityCount: allEntities.length,
        edgeCount: allEdges.length,
        episodeCount: allEpisodes.length,
        quarantinedCount,
        bySource,
      },
    };
  };

  const resolveQuarantinedEpisode = ({ episodeId = '', action = 'approve' } = {}) => {
    ensureSchema();
    const id = String(episodeId || '').trim();
    if (!id) return { ok: false, error: 'episodeId is required' };
    const existing = sql.get('SELECT * FROM kg_episodes WHERE episode_id = ?', id);
    if (!existing) return { ok: false, error: 'Episode not found' };
    if (action === 'discard') {
      sql.run('DELETE FROM kg_episodes WHERE episode_id = ?', id);
      return { ok: true, action: 'discard', episodeId: id };
    }
    sql.run("UPDATE kg_episodes SET taint_status = 'approved', tainted_reason = '' WHERE episode_id = ?", id);
    return {
      ok: true,
      action: 'approve',
      episodeId: id,
      summary: existing.summary,
      sourceKind: existing.source_kind,
    };
  };

  const projectMemorySummary = ({ existingMemory = '', maxChars = 6000 } = {}) => {
    ensureSchema();
    const manualLines = String(existingMemory || '')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map(l => l.trimEnd())
      .filter(l => l.trim().length > 0);
    const seen = new Set(manualLines.map(l => l.replace(/^[-*•]\s*/, '').trim().toLowerCase()));
    const approvedEpisodes = sql.all(
      "SELECT source_kind, summary FROM kg_episodes WHERE taint_status = 'approved' ORDER BY salience DESC, occurred_at_ms DESC LIMIT 25"
    );
    const out = [...manualLines];
    for (const ep of approvedEpisodes) {
      const line = `[${ep.source_kind}] ${ep.summary}`.replace(/\s+/g, ' ').trim();
      const norm = line.toLowerCase();
      if (!line || seen.has(norm)) continue;
      seen.add(norm);
      out.push(`- ${line}`);
      if (out.join('\n').length >= maxChars) break;
    }
    while (out.join('\n').length > maxChars && out.length > 1) {
      out.shift();
    }
    return out.join('\n').slice(0, maxChars);
  };

  const pruneOldRecords = ({ maxSnapshots = 600, maxEpisodes = 500, maxEntities = 400 } = {}) => {
    ensureSchema();
    sql.run(
      'DELETE FROM source_state_snapshots WHERE source_key NOT IN (SELECT source_key FROM source_state_snapshots ORDER BY last_seen_ms DESC LIMIT ?)',
      maxSnapshots
    );
    sql.run(
      'DELETE FROM kg_episodes WHERE episode_id NOT IN (SELECT episode_id FROM kg_episodes ORDER BY occurred_at_ms DESC LIMIT ?)',
      maxEpisodes
    );
    sql.run(
      'DELETE FROM kg_entities WHERE entity_key NOT IN (SELECT entity_key FROM kg_entities ORDER BY salience DESC, last_seen_ms DESC LIMIT ?)',
      maxEntities
    );
  };

  return {
    ensureSchema,
    computeAndRecordSourceDiff,
    upsertGraphUpdates,
    queryRelevantGraphContext,
    listGraphSnapshot,
    resolveQuarantinedEpisode,
    projectMemorySummary,
    pruneOldRecords,
  };
}
