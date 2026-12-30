import {
  buildTopicRegex,
  createDecisionHash,
  evaluateCueMatch,
  getPackProspectiveIntentions,
  normalizeProactivityCalibration,
  normalizeProspectiveIntention,
} from "./proactivity-signals.js";

export interface MistakeViewpoint {
  key: string;
  mode: 'study' | 'coding';
  subject: string;
  topic: string;
  constraint: string;
  causalViewpoint: string;
  count: number;
  evidenceSamples: string[];
  keywords: string[];
  matchedIntentionId: string;
  matchedIntentionTitle: string;
}

export interface SocraticFrictionEvaluation {
  shouldInject: boolean;
  reason: string;
  mode: 'study' | 'coding' | 'none';
  triggerReason: string;
  topViewpoint: MistakeViewpoint | null;
  hypothesisCheckQuestion: string;
  promptDirective: string;
  firedIntentionIds: string[];
}

const SOCRATIC_DIRECT_ANSWER_BYPASS_RE = /\b(?:just\s+(?:give|show|tell|fix|write)|skip\s+(?:the\s+)?(?:question|hint|check|friction)|direct\s+answer|no\s+(?:hints?|questions?)|full\s+(?:solution|code|steps?)\s+now|answer\s+directly)\b/i;
const SOCRATIC_NEG_BEFORE_RE = /(?:do\s+not|don['’]?t|never|without|not\s+to|no)\s+(?:\w+\s+){0,3}$/i;
const SOCRATIC_HINGLISH_NEG_AFTER_RE = /^\s*(?:mat|nahi|nahin|na|nhi)(?:\s+(?:chahiye|dena|do|batao|batana))?\b/i;
function isDirectAnswerBypassRequested(query = ''): boolean {
  const s = String(query || '');
  const re = new RegExp(SOCRATIC_DIRECT_ANSWER_BYPASS_RE.source, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    const before = s.slice(Math.max(0, m.index - 28), m.index);
    const after = s.slice(m.index + m[0].length, m.index + m[0].length + 18);
    if (SOCRATIC_NEG_BEFORE_RE.test(before) || SOCRATIC_HINGLISH_NEG_AFTER_RE.test(after)) {
      continue;
    }
    return true;
  }
  return false;
}
const SOCRATIC_ALREADY_ASKED_RE = /\b(?:before\s+(?:the\s+full\s+steps|jumping\s+to\s+the\s+patch|walking\s+through|writing\s+code)|which\s+(?:constraint|assumption|invariant|step)\s+tripped|what\s+(?:invariant|constraint|edge\s+case)\s+do\s+you\s+suspect|quick\s+hypothesis\s+check)\b/i;
const SOCRATIC_CODING_QUERY_RE = /\b(?:fix|debug|fail(?:ing|ed|ure)?|error|bug|test|tests|tsc|typescript|lint|build|patch|compile|crash|exception|regression|stack|diagnos\w*|syntax)\b/i;
const SOCRATIC_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'your', 'about', 'into', 'what', 'which',
  'when', 'where', 'why', 'how', 'solve', 'help', 'please', 'can', 'could', 'would', 'explain',
  'show', 'check', 'make', 'using', 'issue', 'problem', 'attempt', 'attempts', 'recent', 'last',
  'general', 'brief', 'item', 'error', 'mistake', 'quiz', 'miss', 'notes', 'note',
]);

function extractFrictionTokens(raw = '', maxTokens = 20): string[] {
  const words = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9._/-]+/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[._/-]+|[._/-]+$/g, ''))
    .filter((w) => w.length >= 3 && !SOCRATIC_STOPWORDS.has(w));
  return Array.from(new Set(words)).slice(0, maxTokens);
}

