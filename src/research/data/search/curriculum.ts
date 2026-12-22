// Curriculum taxonomy normalization, bitmask indexing, syllabus node inference, and predicate matching.

export type CurriculumExam =
  | 'sbi-po'
  | 'ibps-po'
  | 'rbi-grade-b'
  | 'nabard'
  | 'sebi'
  | 'ssc-cgl'
  | 'upsc'
  | string;

export type CurriculumStage = 'prelims' | 'mains' | 'interview' | 'descriptive' | 'phase1' | 'phase2';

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

const EXAM_BIT_TABLE: ReadonlyArray<readonly [string, number]> = [
  ['sbi-po', 1 << 0],
  ['ibps-po', 1 << 1],
  ['rbi-grade-b', 1 << 2],
  ['nabard', 1 << 3],
  ['sebi', 1 << 4],
  ['ssc-cgl', 1 << 5],
  ['upsc', 1 << 6],
  ['banking', 1 << 7],
];

const STAGE_BIT_TABLE: ReadonlyArray<readonly [CurriculumStage, number]> = [
  ['prelims', 1 << 0],
  ['mains', 1 << 1],
  ['interview', 1 << 2],
  ['descriptive', 1 << 3],
  ['phase1', 1 << 4],
  ['phase2', 1 << 5],
];

const SYLLABUS_NODES: ReadonlyArray<{ node: string; bit: number; pattern: RegExp }> = [
  { node: 'quant.arithmetic', bit: 1 << 0, pattern: /\b(ratio|percent|profit|loss|interest|mixture|alligation|time\s+and\s+work|speed|distance|average)\b/i },
  { node: 'quant.di', bit: 1 << 1, pattern: /\b(data\s+interpretation|bar\s+chart|pie\s+chart|caselet|line\s+graph|table\s+di)\b/i },
  { node: 'quant.algebra', bit: 1 << 2, pattern: /\b(quadratic|equation|polynomial|inequality|linear\s+equation|series)\b/i },
  { node: 'reasoning.puzzles', bit: 1 << 3, pattern: /\b(puzzle|seating|arrangement|floor|scheduling|box\s+based)\b/i },
  { node: 'reasoning.logic', bit: 1 << 4, pattern: /\b(syllogism|blood\s+relation|direction|inequalities|coding[\s-]+decoding|input[\s-]+output|critical\s+reasoning)\b/i },
  { node: 'english.rc', bit: 1 << 5, pattern: /\b(reading\s+comprehension|passage|inference|tone\s+of\s+passage|parajumble|cloze)\b/i },
  { node: 'english.grammar', bit: 1 << 6, pattern: /\b(grammar|adjective|adverb|tense|preposition|error\s+spotting|phrase\s+replacement|subject[\s-]+verb)\b/i },
  { node: 'ga.banking', bit: 1 << 7, pattern: /\b(rbi|repo\s+rate|crr|slr|msf|sdf|monetary\s+policy|basel|npa|psl|priority\s+sector|upi|neft|rtgs|sebi|nabard|circular)\b/i },
  { node: 'ga.economy', bit: 1 << 8, pattern: /\b(gdp|inflation|cpi|wpi|fiscal|budget|current\s+account|forex|balance\s+of\s+payments|finance\s+commission)\b/i },
  { node: 'ga.current', bit: 1 << 9, pattern: /\b(current\s+affairs|summit|index|report|scheme|ministry|appointment|award)\b/i },
  { node: 'computer.aptitude', bit: 1 << 10, pattern: /\b(computer|network|os|dbms|memory|cpu|protocol|cyber|encryption)\b/i },
  { node: 'descriptive.writing', bit: 1 << 11, pattern: /\b(essay|precis|letter\s+writing|descriptive)\b/i },
];

export function normalizeCurriculumExam(raw: unknown): string {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, '-')
    .replace(/[^a-z0-9-]/g, '');
  if (!s) return '';
  if (s === 'sbi' || s === 'sbipo' || s === 'sbi-po') return 'sbi-po';
  if (s === 'ibps' || s === 'ibpspo' || s === 'ibps-po') return 'ibps-po';
  if (s === 'rbi' || s === 'rbigradeb' || s === 'rbi-grade-b') return 'rbi-grade-b';
  if (s === 'nabard' || s === 'nabard-grade-a') return 'nabard';
  if (s === 'sebi' || s === 'sebi-grade-a') return 'sebi';
  if (s === 'ssc' || s === 'ssccgl' || s === 'ssc-cgl') return 'ssc-cgl';
  if (s === 'upsc' || s === 'cse') return 'upsc';
  if (s === 'bank' || s === 'banking' || s === 'banking-exams') return 'banking';
  return s;
}

export function normalizeCurriculumStage(raw: unknown): CurriculumStage | '' {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  if (!s) return '';
  if (s === 'prelim' || s === 'prelims' || s === 'pre' || s === 'tier1') return 'prelims';
  if (s === 'main' || s === 'mains' || s === 'tier2') return 'mains';
  if (s === 'interview' || s === 'gd' || s === 'pi' || s === 'phase3') return 'interview';
  if (s === 'descriptive' || s === 'essay' || s === 'letter') return 'descriptive';
  if (s === 'phase1' || s === 'p1') return 'phase1';
  if (s === 'phase2' || s === 'p2') return 'phase2';
  return '';
}

