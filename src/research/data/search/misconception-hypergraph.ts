// Dual-hypergraph misconception index linking concept hyperedges to recurring error patterns and web traps.

export type ErrorCategory = 'Conceptual' | 'Calculation' | 'Reading' | 'Formula' | 'Time' | 'Trap' | 'Unknown' | string;
export type ConfidenceLevel = 'High' | 'Med' | 'Low' | 'Guess' | 'Unknown' | string;

export interface ConceptHyperedge {
  id: string;
  label: string;
  subject: string;
  unitKey: string;
  tokens: string[];
  mistakeCount: number;
}

export interface ErrorHyperedge {
  id: string;
  label: string;
  errorType: ErrorCategory;
  count: number;
  highConfCount: number;
  topAction: string;
}

export interface ErrorInstance {
  id: string;
  subject: string;
  topic: string;
  normalizedTopic: string;
  errorType: ErrorCategory;
  conf: ConfidenceLevel;
  action: string;
  platform: string;
  date: string;
  source: string;
  count: number;
  tokens: string[];
}

export interface WebTrapPattern {
  id: string;
  subject: string;
  topic: string;
  normalizedTopic: string;
  errorType: ErrorCategory;
  trapText: string;
  pairSource: string;
  pairTarget: string;
  sourceUrl: string;
  sourceTitle: string;
  date: string;
  syllabusNodes: string[];
  linkedConcepts: string[];
  occurrences: number;
}

export interface DualHypergraphBridge {
  conceptHyperedgeId: string;
  errorHyperedgeId: string;
  weight: number;
}

export interface DualHypergraphIndex {
  version: number;
  updatedAt: string;
  conceptHyperedges: ConceptHyperedge[];
  errorHyperedges: ErrorHyperedge[];
  errorInstances: ErrorInstance[];
  webTraps: WebTrapPattern[];
  bridges: DualHypergraphBridge[];
  bridgeEdges: DualHypergraphBridge[];
  stats: {
    conceptHyperedgeCount: number;
    conceptCount: number;
    errorInstanceCount: number;
    errorCount: number;
    highConfCount: number;
    webTrapCount: number;
    bridgeEdgeCount: number;
    bridgeCount: number;
    totalMistakes: number;
  };
}

export interface MisconceptionInputRow {
  topic?: string;
  subject?: string;
  errorType?: string;
  error?: string;
  conf?: string;
  confidence?: string;
  action?: string;
  note?: string;
  trapSummary?: string;
  platform?: string;
  date?: string;
  source?: string;
  unitKey?: string;
  count?: number;
}

export interface UnitMisconceptionLookupResult {
  matches: Array<{
    concept: ConceptHyperedge;
    error: ErrorHyperedge;
    weight: number;
    score: number;
  }>;
  hasHighConfMistake: boolean;
  dominantErrorType: string | null;
  confusableNeighbor: string | null;
  exactTrap: string | null;
  actionDrill: string | null;
  diagnosticPrompt: string | null;
}

