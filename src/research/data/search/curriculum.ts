// Curriculum taxonomy normalization, bitmask indexing, syllabus node inference, and predicate matching.
// Mirrors build-kb.py EXAM_BIT_BY_NAME_PY / STAGE_BIT_BY_NAME_PY / SYLLABUS_BIT_BY_ID_PY for FliX parity.

export type CurriculumExam =
  | 'sbi-po'
  | 'sbi-clerk'
  | 'ibps-po'
  | 'ibps-clerk'
  | 'rbi-grade-b'
  | 'rbi-assistant'
  | 'upsc'
  | 'ssc'
  | 'regulatory'
  | 'general'
  | string;

export type CurriculumStage = 'prelims' | 'mains' | 'descriptive' | 'interview';

export interface CurriculumPredicates {
  examTargets: string[];
  stageTargets: CurriculumStage[];
  syllabusNodes: string[];
  examMask: number;
  stageMask: number;
  syllabusMask: number;
  curriculumStrict: boolean;
  hasCurriculumPredicates: boolean;
  activeCurriculumFilters: string[];
}

export interface ItemCurriculumProfile {
  exams: string[];
  stages: CurriculumStage[];
  syllabusNodes: string[];
  examMask: number;
  stageMask: number;
  syllabusMask: number;
}

export const STAGE_BIT_BY_NAME: Record<CurriculumStage, number> = { prelims: 1 << 0, mains: 1 << 1, descriptive: 1 << 2, interview: 1 << 3 };
export const EXAM_BIT_BY_NAME: Record<string, number> = {
  'sbi-po': 1 << 0, 'sbi-clerk': 1 << 1, 'ibps-po': 1 << 2, 'ibps-clerk': 1 << 3, 'rbi-grade-b': 1 << 4,
  'rbi-assistant': 1 << 5, upsc: 1 << 6, ssc: 1 << 7, regulatory: 1 << 8, general: 1 << 9,
};

export const SYLLABUS_BIT_BY_ID: Record<string, number> = {
  'quant-speed-math': 1 << 0,
  'quant-arithmetic': 1 << 1,
  'quant-di-prelims': 1 << 2,
  'quant-di-mains': 1 << 3,
  'reasoning-prelims': 1 << 4,
  'reasoning-mains-puzzles': 1 << 5,
  'reasoning-critical': 1 << 6,
  'english-grammar-vocab': 1 << 7,
  'english-rc-inference': 1 << 8,
  'descriptive-essay-letter': 1 << 9,
  'ga-monetary-policy': 1 << 10,
  'ga-banking-regulation': 1 << 11,
  'ga-payment-systems': 1 << 12,
  'ga-budget-economy': 1 << 13,
  'ga-govt-schemes': 1 << 14,
  'ga-current-affairs': 1 << 15,
  'interview-gepi': 1 << 16,
  'computer-aptitude': 1 << 17,
};

const SYLLABUS_NODE_STAGES: Record<string, ReadonlyArray<CurriculumStage>> = {
  'quant-speed-math': ['prelims'],
  'quant-arithmetic': ['prelims', 'mains'],
  'quant-di-prelims': ['prelims', 'mains'],
  'quant-di-mains': ['mains'],
  'reasoning-prelims': ['prelims'],
  'reasoning-mains-puzzles': ['mains'],
  'reasoning-critical': ['mains'],
  'english-grammar-vocab': ['prelims', 'mains'],
  'english-rc-inference': ['prelims', 'mains'],
  'descriptive-essay-letter': ['descriptive'],
  'ga-monetary-policy': ['mains', 'interview'],
  'ga-banking-regulation': ['mains', 'interview'],
  'ga-payment-systems': ['mains', 'interview'],
  'ga-budget-economy': ['mains', 'interview'],
  'ga-govt-schemes': ['mains', 'interview'],
  'ga-current-affairs': ['mains'],
  'interview-gepi': ['interview'],
  'computer-aptitude': ['mains'],
};

