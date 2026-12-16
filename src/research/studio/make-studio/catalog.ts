/**
 * Make Studio deliverable normalization, catalog aggregation, category
 * classification, search filtering, and format starter definitions.
 */

export interface MakeDeliverableCategory {
  id: string;
  label: string;
}

export interface MakeFormatStarter {
  id: string;
  label: string;
  format: string;
  defaultTitle: string;
  hint: string;
  promptTemplate: string;
}

export interface NormalizedDeliverableItem {
  id: string;
  artifactKey: string;
  parentGroupId: string;
  title: string;
  type: string;
  version: number;
  content: string;
  summary: string;
  quizData: any;
  sourceLabel: string;
  threadId: string;
  routineId: string;
  createdAt: string;
  origin: string;
  isCustom: boolean;
  isRoutineOutput: boolean;
  status: string;
  category: string;
}

export interface DeliverableVersionGroup {
  key: string;
  versions: NormalizedDeliverableItem[];
  latest: NormalizedDeliverableItem;
}

export const MAKE_DELIVERABLE_CATEGORIES: MakeDeliverableCategory[] = [
  { id: 'all', label: 'All' },
  { id: 'html', label: 'Visuals & Apps' },
  { id: 'docs', label: 'Docs, Slides & Sheets' },
  { id: 'quiz', label: 'Quizzes' },
  { id: 'code', label: 'Code & Tools' },
  { id: 'routine', label: 'Routine Outputs' },
];

export const MAKE_FORMAT_STARTERS: MakeFormatStarter[] = [
  {
    id: 'brief',
    label: 'Structured Brief',
    format: 'markdown',
    defaultTitle: 'Topic Mastery Brief',
    hint: 'High-yield executive notes with traps and revision checklist',
    promptTemplate:
      'Create a concise, structured study & research brief covering core concepts, edge cases, and an actionable checklist.',
  },
  {
    id: 'slides_deck',
    label: 'Slide Deck',
    format: 'slides',
    defaultTitle: 'Concept Briefing Deck',
    hint: 'Slide-by-slide interactive presentation exportable to .pptx',
    promptTemplate:
      'Create a 6-slide executive briefing deck with concise bullet points, takeaway callouts, and speaker notes.',
  },
  {
    id: 'formula_sheet',
    label: 'Spreadsheet',
    format: 'sheet',
    defaultTitle: 'Live Formula Workbook',
    hint: 'Interactive cell grid with live =SUM/=AVG formulas exportable to .xlsx/.csv',
    promptTemplate:
      'Build an interactive spreadsheet workbook with structured numeric rows, growth metrics, and live =SUM() and =AVG() formulas.',
  },
  {
    id: 'kpi_dashboard',
    label: 'Data Dashboard',
    format: 'dashboard',
    defaultTitle: 'Performance & Trend Dashboard',
    hint: 'KPI summary cards paired with interactive SVG bar & trend charts',
    promptTemplate:
      'Generate a structured data dashboard with 4 headline KPI metrics, comparative bar/trend series, and key diagnostic insights.',
  },
  {
    id: 'matrix',
    label: 'Comparison Matrix',
    format: 'table',
    defaultTitle: 'Concept Comparison Matrix',
    hint: 'Markdown matrix contrasting formulas, conditions, and failure modes',
    promptTemplate:
      'Build a structured comparison matrix contrasting key rules, exceptions, and worked numerical examples side by side.',
  },
  {
    id: 'interactive_html',
    label: 'Interactive HTML',
    format: 'html',
    defaultTitle: 'Interactive Concept Visualizer',
    hint: 'Self-contained HTML/CSS/JS micro-app or slider simulation',
    promptTemplate:
      'Build a self-contained interactive HTML/CSS/JS visualizer with clean dark-slate controls so I can experiment step by step.',
  },
  {
    id: 'timed_quiz',
    label: 'Timed Quiz',
    format: 'quiz',
    defaultTitle: 'Timed Trap Drill Quiz',
    hint: 'Interactive multi-question quiz JSON runnable inside Make',
    promptTemplate:
      'Generate a 5-question timed quiz with realistic traps, hints, and step-by-step explanations.',
  },
  {
    id: 'python_tool',
    label: 'Python Tool',
    format: 'python',
    defaultTitle: 'Verification Calculator',
    hint: 'Runnable browser WASM Python script for step-by-step math checks',
    promptTemplate:
      'Write a clean Python verification script with worked test cases that prints a clear summary table.',
  },
];

export function normalizeDeliverableType(rawType = ''): string {
  const t = String(rawType || '').trim().toLowerCase();
  if (
    t === 'html' ||
    t === 'svg' ||
    t === 'quiz' ||
    t === 'python' ||
    t === 'javascript' ||
    t === 'table' ||
    t === 'markdown' ||
    t === 'slides' ||
    t === 'sheet' ||
    t === 'dashboard'
  ) {
    return t;
  }
  if (t === 'js') return 'javascript';
  if (t === 'py') return 'python';
  if (t === 'slide' || t === 'deck' || t === 'pptx' || t === 'presentation') return 'slides';
  if (t === 'spreadsheet' || t === 'xlsx' || t === 'csv') return 'sheet';
  if (t === 'chart' || t === 'kpi') return 'dashboard';
  if (t === 'md' || t === 'brief' || t === 'doc' || t === 'docx') return 'markdown';
  return 'markdown';
}