function cleanFrictionStr(val: any = '', maxLen = 140): string {
  return String(val ?? '')
    .replace(/[\x00-\x1f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function parseTrackTagLine(line = ''): {
  subject: string;
  topic: string;
  tag: string;
  note: string;
  conf?: string;
} | null {
  const str = String(line || '').trim();
  const m = str.match(/\[TRACK\s*\|([^\]]+)\]/i);
  if (!m) return null;
  const parts = m[1].split('|').map((s) => s.trim());
  const kv: Record<string, string> = {};
  for (const part of parts) {
    const idx = part.indexOf(':');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim().toLowerCase();
    const v = part.slice(idx + 1).trim();
    if (k && v) kv[k] = v;
  }
  const topic = cleanFrictionStr(kv.topic || kv.component || kv.area || '', 80);
  const subject = cleanFrictionStr(kv.subject || 'General', 48);
  const tag = cleanFrictionStr(kv.error || kv.issue || 'mistake', 80);
  const note = cleanFrictionStr(kv.action || '', 140);
  const rawConf = String(kv.conf || kv.confidence || '').trim().toLowerCase();
  const conf = rawConf.startsWith('hi') ? 'High' : rawConf.startsWith('med') || rawConf.startsWith('mid') ? 'Med' : rawConf.startsWith('lo') ? 'Low' : '';
  if (!topic && !tag) return null;
  return conf ? { subject, topic: topic || subject, tag, note, conf } : { subject, topic: topic || subject, tag, note };
}

function inferViewpointMode(subject = '', topic = '', tag = '', explicitMode = ''): 'study' | 'coding' {
  if (explicitMode === 'coding') return 'coding';
  const combined = `${subject} ${topic} ${tag}`.toLowerCase();
  if (
    /\b(?:coding|engineering|typescript|tsc|syntax|exec_failure|diagnostics|vitest|jest|eslint|build|regression|concurrency|timeout|security)\b/.test(
      combined
    ) ||
    /\.(?:ts|tsx|js|mjs|cjs|py|json)\b/.test(combined)
  ) {
    return 'coding';
  }
  return 'study';
}

export function distillRecurringMistakeViewpoints({
  mistakes = [],
  codingFailureSignals = [],
  intentions = [],
  kgEpisodes = [],
  kgEntities = [],
  recentMessages = [],
  domainPack = null,
}: any = {}): MistakeViewpoint[] {
  const activeIntentions = (
    Array.isArray(intentions) && intentions.length ? intentions : getPackProspectiveIntentions(domainPack)
  )
    .map((i: any) => normalizeProspectiveIntention(i))
    .filter((i) => i.enabled && i.triggerType === 'error_recurrence');

  interface RawSignal {
    mode: 'study' | 'coding';
    subject: string;
    topic: string;
    constraint: string;
    sample: string;
    count: number;
    primaryLog: boolean;
  }

  const signals: RawSignal[] = [];

  for (const m of Array.isArray(mistakes) ? mistakes : []) {
    if (!m) continue;
    if (typeof m === 'string') {
      const parsed = parseTrackTagLine(m);
      if (parsed) {
        signals.push({
          mode: inferViewpointMode(parsed.subject, parsed.topic, parsed.tag),
          subject: parsed.subject,
          topic: parsed.topic,
          constraint: parsed.tag || parsed.note || 'recurring trap',
          sample: cleanFrictionStr(`${parsed.topic}: ${parsed.tag} ${parsed.note}`, 140),
          count: 1,
          primaryLog: true,
        });
      } else {
        const clean = cleanFrictionStr(m, 140);
        if (!clean) continue;
        const head = clean.split(/[:\-–(]/)[0]?.trim() || clean.slice(0, 48);
        signals.push({
          mode: inferViewpointMode('', clean, ''),
          subject: 'General',
          topic: cleanFrictionStr(head, 64) || 'Topic',
          constraint: clean,
          sample: clean,
          count: 1,
          primaryLog: true,
        });
      }
      continue;
    }
    if (typeof m === 'object') {
      const subject = cleanFrictionStr(m.subject || 'General', 48) || 'General';
      const topic = cleanFrictionStr(m.topic || m.title || m.component || subject, 72) || subject;
      const tag = cleanFrictionStr(m.tag || m.error || '', 72);
      const note = cleanFrictionStr(m.note || m.action || m.message || '', 120);
      const constraint = cleanFrictionStr(
        tag && note && !note.toLowerCase().includes(tag.toLowerCase())
          ? `${tag} (${note})`
          : note || tag || topic,
        110
      );
      const cnt = Math.max(1, Math.min(20, Math.round(Number(m.count) || 1)));
      signals.push({
        mode: inferViewpointMode(subject, topic, `${tag} ${note}`, m.mode),
        subject,
        topic,
        constraint,
        sample: cleanFrictionStr(`${topic}: ${constraint}`, 140),
        count: cnt,
        primaryLog: true,
      });
    }
  }

  for (const cf of Array.isArray(codingFailureSignals) ? codingFailureSignals : []) {
    if (!cf || typeof cf !== 'object') continue;
    const target = cleanFrictionStr(cf.target || cf.path || cf.command || cf.signature || 'workspace', 72);
    const kind = cleanFrictionStr(cf.kind || 'exec_failure', 32);
    const msg = cleanFrictionStr(cf.message || cf.signature || 'check failed', 120);
    const cnt = Math.max(1, Math.min(20, Math.round(Number(cf.count) || 1)));
    signals.push({
      mode: 'coding',
      subject: 'Coding',
      topic: target,
      constraint: cleanFrictionStr(msg || `${kind} in ${target}`, 110),
      sample: cleanFrictionStr(`${target}: ${msg}`, 140),
      count: cnt,
      primaryLog: true,
    });
  }

  for (const msg of (Array.isArray(recentMessages) ? recentMessages : []).slice(-12)) {
    const txt = typeof msg === 'string' ? msg : String(msg?.text || msg?.parts?.[0]?.text || '');
    if (!txt || !/\[TRACK\s*\|/i.test(txt)) continue;
    const matches = txt.match(/\[TRACK\s*\|[^\]]+\]/gi) || [];
    for (const line of matches.slice(0, 4)) {
      const parsed = parseTrackTagLine(line);
      if (!parsed) continue;
      signals.push({
        mode: inferViewpointMode(parsed.subject, parsed.topic, parsed.tag),
        subject: parsed.subject,
        topic: parsed.topic,
        constraint: cleanFrictionStr(parsed.tag || parsed.note || 'recurring trap', 110),
        sample: cleanFrictionStr(`${parsed.topic}: ${parsed.tag}`, 140),
        count: 1,
        primaryLog: false,
      });
    }
  }

  for (const ep of (Array.isArray(kgEpisodes) ? kgEpisodes : []).slice(0, 16)) {
    if (!ep || ep.taintStatus === 'quarantined') continue;
    const isMistakeEp =
      ep.sourceKind === 'tracker' ||
      (Array.isArray(ep.entityKeys) &&
        ep.entityKeys.some((k: string) => /mistake|weakness|error|regression/i.test(String(k))));
    if (!isMistakeEp) continue;
    const summary = cleanFrictionStr(ep.summary || ep.title || '', 130);
    if (!summary) continue;
    const parsed = parseTrackTagLine(summary);
    if (parsed) {
      signals.push({
        mode: inferViewpointMode(parsed.subject, parsed.topic, parsed.tag),
        subject: parsed.subject,
        topic: parsed.topic,
        constraint: cleanFrictionStr(parsed.tag || parsed.note, 110),
        sample: summary,
        count: 1,
        primaryLog: false,
      });
    }
  }

  for (const ent of (Array.isArray(kgEntities) ? kgEntities : []).slice(0, 16)) {
    if (!ent || !/mistake_pattern|weakness/i.test(String(ent.type || ''))) continue;
    const label = cleanFrictionStr(ent.label || ent.name || '', 72);
    if (!label) continue;
    signals.push({
      mode: inferViewpointMode('', label, String(ent.summary || '')),
      subject: cleanFrictionStr(ent.subject || 'Pattern', 48),
      topic: label,
      constraint: cleanFrictionStr(ent.summary || label, 110),
      sample: cleanFrictionStr(`${label}: ${ent.summary || ''}`, 140),
      count: Math.max(1, Math.round(Number(ent.mentions || ent.count || 1))),
      primaryLog: false,
    });
  }

  const clusters = new Map<
    string,
    {
      mode: 'study' | 'coding';
      subject: string;
      topic: string;
      constraints: string[];
      samples: string[];
      seenSamples: Set<string>;
      seenTags: Set<string>;
      primaryCount: number;
      count: number;
    }
  >();

  for (const sig of signals) {
    const normTopic = sig.topic.toLowerCase().replace(/[^a-z0-9./]+/g, ' ').trim();
    const normSubj = sig.subject.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const clusterKey = `${sig.mode}:${normSubj || 'general'}:${normTopic || 'general'}`;
    let cur = clusters.get(clusterKey);
    if (!cur) {
      cur = {
        mode: sig.mode,
        subject: sig.subject,
        topic: sig.topic,
        constraints: [],
        samples: [],
        seenSamples: new Set<string>(),
        seenTags: new Set<string>(),
        primaryCount: 0,
        count: 0,
      };
      clusters.set(clusterKey, cur);
    }
    const sampleKey = sig.sample.toLowerCase();
    const baseTagKey = cleanFrictionStr(sig.constraint.split(/[(:;]/)[0] || '', 48).toLowerCase();
    if (!sig.primaryLog) {
      if (sampleKey && cur.seenSamples.has(sampleKey)) {
        continue;
      }
      if (cur.primaryCount > 0 && baseTagKey && cur.seenTags.has(baseTagKey)) {
        continue;
      }
    }
    if (sampleKey) cur.seenSamples.add(sampleKey);
    if (baseTagKey) cur.seenTags.add(baseTagKey);
    if (sig.primaryLog) cur.primaryCount += sig.count;
    cur.count += sig.count;
    if (sig.constraint && !cur.constraints.includes(sig.constraint)) {
      cur.constraints.push(sig.constraint);
    }
    if (sig.sample && cur.samples.length < 4) {
      cur.samples.push(sig.sample);
    }
  }

  const out: MistakeViewpoint[] = [];
  for (const [key, cl] of clusters.entries()) {
    const hay = `${cl.subject} ${cl.topic} ${cl.constraints.join(' ')} ${cl.samples.join(' ')}`;
    const matchedInt =
      activeIntentions.find((int) => {
        const re = buildTopicRegex(int);
        return !re || re.test(hay);
      }) || null;

    const shortConstraint = cleanFrictionStr(
      cl.constraints.slice(0, 2).join('; ') || `${cl.topic} recurring miss`,
      105
    );
    const causalViewpoint = cleanFrictionStr(
      `${cl.count}x ${cl.topic} pattern — ${shortConstraint}`,
      140
    );
    const keywords = extractFrictionTokens(`${cl.subject} ${cl.topic} ${shortConstraint}`, 14);
    out.push({
      key,
      mode: cl.mode,
      subject: cl.subject,
      topic: cl.topic,
      constraint: shortConstraint,
      causalViewpoint,
      count: cl.count,
      evidenceSamples: cl.samples,
      keywords,
      matchedIntentionId: matchedInt ? matchedInt.id : '',
      matchedIntentionTitle: matchedInt ? matchedInt.title : '',
    });
  }

  out.sort((a, b) => {
    const intDiff = Number(Boolean(b.matchedIntentionId)) - Number(Boolean(a.matchedIntentionId));
    if (b.count !== a.count) return b.count - a.count;
    return intDiff;
  });
  return out;
}

export function evaluateSocraticProductiveFriction({
  queryText = '',
  topicScope = '',
  intentions = [],
  studyState = {},
  codingSession = null,
  codingFailureSignals = [],
  domainPack = null,
  calibration = {},
  threadRole = 'worker',
  isAutonomous = false,
  isBackground = false,
  priorTurnsCount = 0,
  lastAssistantText = '',
  clarificationResolved = false,
  kgEpisodes = [],
  kgEntities = [],
  recentMessages = [],
  nowMs = Date.now(),
}: any = {}): SocraticFrictionEvaluation {
  const abstain = (reason: string): SocraticFrictionEvaluation => ({
    shouldInject: false,
    reason,
    mode: 'none',
    triggerReason: '',
    topViewpoint: null,
    hypothesisCheckQuestion: '',
    promptDirective: '',
    firedIntentionIds: [],
  });

  const cal = normalizeProactivityCalibration(calibration);
  if (cal.dndEnabled) return abstain('dnd_active');
  if (isAutonomous || isBackground || threadRole === 'side') return abstain('non_interactive_turn');

  const cleanQuery = String(queryText || '').trim();
  if (!cleanQuery) return abstain('empty_query');
  if (/^\/(?:btw|diff|dispatch|synthesize)\b/i.test(cleanQuery)) return abstain('explicit_slash_command');
  if (isDirectAnswerBypassRequested(cleanQuery)) return abstain('user_requested_direct_answer');

  const cleanLastAssistant = String(lastAssistantText || '').trim();
  if (cleanLastAssistant && SOCRATIC_ALREADY_ASKED_RE.test(cleanLastAssistant)) {
    return abstain('already_asked_hypothesis_check');
  }
  if (clarificationResolved && Number(priorTurnsCount) > 0) {
    return abstain('clarification_already_resolved');
  }

  const sessionFailures = Array.isArray(codingFailureSignals) && codingFailureSignals.length
    ? codingFailureSignals
    : Array.isArray(codingSession?.recentFailures)
      ? codingSession.recentFailures
      : [];
  const codingSessionActive = Boolean(codingSession && (codingSession.sessionId || sessionFailures.length > 0));

  const studyMistakes = Array.isArray(studyState?.mistakes) ? studyState.mistakes : [];
  const codingAsMistakes = sessionFailures.map((cf: any) => ({
    mode: 'coding',
    subject: 'Engineering',
    topic: cleanFrictionStr(cf?.target || cf?.path || cf?.command || 'Code Check', 72),
    tag: cleanFrictionStr(cf?.kind || 'regression', 40),
    note: cleanFrictionStr(cf?.message || cf?.signature || 'test/type failure', 120),
    count: Math.max(1, Number(cf?.count) || 1),
  }));

  const combinedStudyState = {
    ...(studyState && typeof studyState === 'object' ? studyState : {}),
    mistakes: [...studyMistakes, ...codingAsMistakes],
  };

  const activeErrorIntentions = (
    Array.isArray(intentions) && intentions.length ? intentions : getPackProspectiveIntentions(domainPack)
  )
    .map((i: any) => normalizeProspectiveIntention(i))
    .filter((i) => i.enabled && i.triggerType === 'error_recurrence');

  const firedIntentionIds: string[] = [];
  const firedIntentionCountMap = new Map<string, number>();
  const firedRegexes: RegExp[] = [];
  for (const int of activeErrorIntentions) {
    const match = evaluateCueMatch(int, combinedStudyState, nowMs);
    if (match.matched) {
      firedIntentionIds.push(int.id);
      firedIntentionCountMap.set(int.id, Math.max(2, Number(match.count) || 2));
      const re = buildTopicRegex(int);
      if (re) firedRegexes.push(re);
    }
  }

  const viewpoints = distillRecurringMistakeViewpoints({
    mistakes: studyMistakes,
    codingFailureSignals: sessionFailures,
    intentions: activeErrorIntentions,
    kgEpisodes,
    kgEntities,
    recentMessages,
    domainPack,
  });

  const recurringViewpoints = viewpoints.filter((v) => {
    if (v.mode === 'coding' && codingSessionActive && v.count >= 2) return true;
    if (v.matchedIntentionId && firedIntentionIds.includes(v.matchedIntentionId)) return true;
    if (firedIntentionIds.length > 0 && v.count >= 2) return true;
    return false;
  });

  if (!recurringViewpoints.length) {
    return abstain(firedIntentionIds.length ? 'no_clustered_viewpoint' : 'error_recurrence_not_fired');
  }

  const queryScopeHay = `${cleanQuery} ${String(topicScope || '')}`.toLowerCase();
  const queryTokens = new Set(extractFrictionTokens(queryScopeHay, 24));
  const isCodingQuery = codingSessionActive || SOCRATIC_CODING_QUERY_RE.test(cleanQuery);

  const scored = recurringViewpoints
    .map((vp) => {
      let overlap = 0;
      for (const kw of vp.keywords) {
        if (queryTokens.has(kw) || (kw.length >= 4 && queryScopeHay.includes(kw))) {
          overlap += 1;
        }
      }
      const topicLower = vp.topic.toLowerCase();
      if (topicLower.length >= 3 && queryScopeHay.includes(topicLower)) {
        overlap += 2;
      }
      const modeMatchesCoding = vp.mode === 'coding' && isCodingQuery && (overlap > 0 || SOCRATIC_CODING_QUERY_RE.test(cleanQuery));
      const intentionReMatchesQuery =
        Boolean(vp.matchedIntentionId) &&
        firedRegexes.some((re) => re.test(queryScopeHay));
      const isRelevant = overlap > 0 || modeMatchesCoding || intentionReMatchesQuery;
      const relevanceScore = overlap * 10 + (modeMatchesCoding ? 8 : 0) + (intentionReMatchesQuery ? 4 : 0) + vp.count;
      return { vp, isRelevant, relevanceScore };
    })
    .filter((entry) => entry.isRelevant)
    .sort((a, b) => b.relevanceScore - a.relevanceScore);

  if (!scored.length) {
    return abstain('query_unrelated_to_error_recurrence');
  }

  const topViewpoint = scored[0].vp;
  const triggerReason = topViewpoint.matchedIntentionId
    ? `error_recurrence:${topViewpoint.matchedIntentionId}`
    : `${topViewpoint.mode}_error_recurrence`;

  const shortHint = cleanFrictionStr(
    topViewpoint.constraint.replace(/^[^:]+:\s*/, ''),
    64
  );
  const attemptCount = Math.max(
    topViewpoint.count,
    topViewpoint.matchedIntentionId ? (firedIntentionCountMap.get(topViewpoint.matchedIntentionId) || 0) : 0
  );
  const hypothesisCheckQuestion =
    topViewpoint.mode === 'coding'
      ? `Before jumping to the patch, which invariant or edge case do you suspect caused your last ${attemptCount} ${topViewpoint.topic} failures (${shortHint})?`
      : `Before the full steps, which constraint tripped your last ${attemptCount} ${topViewpoint.topic} attempts (${shortHint})?`;

  const promptDirective = [
    `Recurring mistake viewpoint (${topViewpoint.causalViewpoint}).`,
    `To prevent passive answer-dumping, open your reply with ONE 1-line Socratic hypothesis check tailored to the user's request:`,
    `"${hypothesisCheckQuestion}"`,
    `Hold the full step-by-step walkthrough or code patch until they respond with a brief guess (or offer at most a 1-line hint if they are stuck), unless they explicitly asked for the direct solution.`,
  ].join('\n');

  return {
    shouldInject: true,
    reason: 'error_recurrence_socratic_friction',
    mode: topViewpoint.mode,
    triggerReason,
    topViewpoint,
    hypothesisCheckQuestion,
    promptDirective,
    firedIntentionIds,
  };
}

// ---------------------------------------------------------------------------
// Step 7: Self-Pruning Outbox & Follow-Up Queues ("Replannable Queues")
// Reference: arXiv:2605.06717 (Agentic Coding Needs Proactivity, Not Just Autonomy)
// ---------------------------------------------------------------------------

export interface PrunedQueueEntry<T = any> {
  item: T;
  id: string;
  staleReason: 'already_practiced' | 'state_hash_changed' | 'topic_fixed' | 'evidence_resolved';
  matchedTopic: string;
}

export interface PruneProactiveQueuesResult<TOutbox = any, TFollowup = any, TNudge = any> {
  currentStateHash: string;
  activeOutboxItems: TOutbox[];
  staleOutboxItems: Array<PrunedQueueEntry<TOutbox>>;
  activeFollowups: TFollowup[];
  staleFollowups: Array<PrunedQueueEntry<TFollowup>>;
  activeNudge: TNudge | null;
  nudgeIsStale: boolean;
  nudgeStaleReason: '' | 'already_practiced' | 'state_hash_changed' | 'topic_fixed' | 'evidence_resolved';
  nudgeMatchedTopic: string;
  totalPruned: number;
}

function normalizeQueueTopicToken(raw: any = ''): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, 96);
}

function escapeQueueRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeQueueTimestampMap(
  input: any,
  fallbackTs = Date.now()
): Record<string, number> {
  const out: Record<string, number> = {};
  if (Array.isArray(input)) {
    for (const raw of input) {
      const k = normalizeQueueTopicToken(raw);
      if (k) out[k] = Math.max(out[k] || 0, fallbackTs);
    }
    return out;
  }
  if (input && typeof input === 'object') {
    for (const [rawKey, rawVal] of Object.entries(input)) {
      const k = normalizeQueueTopicToken(rawKey);
      if (!k) continue;
      if (rawVal === true) {
        out[k] = Math.max(out[k] || 0, fallbackTs);
      } else {
        const ts = Number(rawVal);
        if (Number.isFinite(ts) && ts > 0) {
          out[k] = Math.max(out[k] || 0, Math.trunc(ts));
        }
      }
    }
  }
  return out;
}

function extractQueueItemMatchFields(item: any = {}) {
  const explicitTopics = [
    item?.topicKey,
    item?.subject,
    item?.topic,
    item?.target,
    item?.relPath,
    item?.path,
    item?.intention?.subject,
    item?.intention?.topicKey,
    item?.candidate?.topicKey,
  ]
    .map((v) => normalizeQueueTopicToken(v))
    .filter(Boolean);

  const combinedText = [
    ...explicitTopics,
    item?.title,
    item?.summary,
    item?.reason,
    item?.prompt,
    item?.contentPreview,
    item?.candidate?.title,
    item?.candidate?.evidenceSummary,
    item?.intention?.title,
    item?.intention?.topicPattern,
    item?.cueMatch?.evidenceSummary,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  return { explicitTopics, combinedText };
}

function matchQueueItemTopic(
  item: any,
  topicTimestamps: Record<string, number>
): { matchedTopic: string; tsMs: number } | null {
  const entries = Object.entries(topicTimestamps);
  if (!entries.length) return null;

  const { explicitTopics, combinedText } = extractQueueItemMatchFields(item);
  let bestMatch: { matchedTopic: string; tsMs: number } | null = null;

  for (const [topicKey, tsMs] of entries) {
    if (!topicKey || !(tsMs > 0)) continue;
    const spaced = topicKey.replace(/[_:/\\-]+/g, ' ').replace(/\s+/g, ' ').trim();
    const variants = Array.from(new Set([topicKey, spaced].filter((v) => v.length >= 2)));

    let isHit = explicitTopics.some((exp) =>
      variants.some((v) => exp === v || (v.length >= 3 && exp.includes(v)))
    );

    if (!isHit && combinedText) {
      for (const variant of variants) {
        if (variant.length < 3) continue;
        if (variant.includes('/') || variant.includes('.')) {
          if (combinedText.includes(variant)) {
            isHit = true;
            break;
          }
        }
        const re = new RegExp(`(?:^|[^a-z0-9])${escapeQueueRegex(variant)}(?:$|[^a-z0-9])`, 'i');
        if (re.test(combinedText)) {
          isHit = true;
          break;
        }
      }
    }

    if (isHit && (!bestMatch || tsMs > bestMatch.tsMs)) {
      bestMatch = { matchedTopic: topicKey, tsMs };
    }
  }

  return bestMatch;
}

function resolveQueueItemCreatedAtMs(item: any = {}): number {
  const direct = Number(item?.createdAtMs ?? item?.surfacedAtMs ?? 0);
  if (Number.isFinite(direct) && direct > 0) return Math.trunc(direct);
  const iso = Date.parse(String(item?.createdAt || ''));
  return Number.isFinite(iso) && iso > 0 ? Math.trunc(iso) : 0;
}

function resolveQueueItemStateHash(item: any = {}): string {
  return String(
    item?.stateHash ||
      item?.evidenceHash ||
      item?.snapshotHash ||
      item?.candidate?.stateHash ||
      item?.intention?.stateHash ||
      ''
  ).trim();
}

export function computeProactiveQueueStateHash({
  studyState = {},
  recentPracticedTopics = null,
  codingSession = null,
  resolvedTopics = null,
  dueCards,
  extraHash = '',
}: any = {}): string {
  const practicedMap = normalizeQueueTimestampMap(
    recentPracticedTopics ?? studyState?.historySignals?.recentPracticedTopics ?? {}
  );
  const resolvedMap = normalizeQueueTimestampMap(resolvedTopics);

  const mistakes = (Array.isArray(studyState?.mistakes) ? studyState.mistakes : [])
    .slice(0, 40)
    .map((m: any) =>
      typeof m === 'string'
        ? m.trim().toLowerCase().slice(0, 96)
        : `${m?.subject || ''}:${m?.topic || ''}:${m?.tag || ''}:${m?.error || ''}`.toLowerCase().slice(0, 96)
    )
    .filter(Boolean)
    .sort();

  const lowMocks = (Array.isArray(studyState?.mocks) ? studyState.mocks : [])
    .filter((m: any) => {
      const acc = Number(m?.accuracyPct ?? m?.accuracy ?? m?.scorePct ?? m?.score ?? 100);
      return !Number.isFinite(acc) || acc < 75;
    })
    .map((m: any) => {
      const acc = Number(m?.accuracyPct ?? m?.accuracy ?? m?.score ?? 0);
      return `${m?.title || m?.exam || ''}:${Number.isFinite(acc) ? Math.round(acc) : 'invalid'}`.toLowerCase();
    })
    .sort();

  const codingFailures = (Array.isArray(codingSession?.recentFailures) ? codingSession.recentFailures : [])
    .slice(0, 20)
    .map((cf: any) => `${cf?.kind || ''}:${cf?.target || cf?.path || ''}:${cf?.count || 1}:${cf?.signature || ''}`.toLowerCase())
    .sort();

  const practicedEntries = Object.entries(practicedMap)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, ts]) => `${k}:${Math.trunc(ts)}`);

  const resolvedKeys = Object.keys(resolvedMap).sort();
  const effectiveDue = Math.max(
    0,
    Number.isFinite(Number(dueCards))
      ? Number(dueCards)
      : Number(studyState?.dueCards ?? studyState?.pendingReviews ?? 0) || 0
  );

  const seed = JSON.stringify({
    mistakes,
    lowMocks,
    codingFailures,
    dueCards: effectiveDue,
    practicedEntries,
    resolvedKeys,
    extraHash: String(extraHash || '').trim(),
  });
  return `qstate-${createDecisionHash(seed).slice(-12)}`;
}