const CANONICAL_CONCEPT_SEEDS: ReadonlyArray<{ id: string; subject: string; label: string; tokens: string[] }> = [
  { id: 'c:quant:percentage', subject: 'quant', label: 'Percentage Change & Base', tokens: ['percentage', 'percent', 'base', 'successive', 'change'] },
  { id: 'c:quant:ratio', subject: 'quant', label: 'Ratio & Proportion', tokens: ['ratio', 'proportion', 'mixture', 'alligation'] },
  { id: 'c:quant:si-ci', subject: 'quant', label: 'Simple & Compound Interest', tokens: ['simple', 'compound', 'interest', 'installment', 'rate'] },
  { id: 'c:quant:profit-loss', subject: 'quant', label: 'Profit Loss & Discount', tokens: ['profit', 'loss', 'discount', 'markup', 'cost', 'selling'] },
  { id: 'c:quant:tsd', subject: 'quant', label: 'Time Speed & Distance', tokens: ['time', 'speed', 'distance', 'train', 'boat', 'stream'] },
  { id: 'c:quant:di', subject: 'quant', label: 'Data Interpretation', tokens: ['data', 'interpretation', 'chart', 'graph', 'caselet', 'table'] },
  { id: 'c:reasoning:syllogism', subject: 'reasoning', label: 'Syllogism & Possibility', tokens: ['syllogism', 'possibility', 'only', 'few', 'conclusion'] },
  { id: 'c:reasoning:puzzles', subject: 'reasoning', label: 'Seating & Floor Puzzles', tokens: ['puzzle', 'seating', 'floor', 'flat', 'arrangement', 'scheduling'] },
  { id: 'c:reasoning:inequality', subject: 'reasoning', label: 'Coded Inequality', tokens: ['inequality', 'coded', 'either', 'neither'] },
  { id: 'c:reasoning:critical', subject: 'reasoning', label: 'Critical Reasoning', tokens: ['assumption', 'inference', 'argument', 'course', 'action'] },
  { id: 'c:english:grammar', subject: 'english', label: 'Error Spotting & Grammar', tokens: ['grammar', 'error', 'spotting', 'adjective', 'preposition', 'tense', 'verb'] },
  { id: 'c:english:quantifiers', subject: 'english', label: 'Quantifiers & Modifiers', tokens: ['quantifier', 'quantifiers', 'few', 'little', 'much', 'many', 'countable'] },
  { id: 'c:english:rc', subject: 'english', label: 'Reading Comprehension', tokens: ['reading', 'comprehension', 'passage', 'tone', 'inference'] },
  { id: 'c:ga:monetary-policy', subject: 'general awareness', label: 'Monetary Policy & LAF Corridor', tokens: ['rbi', 'monetary', 'policy', 'mpc', 'repo', 'sdf', 'msf', 'laf', 'corridor', 'reverse'] },
  { id: 'c:ga:reserve-ratios', subject: 'general awareness', label: 'CRR & SLR Reserve Ratios', tokens: ['crr', 'slr', 'cash', 'reserve', 'statutory', 'liquidity', 'interest'] },
  { id: 'c:ga:basel', subject: 'general awareness', label: 'Basel III & Capital Adequacy', tokens: ['basel', 'crar', 'cet1', 'ccb', 'capital', 'tier', 'buffer'] },
  { id: 'c:ga:psl', subject: 'general awareness', label: 'Priority Sector Lending', tokens: ['psl', 'priority', 'sector', 'lending', 'anbc', 'msme', 'agriculture'] },
  { id: 'c:ga:payments', subject: 'general awareness', label: 'Payment Systems & NPCI', tokens: ['upi', 'npci', 'neft', 'rtgs', 'imps', 'cbdc', 'digital', 'rupee'] },
  { id: 'c:ga:budget', subject: 'general awareness', label: 'Union Budget & Fiscal Policy', tokens: ['budget', 'fiscal', 'deficit', 'capex', 'gdp', 'revenue'] },
  { id: 'c:descriptive:writing', subject: 'descriptive', label: 'Essay & Formal Letter', tokens: ['essay', 'letter', 'precis', 'descriptive', 'format'] },
];

const STOPWORD_LIST = [
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'into', 'over', 'under', 'about', 'common',
  'trap', 'mistake', 'students', 'often', 'confuse', 'watch', 'out', 'wrong',
  'option', 'claiming', 'because', 'during', 'question', 'questions', 'check',
];

function slugify(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'general';
}