export function classifyDeliverableCategory(item: any = {}): string {
  if (item.origin === 'outbox' && !item.typeOverride) {
    return 'routine';
  }
  const type = normalizeDeliverableType(item.type || item.format || '');
  if (type === 'html' || type === 'svg' || type === 'dashboard') return 'html';
  if (type === 'quiz') return 'quiz';
  if (type === 'python' || type === 'javascript') return 'code';
  if (item.isRoutineOutput && !item.isCustom) return 'routine';
  return 'docs';
}

function buildArtifactGroupKey(item: any = {}): string {
  if (item.artifactKey) return `key:${String(item.artifactKey).toLowerCase()}`;
  const cleanTitle = String(item.title || '').trim().toLowerCase();
  const type = normalizeDeliverableType(item.type);
  if (cleanTitle) return `title:${type}:${cleanTitle}`;
  return `id:${String(item.id || '')}`;
}

export function normalizeDeliverableItem(
  raw: any = {},
  { origin = 'workspace', isCustom = false, isRoutineOutput = false }: { origin?: string; isCustom?: boolean; isRoutineOutput?: boolean } = {}
): NormalizedDeliverableItem {
  const type = normalizeDeliverableType(raw.type || raw.format || 'markdown');
  const id = String(raw.id || '').trim();
  const title = String(raw.title || 'Untitled Deliverable').trim() || 'Untitled Deliverable';
  const content = String(raw.content || raw.contentPreview || raw.summary || '').trim();
  const summary = String(raw.summary || '').trim();
  const createdAt = String(raw.createdAt || raw.updatedAt || '').trim();
  const version = Number.isFinite(Number(raw.version)) && Number(raw.version) >= 1 ? Math.trunc(Number(raw.version)) : 1;
  const sourceLabel = String(
    raw.sourceLabel || (origin === 'outbox' ? (raw.kind === 'routine' ? 'Scheduled Routine' : 'Outbox') : origin === 'seed' ? 'Starter Pack' : 'Make Studio')
  ).trim();

  const normalized: NormalizedDeliverableItem = {
    id,
    artifactKey: String(raw.artifactKey || '').trim(),
    parentGroupId: String(raw.parentGroupId || '').trim(),
    title,
    type,
    version,
    content,
    summary,
    quizData: raw.quizData || null,
    sourceLabel,
    threadId: String(raw.threadId || '').trim(),
    routineId: String(raw.routineId || '').trim(),
    createdAt,
    origin,
    isCustom: Boolean(isCustom),
    isRoutineOutput: Boolean(isRoutineOutput || origin === 'outbox' || raw.routineId || raw.kind === 'routine'),
    status: String(raw.status || '').trim(),
    category: 'docs',
  };
  normalized.category = classifyDeliverableCategory({ ...normalized, typeOverride: raw.typeOverride });
  return normalized;
}