function evaluateSingleQueueItemStaleness(
  item: any,
  {
    practicedMap,
    resolvedMap,
    currentStateHash,
    studyState,
    practiceCooldownMs,
    nowMs,
  }: {
    practicedMap: Record<string, number>;
    resolvedMap: Record<string, number>;
    currentStateHash: string;
    studyState: any;
    practiceCooldownMs: number;
    nowMs: number;
  }
): {
  isStale: boolean;
  staleReason: '' | 'already_practiced' | 'state_hash_changed' | 'topic_fixed' | 'evidence_resolved';
  matchedTopic: string;
} {
  if (!item || typeof item !== 'object') {
    return { isStale: false, staleReason: '', matchedTopic: '' };
  }
  const kind = String(item.kind || '').trim().toLowerCase();
  if (kind === 'browser_takeover') {
    return { isStale: false, staleReason: '', matchedTopic: '' };
  }

  const resolvedHit = matchQueueItemTopic(item, resolvedMap);
  if (resolvedHit) {
    return {
      isStale: true,
      staleReason: 'topic_fixed',
      matchedTopic: resolvedHit.matchedTopic,
    };
  }

  const practicedHit = matchQueueItemTopic(item, practicedMap);
  if (practicedHit) {
    const itemCreatedAtMs = resolveQueueItemCreatedAtMs(item);
    const ageSincePractice = nowMs - practicedHit.tsMs;
    const withinCooldown = ageSincePractice >= -5_000 && ageSincePractice < practiceCooldownMs;
    const practicedAfterCreated = itemCreatedAtMs > 0 && practicedHit.tsMs >= itemCreatedAtMs - 5_000;
    if (withinCooldown || practicedAfterCreated) {
      return {
        isStale: true,
        staleReason: 'already_practiced',
        matchedTopic: practicedHit.matchedTopic,
      };
    }
  }

  const itemStateHash = resolveQueueItemStateHash(item);
  if (itemStateHash && currentStateHash && itemStateHash !== currentStateHash) {
    return {
      isStale: true,
      staleReason: 'state_hash_changed',
      matchedTopic: String(item?.topicKey || item?.subject || item?.intention?.subject || '').trim().toLowerCase(),
    };
  }

  const hasDueCardMetric =
    typeof studyState?.dueCards === 'number' || typeof studyState?.pendingReviews === 'number';
  const dueCount = Number(studyState?.dueCards ?? studyState?.pendingReviews ?? -1);
  if (hasDueCardMetric && dueCount === 0) {
    const { combinedText } = extractQueueItemMatchFields(item);
    const isFlashcardDueItem =
      item?.intention?.triggerType === 'due_flashcards' ||
      item?.intention?.id === 'int-due-flashcards' ||
      item?.candidate?.id === 'int-due-flashcards' ||
      /\b(?:sm-?2\s+flashcards?|due\s+flashcards?|spaced-repetition\s+cards?)\b/i.test(combinedText);
    if (isFlashcardDueItem) {
      return {
        isStale: true,
        staleReason: 'evidence_resolved',
        matchedTopic: 'flashcards',
      };
    }
  }

  return { isStale: false, staleReason: '', matchedTopic: '' };
}