const EXAM_ALIASES: Record<string, string> = {
  sbipo: 'sbi-po',
  'sbi-po': 'sbi-po',
  sbiclerk: 'sbi-clerk',
  'sbi-clerk': 'sbi-clerk',
  'sbi-ja': 'sbi-clerk',
  ibpspo: 'ibps-po',
  'ibps-po': 'ibps-po',
  ibpsclerk: 'ibps-clerk',
  'ibps-clerk': 'ibps-clerk',
  'rbi-grade-b': 'rbi-grade-b',
  'rbi-assistant': 'rbi-assistant',
  upsc: 'upsc',
  'upsc-cse': 'upsc',
  ssc: 'ssc',
  'ssc-cgl': 'ssc',
  regulatory: 'regulatory',
  general: 'general',
};

const STAGE_ALIASES: Record<string, CurriculumStage> = {
  prelims: 'prelims',
  prelim: 'prelims',
  preliminary: 'prelims',
  'phase-1': 'prelims',
  'phase-i': 'prelims',
  mains: 'mains',
  main: 'mains',
  'phase-2': 'mains',
  'phase-ii': 'mains',
  descriptive: 'descriptive',
  desc: 'descriptive',
  essay: 'descriptive',
  letter: 'descriptive',
  interview: 'interview',
  gepi: 'interview',
  'ge-pi': 'interview',
  psychometric: 'interview',
};

const NODE_TEXT_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:simplification|approximation|number\s+series|missing\s+series|wrong\s+series|quadratic\s+equation|speed\s+math|bodmas)\b/i, 'quant-speed-math'],
  [/\b(?:percentage|ratio\s+(?:and|&)?\s*proportion|profit\s+(?:and|&)?\s*loss|simple\s+interest|compound\s+interest|si[/-]?ci|time\s+(?:and|&)\s*work|pipes?\s+(?:and|&)\s*cisterns?|time\s+speed\s+distance|boats?\s+(?:and|&)\s*streams?|mixtures?\s+(?:and|&)?\s*alligations?|partnership|ages)\b/i, 'quant-arithmetic'],
  [/\b(?:variable[- ]based\s+di|fill[- ]in[- ]the[- ]blank\s+di|data\s+sufficiency|quantity\s+(?:1|i)\s*(?:vs|and|&)\s*quantity\s*(?:2|ii)|q1\s*[/-]?\s*q2|mains\s+di|arithmetic\s+di|radar\s+di|funnel\s+di|candle[- ]?stick\s+di)\b/i, 'quant-di-mains'],
  [/\b(?:data\s+interpretation|bar\s+graph|line\s+graph|pie\s+chart|tabular\s+di|caselet)\b/i, 'quant-di-prelims'],
  [/\b(?:(?<!coded\s)syllogism|(?<!reverse\s)syllogism|coded\s+inequality|inequalities|alphanumeric\s+series|order\s+(?:and|&)\s*ranking|(?<!coded\s)direction\s+sense|(?<!coded\s)blood\s+relation)\b/i, 'reasoning-prelims'],
  [/\b(?:machine\s+input|input[- ]output|floor\s+(?:and|&)\s*flat|scheduling\s+puzzle|multi[- ]variable\s+puzzle|mains\s+puzzle|coded\s+blood\s+relation|coded\s+direction|reverse\s+syllogism)\b/i, 'reasoning-mains-puzzles'],
  [/\b(?:critical\s+reasoning|course\s+of\s+action|statement\s+(?:and|&)\s*assumption|statement\s+(?:and|&)\s*argument|cause\s+(?:and|&)\s*effect|strong\s+and\s+weak\s+arguments)\b/i, 'reasoning-critical'],
  [/\b(?:descriptive|essay\s+writing|letter\s+writing|formal\s+letter|precis\s+writing)\b/i, 'descriptive-essay-letter'],
  [/\b(?:reading\s+comprehension|editorial\s+rc|tone\s+of\s+passage|inference\s+question)\b/i, 'english-rc-inference'],
  [/\b(?:error\s+spotting|sentence\s+improvement|phrase\s+replacement|cloze\s+test|para\s*jumble|adjectives?|prepositions?|tenses?|subject[- ]verb\s+agreement)\b/i, 'english-grammar-vocab'],
  [/\b(?:monetary\s+policy|mpc|repo\s+rate|reverse\s+repo|sdf|standing\s+deposit\s+facility|msf|marginal\s+standing\s+facility|crr|slr|open\s+market\s+operations|omo|laff?|laf|inflation\s+targeting|cpi\s+inflation|rbi\s+policy)\b/i, 'ga-monetary-policy'],
  [/\b(?:basel|crar|cet1|priority\s+sector\s+lending|psl|npa|prompt\s+corrective\s+action|pca\s+framework|ibc|insolvency|nbfc|scale[- ]based\s+regulation|master\s+direction|rbi\s+circular|dicgc|sarfaesi|small\s+finance\s+bank|payment\s+bank)\b/i, 'ga-banking-regulation'],
  [/\b(?:upi|npci|neft|rtgs|imps|cbdc|digital\s+rupee|e-rupee|aeps|bbps|cheque\s+truncation|cts|rupay|nach|fastag)\b/i, 'ga-payment-systems'],
  [/\b(?:union\s+budget|economic\s+survey|fiscal\s+deficit|revenue\s+deficit|primary\s+deficit|gdp\s+forecast|gdp\s+growth|sebi|capital\s+market|disinvestment|capex|fpi|fii|reit|invit)\b/i, 'ga-budget-economy'],
  [/\b(?:pmjdy|jan\s+dhan|mudra|pmmy|pmjjby|pmsby|atal\s+pension|apy|stand[- ]up\s+india|pli\s+scheme|financial\s+inclusion|svanidhi|sukanya\s+samriddhi)\b/i, 'ga-govt-schemes'],
  [/\b(?:current\s+affairs|monthly\s+ga|banking\s+appointments?|summit|mou|committee\s+head|pib\s+release|awards\s+(?:and|&)\s*honours)\b/i, 'ga-current-affairs'],
  [/\b(?:interview|group\s+exercise|ge[- ]pi|psychometric\s+test|hr\s+question)\b/i, 'interview-gepi'],
  [/\b(?:computer\s+aptitude|dbms|osi\s+model|tcp[/-]ip|flowchart|logic\s+gate|binary\s+conversion)\b/i, 'computer-aptitude'],
];