function normalizeSubject(raw: unknown): string {
  const s = String(raw || '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (!s) return 'general';
  if (s === 'ga' || s.includes('general awareness') || s.includes('banking') || s.includes('current')) {
    return 'general awareness';
  }
  if (s.includes('quant') || s.includes('math') || s === 'di') return 'quant';
  if (s.includes('reason')) return 'reasoning';
  if (s.includes('eng') || s.includes('verbal') || s.includes('rc')) return 'english';
  if (s.includes('desc')) return 'descriptive';
  if (s.includes('comp')) return 'computer';
  return s;
}

function extractTokens(raw: string): string[] {
  return Array.from(
    new Set(
      String(raw || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(t => t.length >= 2 && !STOPWORD_LIST.includes(t))
    )
  ).slice(0, 16);
}

export function normalizeErrorCategory(raw: unknown): ErrorCategory {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 'Unknown';
  if (/concept|gap|forgot|theory|logic|confus/.test(s)) return 'Conceptual';
  if (/calc|silly|careless|arith|sign|formula|equation|identity/.test(s)) return 'Calculation';
  if (/\b(?:read|misread|not|except|stem)\b/.test(s)) return 'Reading';
  if (/time|speed|rush|timeout|slow/.test(s)) return 'Time';
  if (/trap|distractor|close/.test(s)) return 'Trap';
  return String(raw).trim();
}

export function normalizeConfidenceLevel(raw: unknown): ConfidenceLevel {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 'Unknown';
  if (/high|sure|certain|100/.test(s)) return 'High';
  if (/med|mod|50|70/.test(s)) return 'Med';
  if (/low|unsure|weak/.test(s)) return 'Low';
  if (/guess|wild|random|0/.test(s)) return 'Guess';
  return 'Unknown';
}

function confRank(conf: unknown): number {
  const n = normalizeConfidenceLevel(conf);
  if (n === 'High') return 3;
  if (n === 'Med') return 2;
  if (n === 'Low') return 1;
  return 0;
}

function stripFencedCodeBlocks(raw: string): string {
  return String(raw || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]+`/g, '');
}

export function parseTrackTagEntries(
  rawText: string,
  opts: { source?: string } = {}
): MisconceptionInputRow[] {
  const clean = stripFencedCodeBlocks(rawText);
  if (!clean.trim()) return [];
  const source = String(opts.source || 'track');
  const entries: MisconceptionInputRow[] = [];

  const tagRe = /\[(?:TRACK|MISTAKE|TRAP)\s*(?:\||:)\s*([^\]]+)\]/gi;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(clean)) !== null) {
    const body = m[1].trim();
    // Skip template placeholders containing angle-bracket tokens like <Exact Topic>
    if (/<[^>]+>/.test(body)) continue;
    const parts = body.split('|').map(s => s.trim()).filter(Boolean);
    const fields: Record<string, string> = {};
    for (const p of parts) {
      const sep = p.includes(':') ? p.indexOf(':') : p.indexOf('=');
      if (sep > 0) {
        const k = p.slice(0, sep).trim().toLowerCase();
        const v = p.slice(sep + 1).trim();
        if (k && v) fields[k] = v;
      }
    }
    const topic = fields.topic || parts[0] || 'General';
    const subject = normalizeSubject(fields.subject || 'general');
    const rawErr = fields.error || fields.errortype || fields.type || fields.trap || '';
    entries.push({
      subject,
      topic,
      errorType: normalizeErrorCategory(rawErr),
      error: rawErr || normalizeErrorCategory(rawErr),
      conf: normalizeConfidenceLevel(fields.conf || fields.confidence || ''),
      action: fields.action || fields.fix || '',
      platform: fields.platform || 'Self',
      date: fields.date || new Date().toISOString().slice(0, 10),
      source,
      note: source,
    });
  }

  return entries;
}

export function extractWebTrapPatterns(
  text: string,
  meta: {
    url?: string;
    title?: string;
    subject?: string;
    topic?: string;
    date?: string;
    syllabusNodes?: string[];
  } = {}
): WebTrapPattern[] {
  const clean = String(text || '');
  if (!clean.trim()) return [];
  const results: WebTrapPattern[] = [];
  const seen = new Set<string>();
  const subject = normalizeSubject(meta.subject || '');
  const baseTopic = String(meta.topic || '').trim();
  const sourceUrl = String(meta.url || '');
  const sourceTitle = String(meta.title || '');
  const date = String(meta.date || '').slice(0, 10);
  const syllabusNodes = Array.isArray(meta.syllabusNodes) ? meta.syllabusNodes.map(String) : [];

  const pushTrap = (trapText: string, pairSource: string, pairTarget: string, errorType: ErrorCategory) => {
    const cleanTrap = trapText.replace(/\s+/g, ' ').trim();
    if (cleanTrap.length < 8) return;
    const key = `${slugify(pairSource)}:${slugify(pairTarget)}:${slugify(cleanTrap.slice(0, 48))}`;
    if (seen.has(key)) return;
    seen.add(key);
    const topic = baseTopic || pairSource || cleanTrap.split(/\s+/).slice(0, 4).join(' ');
    results.push({
      id: `wt:${slugify(topic)}:${key.slice(0, 40)}`,
      subject,
      topic,
      normalizedTopic: slugify(topic),
      errorType,
      trapText: cleanTrap,
      pairSource: pairSource.trim(),
      pairTarget: pairTarget.trim(),
      sourceUrl,
      sourceTitle,
      date,
      syllabusNodes,
      linkedConcepts: extractTokens(`${subject} ${topic} ${pairSource} ${pairTarget} ${cleanTrap}`),
      occurrences: 1,
    });
  };

  // Sentence-level scan for contrast pairs & distractor warnings
  const sentences = clean.split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean);
  for (const sent of sentences) {
    if (results.length >= 12) break;
    const confuseMatch = sent.match(
      /\b(?:do\s+not|don't|never|often|commonly|frequently|usually|students?\s+often)?\s*confus(?:e|ed|ing)\s+([A-Za-z0-9][A-Za-z0-9\s/-]{1,40}?)\s+(?:with|and|vs\.?)\s+([A-Za-z0-9][A-Za-z0-9\s/-]{1,40}?)(?=[,;.]|\s+(?:because|which|while|whereas|during|when|in|as|for|that|since)\b|$)/i
    );
    if (confuseMatch) {
      pushTrap(sent, confuseMatch[1], confuseMatch[2], 'Conceptual');
      continue;
    }
    if (
      /\b(?:without|no|not\s+any|free\s+of)\s+(?:any\s+)?(?:trap|pitfall|mistake|misconception)s?\b/i.test(sent) ||
      /\b(?:koi\s+)?(?:trap|pitfall|mistake|misconception)\s+(?:nahi|nhi)\s*(?:hai)?\b/i.test(sent) ||
      /\bis\s+not\s+a\s+(?:trap|pitfall|mistake|misconception)\b/i.test(sent)
    ) {
      continue;
    }
    const markerMatch = sent.match(
      /\b(?:common\s+(?:trap|mistake|pitfall|misconception)|watch\s+out\s+for|(?:trap|pitfall|misconception|distractor)\s*:)\s*(.{8,180})/i
    );
    if (markerMatch) {
      pushTrap(markerMatch[0], baseTopic, '', /confus|conceptual/i.test(sent) ? 'Conceptual' : 'Trap');
    }
  }

  return results;
}

function normalizeWebTrapInput(raw: unknown): WebTrapPattern | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  const trapText = String(t.trapText || t.trap_text || t.note || t.error || '').trim();
  const pairSource = String(t.pairSource || t.pair_source || '').trim();
  const pairTarget = String(t.pairTarget || t.pair_target || '').trim();
  if (!trapText && !pairTarget) return null;
  const topic = String(t.topic || pairSource || trapText.split(/\s+/).slice(0, 4).join(' ') || 'General').trim();
  const normalizedTopic = String(t.normalizedTopic || t.normalized_topic || slugify(topic));
  const subject = normalizeSubject(t.subject || '');
  const tokens = Array.isArray(t.linkedConcepts)
    ? t.linkedConcepts.map(String)
    : Array.isArray(t.tokens)
      ? t.tokens.map(String)
      : extractTokens(`${subject} ${topic} ${pairSource} ${pairTarget} ${trapText}`);
  return {
    id: String(t.id || `wt:${normalizedTopic}:${slugify((pairTarget || trapText).slice(0, 32))}`),
    subject,
    topic,
    normalizedTopic,
    errorType: normalizeErrorCategory(t.errorType || t.error_type || 'Conceptual'),
    trapText,
    pairSource,
    pairTarget,
    sourceUrl: String(t.sourceUrl || t.source_url || ''),
    sourceTitle: String(t.sourceTitle || t.source_title || ''),
    date: String(t.date || '').slice(0, 10),
    syllabusNodes: Array.isArray(t.syllabusNodes) ? t.syllabusNodes.map(String) : [],
    linkedConcepts: tokens,
    occurrences: Number.isFinite(Number(t.occurrences)) && Number(t.occurrences) > 0 ? Math.max(1, Math.trunc(Number(t.occurrences))) : 1,
  };
}

function finalizeDualHypergraph(
  version: number,
  conceptMap: Map<string, ConceptHyperedge>,
  errorInstanceMap: Map<string, ErrorInstance>,
  webTrapMap: Map<string, WebTrapPattern>
): DualHypergraphIndex {
  const errorMap = new Map<string, ErrorHyperedge>();
  const bridgeMap = new Map<string, DualHypergraphBridge>();
  let totalMistakes = 0;
  let highConfCount = 0;

  for (const c of conceptMap.values()) {
    c.mistakeCount = 0;
  }

  for (const inst of errorInstanceMap.values()) {
    totalMistakes += inst.count;
    if (normalizeConfidenceLevel(inst.conf) === 'High') highConfCount += inst.count;

    const cid = `c:${slugify(inst.subject)}:${inst.normalizedTopic}`;
    let concept = conceptMap.get(cid);
    if (!concept) {
      concept = {
        id: cid,
        label: inst.topic,
        subject: inst.subject,
        unitKey: `${slugify(inst.subject)}:${inst.normalizedTopic}`,
        tokens: inst.tokens.length ? [...inst.tokens] : extractTokens(`${inst.subject} ${inst.topic}`),
        mistakeCount: 0,
      };
      conceptMap.set(cid, concept);
    }
    concept.mistakeCount += inst.count;

    const eid = `e:${slugify(String(inst.errorType))}:${inst.normalizedTopic}`;
    let errorEdge = errorMap.get(eid);
    if (!errorEdge) {
      errorEdge = {
        id: eid,
        label: `${inst.topic} (${inst.errorType})`,
        errorType: inst.errorType,
        count: 0,
        highConfCount: 0,
        topAction: inst.action || '',
      };
      errorMap.set(eid, errorEdge);
    }
    errorEdge.count += inst.count;
    if (normalizeConfidenceLevel(inst.conf) === 'High') errorEdge.highConfCount += inst.count;
    if (inst.action) errorEdge.topAction = inst.action;

    const bid = `${cid}|${eid}`;
    const prevBridge = bridgeMap.get(bid);
    if (prevBridge) prevBridge.weight += inst.count;
    else bridgeMap.set(bid, { conceptHyperedgeId: cid, errorHyperedgeId: eid, weight: inst.count });
  }

  const conceptHyperedges = Array.from(conceptMap.values());
  const errorHyperedges = Array.from(errorMap.values());
  const errorInstances = Array.from(errorInstanceMap.values()).sort(
    (a, b) => confRank(b.conf) - confRank(a.conf) || b.count - a.count
  );
  const webTraps = Array.from(webTrapMap.values()).sort((a, b) => b.occurrences - a.occurrences);
  const bridges = Array.from(bridgeMap.values()).sort((a, b) => b.weight - a.weight);

  return {
    version,
    updatedAt: new Date().toISOString(),
    conceptHyperedges,
    errorHyperedges,
    errorInstances,
    webTraps,
    bridges,
    bridgeEdges: bridges,
    stats: {
      conceptHyperedgeCount: conceptHyperedges.length,
      conceptCount: conceptHyperedges.length,
      errorInstanceCount: errorInstances.length,
      errorCount: errorHyperedges.length,
      highConfCount,
      webTrapCount: webTraps.length,
      bridgeEdgeCount: bridges.length,
      bridgeCount: bridges.length,
      totalMistakes,
    },
  };
}

function seedConceptMap(): Map<string, ConceptHyperedge> {
  const conceptMap = new Map<string, ConceptHyperedge>();
  for (const seed of CANONICAL_CONCEPT_SEEDS) {
    conceptMap.set(seed.id, {
      id: seed.id,
      label: seed.label,
      subject: seed.subject,
      unitKey: seed.id.replace(/^c:/, ''),
      tokens: [...seed.tokens],
      mistakeCount: 0,
    });
  }
  return conceptMap;
}

function mergeRowsIntoMaps(
  conceptMap: Map<string, ConceptHyperedge>,
  errorInstanceMap: Map<string, ErrorInstance>,
  webTrapMap: Map<string, WebTrapPattern>,
  rows: MisconceptionInputRow[],
  rawWebTraps: unknown[]
): void {
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const topic = String(row.topic || row.unitKey || 'General Concept').trim();
    const subject = normalizeSubject(row.subject || '');
    const normalizedTopic = slugify(topic);
    const errorType = normalizeErrorCategory(row.errorType || row.error || row.trapSummary);
    const conf = normalizeConfidenceLevel(row.conf || row.confidence);
    const action = String(row.action || '').trim();
    const key = `${slugify(subject)}:${normalizedTopic}:${slugify(String(errorType))}`;
    const inc = Number.isFinite(Number(row.count)) && Number(row.count) > 0 ? Math.max(1, Math.trunc(Number(row.count))) : 1;
    const tokens = extractTokens(`${subject} ${topic}`);

    const prev = errorInstanceMap.get(key);
    if (prev) {
      prev.count += inc;
      if (confRank(conf) >= confRank(prev.conf)) prev.conf = conf;
      if (action) prev.action = action;
      if (row.date && String(row.date) > prev.date) prev.date = String(row.date);
      prev.tokens = Array.from(new Set([...prev.tokens, ...tokens]));
    } else {
      errorInstanceMap.set(key, {
        id: `ei:${key}`,
        subject,
        topic,
        normalizedTopic,
        errorType,
        conf,
        action,
        platform: String(row.platform || 'Self'),
        date: String(row.date || ''),
        source: String(row.source || row.note || 'track'),
        count: inc,
        tokens,
      });
    }

    const cid = `c:${slugify(subject)}:${normalizedTopic}`;
    if (!conceptMap.has(cid)) {
      conceptMap.set(cid, {
        id: cid,
        label: topic,
        subject,
        unitKey: `${slugify(subject)}:${normalizedTopic}`,
        tokens,
        mistakeCount: 0,
      });
    }
  }

  for (const rawTrap of rawWebTraps) {
    const trap = normalizeWebTrapInput(rawTrap);
    if (!trap) continue;
    const prev = webTrapMap.get(trap.id);
    if (prev) {
      prev.occurrences += trap.occurrences;
      if (!prev.pairTarget && trap.pairTarget) prev.pairTarget = trap.pairTarget;
      if (!prev.sourceUrl && trap.sourceUrl) prev.sourceUrl = trap.sourceUrl;
      prev.linkedConcepts = Array.from(new Set([...prev.linkedConcepts, ...trap.linkedConcepts]));
    } else {
      webTrapMap.set(trap.id, trap);
    }
  }
}

export function buildDualHypergraphIndex(input: {
  mistakes?: MisconceptionInputRow[];
  traps?: MisconceptionInputRow[];
  webTraps?: unknown[];
  tracks?: MisconceptionInputRow[];
  entries?: MisconceptionInputRow[];
  concepts?: unknown[];
} = {}): DualHypergraphIndex {
  const rows: MisconceptionInputRow[] = [
    ...(Array.isArray(input?.mistakes) ? input.mistakes : []),
    ...(Array.isArray(input?.traps) ? input.traps : []),
    ...(Array.isArray(input?.tracks) ? input.tracks : []),
    ...(Array.isArray(input?.entries) ? input.entries : []),
  ];
  const rawWebTraps: unknown[] = Array.isArray(input?.webTraps) ? input.webTraps : [];
  const conceptMap = seedConceptMap();
  const errorInstanceMap = new Map<string, ErrorInstance>();
  const webTrapMap = new Map<string, WebTrapPattern>();
  mergeRowsIntoMaps(conceptMap, errorInstanceMap, webTrapMap, rows, rawWebTraps);
  return finalizeDualHypergraph(1, conceptMap, errorInstanceMap, webTrapMap);
}

export type DualHypergraphDeltaInput =
  | MisconceptionInputRow[]
  | {
      mistakes?: MisconceptionInputRow[];
      traps?: MisconceptionInputRow[];
      tracks?: MisconceptionInputRow[];
      entries?: MisconceptionInputRow[];
      webTraps?: unknown[];
      concepts?: unknown[];
      nowMs?: number;
    };

export function mergeDualHypergraphDelta(
  base: DualHypergraphIndex | null | undefined,
  delta: DualHypergraphDeltaInput = []
): DualHypergraphIndex {
  const conceptMap = seedConceptMap();
  const errorInstanceMap = new Map<string, ErrorInstance>();
  const webTrapMap = new Map<string, WebTrapPattern>();

  if (base && typeof base === 'object') {
    for (const c of base.conceptHyperedges || []) {
      conceptMap.set(c.id, { ...c, tokens: [...(c.tokens || [])] });
    }
    for (const ei of base.errorInstances || []) {
      const key = `${slugify(ei.subject)}:${ei.normalizedTopic}:${slugify(String(ei.errorType))}`;
      errorInstanceMap.set(key, { ...ei, tokens: [...(ei.tokens || [])] });
    }
    for (const wt of base.webTraps || []) {
      webTrapMap.set(wt.id, { ...wt, linkedConcepts: [...(wt.linkedConcepts || [])], syllabusNodes: [...(wt.syllabusNodes || [])] });
    }
  }

  let rows: MisconceptionInputRow[] = [];
  let rawWebTraps: unknown[] = [];
  if (Array.isArray(delta)) {
    rows = delta;
  } else if (delta && typeof delta === 'object') {
    rows = [
      ...(Array.isArray(delta.mistakes) ? delta.mistakes : []),
      ...(Array.isArray(delta.traps) ? delta.traps : []),
      ...(Array.isArray(delta.tracks) ? delta.tracks : []),
      ...(Array.isArray(delta.entries) ? delta.entries : []),
    ];
    rawWebTraps = Array.isArray(delta.webTraps) ? delta.webTraps : [];
  }

  mergeRowsIntoMaps(conceptMap, errorInstanceMap, webTrapMap, rows, rawWebTraps);
  const baseVer = Number.isFinite(Number(base?.version)) && Number(base?.version) >= 0 ? Math.trunc(Number(base?.version)) : 0;
  return finalizeDualHypergraph(baseVer + 1, conceptMap, errorInstanceMap, webTrapMap);
}

export function lookupUnitMisconceptions(
  index: DualHypergraphIndex | null | undefined,
  query: {
    subject?: string;
    topic?: string;
    title?: string;
    topicKey?: string;
    unitKey?: string;
    keywords?: string[];
    text?: string;
    limit?: number;
  } = {}
): UnitMisconceptionLookupResult | null {
  if (!index) return null;
  const rawLim = Number(query.limit);
  const limit = Number.isFinite(rawLim) && rawLim > 0 ? Math.max(1, Math.min(200, Math.trunc(rawLim))) : 6;
  const qSubj = query.subject ? normalizeSubject(query.subject) : '';
  const qTokens = extractTokens(
    `${query.topic || ''} ${query.title || ''} ${query.topicKey || ''} ${query.unitKey || ''} ${(query.keywords || []).join(' ')} ${query.text || ''}`
  );
  const qTokenSet = new Set(qTokens);
  const qUnit = String(query.unitKey || query.topicKey || '').trim().toLowerCase();

  const conceptById = new Map((index.conceptHyperedges || []).map(c => [c.id, c]));
  const errorById = new Map((index.errorHyperedges || []).map(e => [e.id, e]));
  const bridgeList = index.bridges || index.bridgeEdges || [];

  const scored: Array<{ concept: ConceptHyperedge; error: ErrorHyperedge; weight: number; score: number }> = [];
  for (const bridge of bridgeList) {
    const concept = conceptById.get(bridge.conceptHyperedgeId);
    const error = errorById.get(bridge.errorHyperedgeId);
    if (!concept || !error) continue;
    const cSubj = normalizeSubject(concept.subject);
    if (qSubj && qSubj !== 'general' && cSubj !== 'general' && qSubj !== cSubj) continue;

    let tokenHits = 0;
    for (const tok of concept.tokens || []) {
      if (qTokenSet.has(tok)) tokenHits += 1;
    }
    const exactUnit = Boolean(qUnit && (concept.unitKey.toLowerCase() === qUnit || qUnit.includes(concept.unitKey.toLowerCase())));
    if (!exactUnit && tokenHits === 0) continue;

    const score = tokenHits * 1.5 + (exactUnit ? 4.0 : 0) + bridge.weight * 0.35 + error.highConfCount * 0.8;
    scored.push({ concept, error, weight: bridge.weight, score: Number(score.toFixed(3)) });
  }

  const matchedTraps: Array<{ trap: WebTrapPattern; score: number }> = [];
  for (const trap of index.webTraps || []) {
    const tSubj = normalizeSubject(trap.subject);
    if (qSubj && qSubj !== 'general' && tSubj !== 'general' && qSubj !== tSubj) continue;
    let hits = 0;
    for (const tok of trap.linkedConcepts || []) {
      if (qTokenSet.has(tok)) hits += 1;
    }
    if (hits === 0) continue;
    matchedTraps.push({ trap, score: hits * 1.4 + trap.occurrences * 0.25 });
  }

  const matches = scored.sort((a, b) => b.score - a.score).slice(0, limit);
  matchedTraps.sort((a, b) => b.score - a.score);
  if (matches.length === 0 && matchedTraps.length === 0) return null;

  const matchedInstances = (index.errorInstances || []).filter(inst => {
    const iSubj = normalizeSubject(inst.subject);
    if (qSubj && qSubj !== 'general' && iSubj !== 'general' && qSubj !== iSubj) return false;
    return inst.tokens.some(t => qTokenSet.has(t));
  }).sort((a, b) => confRank(b.conf) - confRank(a.conf) || b.count - a.count);

  const topMatch = matches[0] || null;
  const topInst = matchedInstances[0] || null;
  const topTrap = matchedTraps[0]?.trap || null;
  const hasHighConfMistake = Boolean(
    (topMatch && topMatch.error.highConfCount > 0) ||
    matchedInstances.some(i => normalizeConfidenceLevel(i.conf) === 'High')
  );
  const dominantErrorType = topInst?.errorType || topMatch?.error.errorType || topTrap?.errorType || null;
  const confusableNeighbor =
    (topTrap?.pairTarget ? topTrap.pairTarget : null) ||
    (topTrap?.trapText ? topTrap.trapText : null) ||
    (matches.length > 1 ? matches[1].concept.label : null);
  const actionDrill = topInst?.action || topMatch?.error.topAction || null;
  const exactTrap = topInst
    ? `${hasHighConfMistake ? 'High-Conf ' : ''}${topInst.errorType} trap on ${topInst.topic}${topInst.count > 1 ? ` (${topInst.count}x)` : ''}`
    : topTrap?.trapText || topMatch?.error.label || null;
  const diagnosticPrompt = confusableNeighbor
    ? `Contrast ${query.topic || query.title || 'this concept'} against ${confusableNeighbor}${actionDrill ? ` — drill: ${actionDrill}` : ''}.`
    : actionDrill
      ? `Avoid repeating ${dominantErrorType || 'past'} error — ${actionDrill}.`
      : null;

  return {
    matches,
    hasHighConfMistake,
    dominantErrorType,
    confusableNeighbor,
    exactTrap,
    actionDrill,
    diagnosticPrompt,
  };
}