export function buildMakeDeliverablesCatalog({
  customArtifacts = [],
  seedArtifacts = [],
  outboxItems = [],
}: {
  customArtifacts?: any[];
  seedArtifacts?: any[];
  outboxItems?: any[];
} = {}) {
  const flatItems: NormalizedDeliverableItem[] = [];
  const seenIds = new Set<string>();

  const pushUnique = (item: NormalizedDeliverableItem) => {
    if (!item || !item.id || seenIds.has(item.id)) return;
    seenIds.add(item.id);
    flatItems.push(item);
  };

  for (const raw of Array.isArray(customArtifacts) ? customArtifacts : []) {
    if (!raw || !raw.id) continue;
    pushUnique(
      normalizeDeliverableItem(raw, {
        origin: raw.origin || 'custom',
        isCustom: true,
        isRoutineOutput: Boolean(raw.routineId),
      })
    );
  }

  for (const ob of Array.isArray(outboxItems) ? outboxItems : []) {
    if (!ob || !ob.id || ob.status === 'dismissed') continue;
    const isRoutine = ob.kind === 'routine' || Boolean(ob.routineId);
    const bodyText = String(ob.contentPreview || ob.summary || '').trim();
    const obArtifacts = Array.isArray(ob.artifacts) ? ob.artifacts : [];

    for (let idx = 0; idx < obArtifacts.length; idx++) {
      const sub = obArtifacts[idx];
      if (!sub || (!sub.content && !bodyText)) continue;
      const subId = String(sub.id || `${ob.id}-art-${idx + 1}`);
      pushUnique(
        normalizeDeliverableItem(
          {
            ...sub,
            id: subId,
            title: sub.title || ob.title || 'Routine Deliverable',
            content: sub.content || bodyText,
            sourceLabel: ob.title || 'Routine Output',
            threadId: ob.threadId || '',
            routineId: ob.routineId || '',
            createdAt: ob.createdAt || '',
            typeOverride: true,
          },
          {
            origin: 'outbox',
            isCustom: false,
            isRoutineOutput: true,
          }
        )
      );
    }

    if (bodyText || ob.title) {
      pushUnique(
        normalizeDeliverableItem(
          {
            id: `outbox_${ob.id}`,
            title: ob.title || 'Study Deliverable',
            type: 'markdown',
            content: bodyText || ob.title || '',
            summary: ob.summary || '',
            sourceLabel: isRoutine ? 'Scheduled Routine' : 'Deliverables Outbox',
            threadId: ob.threadId || '',
            routineId: ob.routineId || '',
            createdAt: ob.createdAt || '',
            kind: ob.kind || 'study',
            status: ob.status || '',
          },
          {
            origin: 'outbox',
            isCustom: false,
            isRoutineOutput: isRoutine || true,
          }
        )
      );
    }
  }

  for (const raw of Array.isArray(seedArtifacts) ? seedArtifacts : []) {
    if (!raw || !raw.id) continue;
    pushUnique(
      normalizeDeliverableItem(raw, {
        origin: 'seed',
        isCustom: false,
        isRoutineOutput: false,
      })
    );
  }

  const rawById = new Map<string, NormalizedDeliverableItem>();
  for (const item of flatItems) {
    rawById.set(item.id, item);
  }
  const ownGroupKey = (item: NormalizedDeliverableItem) => {
    if (item.artifactKey) return `key:${String(item.artifactKey).toLowerCase()}`;
    if (item.origin === 'outbox' && item.category === 'routine') return `outbox:${item.id}`;
    return buildArtifactGroupKey(item);
  };
  const resolveGroupKey = (item: NormalizedDeliverableItem) => {
    if (item.artifactKey) return `key:${String(item.artifactKey).toLowerCase()}`;
    if (item.parentGroupId && rawById.has(item.parentGroupId)) {
      const seenChain = new Set<string>([item.id]);
      let root = rawById.get(item.parentGroupId);
      while (root && root.parentGroupId && rawById.has(root.parentGroupId) && !seenChain.has(root.id)) {
        seenChain.add(root.id);
        root = rawById.get(root.parentGroupId);
      }
      if (root) return ownGroupKey(root);
    }
    return ownGroupKey(item);
  };

  const groupsMap = new Map<string, DeliverableVersionGroup>();
  const groupOrder: DeliverableVersionGroup[] = [];
  for (const item of flatItems) {
    const gk = resolveGroupKey(item);
    let grp = groupsMap.get(gk);
    if (!grp) {
      grp = { key: gk, versions: [], latest: item };
      groupsMap.set(gk, grp);
      groupOrder.push(grp);
    }
    grp.versions.push(item);
  }

  const byId = new Map<string, NormalizedDeliverableItem>();
  const groups = groupOrder.map(grp => {
    grp.versions.sort((a, b) => Number(a.version || 1) - Number(b.version || 1));
    const latest = grp.versions[grp.versions.length - 1];
    grp.latest = latest;
    for (const v of grp.versions) {
      byId.set(v.id, v);
    }
    return grp;
  });

  return {
    items: flatItems,
    groups,
    byId,
  };
}

export function summarizeMakeDeliverableCounts(groupsOrItems: any[] = []) {
  const list = Array.isArray(groupsOrItems)
    ? groupsOrItems.map(x => (x && x.latest ? x.latest : x)).filter(Boolean)
    : [];
  const counts = {
    all: list.length,
    html: 0,
    docs: 0,
    quiz: 0,
    code: 0,
    routine: 0,
  };
  for (const item of list) {
    const cat = item.category || classifyDeliverableCategory(item);
    if (cat === 'html') counts.html += 1;
    else if (cat === 'quiz') counts.quiz += 1;
    else if (cat === 'code') counts.code += 1;
    else if (cat === 'docs') counts.docs += 1;
    if (cat === 'routine' || item.isRoutineOutput || item.origin === 'outbox') {
      counts.routine += 1;
    }
  }
  return counts;
}

export function filterMakeDeliverables(
  groupsOrItems: any[] = [],
  { category = 'all', query = '' }: { category?: string; query?: string } = {}
) {
  const cat = String(category || 'all').trim().toLowerCase();
  const q = String(query || '').trim().toLowerCase();

  return (Array.isArray(groupsOrItems) ? groupsOrItems : []).filter(entry => {
    const item = entry && entry.latest ? entry.latest : entry;
    if (!item) return false;
    if (cat && cat !== 'all') {
      const itemCat = item.category || classifyDeliverableCategory(item);
      if (cat === 'routine') {
        if (itemCat !== 'routine' && !item.isRoutineOutput && item.origin !== 'outbox') {
          return false;
        }
      } else if (itemCat !== cat) {
        return false;
      }
    }
    if (q) {
      const haystack = [
        item.title,
        item.type,
        item.sourceLabel,
        item.summary,
        item.content ? String(item.content).slice(0, 600) : '',
      ]
        .join('\n')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}