const NON_TARGET_EXAM_RE =
  /\b(upsc(?:\s+cse)?|civil\s+services|ias\b|ips\b|ssc(?:\s+cgl|\s+chsl|\s+mts)?|sbi\s+clerk|ibps\s+clerk|junior\s+associate|cat\s+20\d{2}|gate\s+20\d{2})\b/i;

const STAGE_ORDER: ReadonlyArray<CurriculumStage> = ['prelims', 'mains', 'descriptive', 'interview'];

export function normalizeCurriculumExam(raw: unknown): string {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, '-');
  if (!clean || clean === 'all' || clean === 'any' || clean === '*') return '';
  return EXAM_ALIASES[clean] || clean;
}

export function normalizeCurriculumStage(raw: unknown): CurriculumStage | '' {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, '-');
  if (!clean || clean === 'all' || clean === 'any' || clean === '*') return '';
  if (STAGE_ALIASES[clean]) return STAGE_ALIASES[clean];
  if (/\bprelim(?:s|inary)?\b/.test(clean)) return 'prelims';
  if (/\bdescript(?:ive)?\b|\bessay\b/.test(clean)) return 'descriptive';
  if (/\binterview\b|\bpsychometric\b/.test(clean)) return 'interview';
  if (/\bmains?\b/.test(clean)) return 'mains';
  return '';
}

export function normalizeCurriculumSyllabusNode(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, '-');
}

export function computeExamMask(exams: ReadonlyArray<string>): number {
  let mask = 0;
  for (const e of exams) {
    const norm = normalizeCurriculumExam(e);
    if (norm && EXAM_BIT_BY_NAME[norm]) mask |= EXAM_BIT_BY_NAME[norm];
  }
  return mask;
}