export function normalizeCurriculumSyllabusNode(raw: unknown): string {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s/]+/g, '.')
    .replace(/[^a-z0-9._-]/g, '');
  if (!s) return '';
  for (const entry of SYLLABUS_NODES) {
    if (entry.node === s || entry.node.endsWith(`.${s}`)) return entry.node;
  }
  return s;
}

export function computeExamMask(exams: ReadonlyArray<string>): number {
  let mask = 0;
  for (const e of exams) {
    const norm = normalizeCurriculumExam(e);
    const found = EXAM_BIT_TABLE.find(([k]) => k === norm);
    if (found) mask |= found[1];
  }
  return mask;
}

export function computeStageMask(stages: ReadonlyArray<CurriculumStage | string>): number {
  let mask = 0;
  for (const s of stages) {
    const norm = normalizeCurriculumStage(s);
    const found = STAGE_BIT_TABLE.find(([k]) => k === norm);
    if (found) mask |= found[1];
  }
  return mask;
}

export function computeSyllabusMask(nodes: ReadonlyArray<string>): number {
  let mask = 0;
  for (const n of nodes) {
    const norm = normalizeCurriculumSyllabusNode(n);
    const found = SYLLABUS_NODES.find(entry => entry.node === norm);
    if (found) mask |= found.bit;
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
  for (const entry of SYLLABUS_NODES) {
    if (entry.pattern.test(text)) hits.push(entry.node);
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
    ...toStringList(src.syllabusNode),
    ...toStringList(src.syllabus),
  ];

  const examTargets = Array.from(new Set(examRaw.map(normalizeCurriculumExam).filter(Boolean)));
  const stageTargets = Array.from(
    new Set(stageRaw.map(normalizeCurriculumStage).filter((s): s is CurriculumStage => Boolean(s)))
  );
  const syllabusNodes = Array.from(new Set(sylRaw.map(normalizeCurriculumSyllabusNode).filter(Boolean)));

  const examMask = Number(src.examMask) > 0 ? Number(src.examMask) : computeExamMask(examTargets);
  const stageMask = Number(src.stageMask) > 0 ? Number(src.stageMask) : computeStageMask(stageTargets);
  const syllabusMask = Number(src.syllabusMask) > 0 ? Number(src.syllabusMask) : computeSyllabusMask(syllabusNodes);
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
  const rec = item as Record<string, unknown>;
  const exams = Array.from(
    new Set(
      [...toStringList(rec.exams), ...toStringList(rec.exam)]
        .map(normalizeCurriculumExam)
        .filter(Boolean)
    )
  );
  const stages = Array.from(
    new Set(
      [...toStringList(rec.stages), ...toStringList(rec.stage)]
        .map(normalizeCurriculumStage)
        .filter((s): s is CurriculumStage => Boolean(s))
    )
  );
  const explicitNodes = [...toStringList(rec.syllabusNodes), ...toStringList(rec.syllabus_nodes)]
    .map(normalizeCurriculumSyllabusNode)
    .filter(Boolean);
  const textSample = [rec.title, rec.subject, rec.topic, rec.topic_key, rec.text, rec.body, rec.summary]
    .filter(Boolean)
    .map(String)
    .join(' ');
  const inferredNodes = explicitNodes.length > 0 ? explicitNodes : inferSyllabusNodesFromText(textSample);
  const syllabusNodes = Array.from(new Set(inferredNodes));

  const examMask = Number(rec.examMask) > 0 ? Number(rec.examMask) : computeExamMask(exams);
  const stageMask = Number(rec.stageMask) > 0 ? Number(rec.stageMask) : computeStageMask(stages);
  const syllabusMask =
    Number(rec.syllabusMask) > 0 ? Number(rec.syllabusMask) : computeSyllabusMask(syllabusNodes);

  return { exams, stages, syllabusNodes, examMask, stageMask, syllabusMask };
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

  if (predicates.examMask && predicates.examMask > 0) {
    if (profile.examMask > 0) {
      if ((profile.examMask & predicates.examMask) === 0) return false;
    } else if (strict && !isShardMeta) {
      return false;
    }
  } else if (predicates.examTargets && predicates.examTargets.length > 0) {
    if (profile.exams.length > 0) {
      if (!profile.exams.some(e => predicates.examTargets!.includes(e))) return false;
    } else if (strict && !isShardMeta) {
      return false;
    }
  }

  if (predicates.stageMask && predicates.stageMask > 0) {
    if (profile.stageMask > 0) {
      if ((profile.stageMask & predicates.stageMask) === 0) return false;
    } else if (strict && !isShardMeta) {
      return false;
    }
  }

  if (predicates.syllabusMask && predicates.syllabusMask > 0) {
    if (profile.syllabusMask > 0) {
      if ((profile.syllabusMask & predicates.syllabusMask) === 0) return false;
    } else if (strict && !isShardMeta) {
      return false;
    }
  } else if (predicates.syllabusNodes && predicates.syllabusNodes.length > 0) {
    if (profile.syllabusNodes.length > 0) {
      if (!profile.syllabusNodes.some(n => predicates.syllabusNodes!.includes(n))) return false;
    } else if (strict && !isShardMeta) {
      return false;
    }
  }

  return true;
}