export function pruneStaleProactiveQueueItems<TOutbox = any, TFollowup = any, TNudge = any>({
  outboxItems = [],
  followups = [],
  activeNudge = null,
  recentPracticedTopics = null,
  currentStateHash = '',
  resolvedTopics = null,
  studyState = {},
  codingSession = null,
  practiceCooldownMs = 6 * 3_600_000,
  nowMs = Date.now(),
}: any = {}): PruneProactiveQueuesResult<TOutbox, TFollowup, TNudge> {
  const practicedMap = normalizeQueueTimestampMap(
    recentPracticedTopics ?? studyState?.historySignals?.recentPracticedTopics ?? {},
    nowMs
  );
  const resolvedMap = normalizeQueueTimestampMap(resolvedTopics, nowMs);
  const effectiveHash =
    String(currentStateHash || '').trim() ||
    computeProactiveQueueStateHash({
      studyState,
      recentPracticedTopics: practicedMap,
      codingSession,
      resolvedTopics: resolvedMap,
    });
  const cooldownMs = Math.max(60_000, Number(practiceCooldownMs) || 6 * 3_600_000);

  const ctx = {
    practicedMap,
    resolvedMap,
    currentStateHash: effectiveHash,
    studyState: studyState && typeof studyState === 'object' ? studyState : {},
    practiceCooldownMs: cooldownMs,
    nowMs: Number(nowMs) || Date.now(),
  };

  const activeOutboxItems: TOutbox[] = [];
  const staleOutboxItems: Array<PrunedQueueEntry<TOutbox>> = [];
  for (const item of Array.isArray(outboxItems) ? outboxItems : []) {
    if (!item || typeof item !== 'object') continue;
    const status = String((item as any).status || 'unread').toLowerCase();
    if (status === 'dismissed') continue;
    const check = evaluateSingleQueueItemStaleness(item, ctx);
    if (check.isStale && check.staleReason) {
      staleOutboxItems.push({
        item,
        id: String((item as any).id || ''),
        staleReason: check.staleReason,
        matchedTopic: check.matchedTopic,
      });
    } else {
      activeOutboxItems.push(item);
    }
  }

  const activeFollowups: TFollowup[] = [];
  const staleFollowups: Array<PrunedQueueEntry<TFollowup>> = [];
  for (const fu of Array.isArray(followups) ? followups : []) {
    if (!fu || typeof fu !== 'object') continue;
    const status = String((fu as any).status || 'pending').toLowerCase();
    if (status === 'cancelled' || status === 'completed') continue;
    const check = evaluateSingleQueueItemStaleness(fu, ctx);
    if (check.isStale && check.staleReason) {
      staleFollowups.push({
        item: fu,
        id: String((fu as any).id || ''),
        staleReason: check.staleReason,
        matchedTopic: check.matchedTopic,
      });
    } else {
      activeFollowups.push(fu);
    }
  }

  let nextNudge: TNudge | null = activeNudge || null;
  let nudgeIsStale = false;
  let nudgeStaleReason: '' | 'already_practiced' | 'state_hash_changed' | 'topic_fixed' | 'evidence_resolved' = '';
  let nudgeMatchedTopic = '';
  if (activeNudge && typeof activeNudge === 'object') {
    const check = evaluateSingleQueueItemStaleness(activeNudge, ctx);
    if (check.isStale && check.staleReason) {
      nextNudge = null;
      nudgeIsStale = true;
      nudgeStaleReason = check.staleReason;
      nudgeMatchedTopic = check.matchedTopic;
    }
  }

  return {
    currentStateHash: effectiveHash,
    activeOutboxItems,
    staleOutboxItems,
    activeFollowups,
    staleFollowups,
    activeNudge: nextNudge,
    nudgeIsStale,
    nudgeStaleReason,
    nudgeMatchedTopic,
    totalPruned: staleOutboxItems.length + staleFollowups.length + (nudgeIsStale ? 1 : 0),
  };
}