export function computeStageMask(stages: ReadonlyArray<CurriculumStage | string>): number {
  let mask = 0;
  for (const s of stages) {
    const norm = normalizeCurriculumStage(s);
    if (norm && STAGE_BIT_BY_NAME[norm]) mask |= STAGE_BIT_BY_NAME[norm];
  }
  return mask;
}

export function computeSyllabusMask(nodes: ReadonlyArray<string>): number {
  let mask = 0;
  for (const n of nodes) {
    const norm = normalizeCurriculumSyllabusNode(n);
    if (norm && SYLLABUS_BIT_BY_ID[norm]) mask |= SYLLABUS_BIT_BY_ID[norm];
  }
  return mask;
}

export function inferSyllabusNodesFromText(input: unknown): string[] {
  const text =
    typeof input === 'string'
      ? input
      : input && typeof input === 'object'
        ? Object.values(input as Record<string, unknown>)
            .filter(v => typeof v === 'string' || Array.isArray(v))
            .map(v => (Array.isArray(v) ? v.join(' ') : String(v)))
            .join(' ')
        : String(input || '');
  if (!text.trim()) return [];
  const hits: string[] = [];
  for (const [pat, nid] of NODE_TEXT_PATTERNS) {
    if (pat.test(text) && !hits.includes(nid)) hits.push(nid);
  }
  return hits;
}

function toStringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(v => String(v || '').trim()).filter(Boolean);
  if (typeof value === 'string') {
    return value
      .split(',')
      .map(v => v.trim())
      .filter(Boolean);
  }
  return [];
}

export function normalizeCurriculumPredicates(rawInput: unknown = {}): CurriculumPredicates {
  const src = rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {};
  const examRaw = [...toStringList(src.exams), ...toStringList(src.exam), ...toStringList(src.examFilter)];
  const stageRaw = [...toStringList(src.stages), ...toStringList(src.stage), ...toStringList(src.stageFilter)];
  const sylRaw = [
    ...toStringList(src.syllabusNodes),
    ...toStringList(src.syllabus_nodes),
    ...toStringList(src.syllabusNode),
    ...toStringList(src.syllabus_node),
    ...toStringList(src.syllabus),
  ];

  const examTargets = Array.from(new Set(examRaw.map(normalizeCurriculumExam).filter(Boolean)));
  const stageTargets = Array.from(
    new Set(stageRaw.map(normalizeCurriculumStage).filter((s): s is CurriculumStage => Boolean(s)))
  );
  const syllabusNodes = Array.from(new Set(sylRaw.map(normalizeCurriculumSyllabusNode).filter(Boolean)));

  const toSafeMask = (val: unknown): number => {
    const n = Number(val);
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  };
  const examMask = toSafeMask(src.examMask ?? src.exam_mask) || computeExamMask(examTargets);
  const stageMask = toSafeMask(src.stageMask ?? src.stage_mask) || computeStageMask(stageTargets);
  const syllabusMask = toSafeMask(src.syllabusMask ?? src.syllabus_mask) || computeSyllabusMask(syllabusNodes);
  const curriculumStrict = Boolean(src.curriculumStrict || src.strictCurriculum);

  const activeCurriculumFilters: string[] = [];
  if (examTargets.length) activeCurriculumFilters.push(`exam:${examTargets.join('|')}`);
  if (stageTargets.length) activeCurriculumFilters.push(`stage:${stageTargets.join('|')}`);
  if (syllabusNodes.length) activeCurriculumFilters.push(`syllabus:${syllabusNodes.join('|')}`);

  const hasCurriculumPredicates =
    examTargets.length > 0 ||
    stageTargets.length > 0 ||
    syllabusNodes.length > 0 ||
    examMask > 0 ||
    stageMask > 0 ||
    syllabusMask > 0;

  return {
    examTargets,
    stageTargets,
    syllabusNodes,
    examMask,
    stageMask,
    syllabusMask,
    curriculumStrict,
    hasCurriculumPredicates,
    activeCurriculumFilters,
  };
}

export function resolveItemCurriculumProfile(item: unknown): ItemCurriculumProfile {
  if (!item || typeof item !== 'object') {
    return { exams: [], stages: [], syllabusNodes: [], examMask: 0, stageMask: 0, syllabusMask: 0 };
  }
  const target = item as Record<string, unknown>;
  const smRaw = target.syllabus_meta || target.syllabusMeta;
  const sm = smRaw && typeof smRaw === 'object' ? (smRaw as Record<string, unknown>) : {};

  const exams = new Set<string>();
  for (const rawEx of [
    ...toStringList(target.exam),
    ...toStringList(target.exams),
    ...toStringList(sm.exam),
  ]) {
    const ne = normalizeCurriculumExam(rawEx);
    if (ne) exams.add(ne);
  }
  const rawExamMask = Number(target.exam_mask ?? target.examMask ?? sm.exam_mask ?? sm.examMask ?? 0);
  let examMask = Number.isSafeInteger(rawExamMask) && rawExamMask > 0 ? rawExamMask : 0;
  for (const [exName, bit] of Object.entries(EXAM_BIT_BY_NAME)) {
    if (examMask & bit) exams.add(exName);
  }
  if (exams.size === 0) {
    const tkey = String(target.topic_key || target.key || '').trim().toLowerCase();
    const prefix = tkey.includes('/') ? tkey.split('/')[0] : '';
    const np = normalizeCurriculumExam(prefix);
    if (np && np in EXAM_BIT_BY_NAME) {
      exams.add(np);
    } else {
      const hintExRaw = [
        target.title,
        target.doc_id,
        target.url,
        target.session,
        target.session_title,
      ]
        .filter(Boolean)
        .map(String)
        .join(' ');
      const hintEx = hintExRaw
        .replace(/\b(?:not|non|no|except|excluding|unlike|nahi)\s+(?:for\s+)?(?:the\s+)?(?:upsc(?:\s+cse)?|civil\s+services|ias|ips|ssc(?:\s+cgl|\s+chsl|\s+mts)?|sbi[\s-]*(?:po|clerk)|ibps[\s-]*(?:po|clerk)|junior\s+associate|cat\s+20\d{2}|gate\s+20\d{2})(?:\s+level)?\b/gi, ' ')
        .replace(/\b(?:upsc(?:\s+cse)?|ssc(?:\s+cgl|\s+chsl|\s+mts)?|sbi[\s-]*(?:po|clerk)|ibps[\s-]*(?:po|clerk))\s+nahi\b/gi, ' ');
      const globalRe = new RegExp(NON_TARGET_EXAM_RE.source, 'gi');
      let mEx: RegExpExecArray | null;
      while ((mEx = globalRe.exec(hintEx)) !== null) {
        const ne = normalizeCurriculumExam(mEx[1]);
        if (ne) exams.add(ne);
      }
      if (/\bsbi[\s-]*po\b/i.test(hintEx)) {
        exams.add('sbi-po');
      }
      if (/\bibps[\s-]*po\b/i.test(hintEx)) {
        exams.add('ibps-po');
      }
    }
  }
  for (const ex of exams) {
    examMask |= EXAM_BIT_BY_NAME[ex] || 0;
  }

  const sylNodes = new Set<string>();
  for (const rawSn of [
    ...toStringList(target.syllabus_node),
    ...toStringList(target.syllabus_nodes),
    ...toStringList(sm.syllabusNode),
    ...toStringList(sm.syllabusNodes),
  ]) {
    const ns = normalizeCurriculumSyllabusNode(rawSn);
    if (ns in SYLLABUS_BIT_BY_ID) sylNodes.add(ns);
  }
  let sylMask = Number(target.syllabus_mask ?? target.syllabusMask ?? sm.syllabusMask ?? sm.syllabus_mask ?? 0) || 0;
  for (const [nid, bit] of Object.entries(SYLLABUS_BIT_BY_ID)) {
    if (sylMask & bit) sylNodes.add(nid);
  }

  const stages = new Set<CurriculumStage>();
  for (const rawSt of [
    ...toStringList(target.stage),
    ...toStringList(target.stages),
    ...toStringList(sm.stage),
    ...toStringList(sm.stages),
  ]) {
    const st = normalizeCurriculumStage(rawSt);
    if (st) stages.add(st);
  }
  let stageMask = Number(target.stage_mask ?? target.stageMask ?? sm.stageMask ?? sm.stage_mask ?? 0) || 0;
  for (const st of STAGE_ORDER) {
    if (stageMask & STAGE_BIT_BY_NAME[st]) stages.add(st);
  }

  const subj = String(target.subject || target.source_subject || '').trim().toLowerCase();
  if (sylNodes.size === 0) {
    const topKw = Array.isArray(target.top_keywords)
      ? target.top_keywords.slice(0, 12)
      : Array.isArray(target.keywords)
        ? target.keywords.slice(0, 12)
        : [];
    const concepts = Array.isArray(target.concepts) ? target.concepts.slice(0, 8) : [];
    const combined = [
      String(target.topic_key || target.key || ''),
      subj,
      String(target.title || ''),
      String(target.summary || target.preview || ''),
      String(target.kind || ''),
      topKw.map(String).join(' '),
      concepts.map(String).join(' '),
    ]
      .join(' ')
      .trim();
    for (const [pat, nid] of NODE_TEXT_PATTERNS) {
      if (pat.test(combined)) sylNodes.add(nid);
    }
    if (subj === 'descriptive') sylNodes.add('descriptive-essay-letter');
  }
  for (const nid of sylNodes) {
    sylMask |= SYLLABUS_BIT_BY_ID[nid] || 0;
  }

  if (stages.size === 0) {
    const hintSt = [target.title, target.session, target.session_title, target.topic_key]
      .filter(Boolean)
      .map(String)
      .join(' ');
    for (const tok of STAGE_ORDER) {
      if (new RegExp(`\\b${tok}\\b`, 'i').test(hintSt)) stages.add(tok);
    }
    if (stages.size === 0 && sylNodes.size > 0) {
      for (const nid of sylNodes) {
        for (const st of SYLLABUS_NODE_STAGES[nid] || []) stages.add(st);
      }
    }
  }
  for (const st of stages) {
    stageMask |= STAGE_BIT_BY_NAME[st] || 0;
  }

  return {
    exams: Array.from(exams).sort(),
    stages: STAGE_ORDER.filter(st => stages.has(st)),
    syllabusNodes: Array.from(sylNodes).sort(),
    examMask,
    stageMask,
    syllabusMask: sylMask,
  };
}

function matchesDimension(
  reqMask: number | undefined,
  itemMask: number,
  reqList: ReadonlyArray<string> | undefined,
  itemList: ReadonlyArray<string>,
  strict: boolean,
  isShardMeta: boolean
): boolean {
  if (reqMask && reqMask > 0) {
    if (itemMask > 0) return (itemMask & reqMask) !== 0;
    return !(strict && !isShardMeta);
  }
  if (reqList && reqList.length > 0) {
    if (itemList.length > 0) return itemList.some(v => reqList.includes(v));
    return !(strict && !isShardMeta);
  }
  return true;
}

export function matchesCurriculumPredicates(
  target: unknown,
  predicates: Partial<CurriculumPredicates> | null | undefined,
  opts: { isShardMeta?: boolean } = {}
): boolean {
  if (!predicates || !predicates.hasCurriculumPredicates) return true;
  if (!target || typeof target !== 'object') return false;
  const profile = resolveItemCurriculumProfile(target);
  const strict = Boolean(predicates.curriculumStrict);
  const isShardMeta = Boolean(opts.isShardMeta);
  return (
    matchesDimension(predicates.examMask, profile.examMask, predicates.examTargets, profile.exams, strict, isShardMeta) &&
    matchesDimension(predicates.stageMask, profile.stageMask, predicates.stageTargets, profile.stages, strict, isShardMeta) &&
    matchesDimension(predicates.syllabusMask, profile.syllabusMask, predicates.syllabusNodes, profile.syllabusNodes, strict, isShardMeta)
  );
}
