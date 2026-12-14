/**
 * Pure Make Studio domain helpers: deliverable normalization, catalog aggregation,
 * category classification, search filtering, format starters, and creation prompt formatting.
 * Shared across Node tests and browser ES modules.
 */

export const MAKE_DELIVERABLE_CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'html', label: 'Visuals & Apps' },
  { id: 'docs', label: 'Docs, Slides & Sheets' },
  { id: 'quiz', label: 'Quizzes' },
  { id: 'code', label: 'Code & Tools' },
  { id: 'routine', label: 'Routine Outputs' },
];

export const MAKE_FORMAT_STARTERS = [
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

export function normalizeDeliverableType(rawType = '') {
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

export function classifyDeliverableCategory(item = {}) {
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

function buildArtifactGroupKey(item = {}) {
  if (item.artifactKey) return `key:${String(item.artifactKey).toLowerCase()}`;
  const cleanTitle = String(item.title || '').trim().toLowerCase();
  const type = normalizeDeliverableType(item.type);
  if (cleanTitle) return `title:${type}:${cleanTitle}`;
  return `id:${String(item.id || '')}`;
}

export function normalizeDeliverableItem(raw = {}, { origin = 'workspace', isCustom = false, isRoutineOutput = false } = {}) {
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

  const normalized = {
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
  };
  normalized.category = classifyDeliverableCategory(normalized);
  return normalized;
}

export function buildMakeDeliverablesCatalog({
  customArtifacts = [],
  seedArtifacts = [],
  outboxItems = [],
} = {}) {
  const flatItems = [];
  const seenIds = new Set();

  const pushUnique = item => {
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

  // Resolve canonical group keys across custom, outbox, and seed items (supporting parentGroupId lineage)
  const rawById = new Map();
  for (const item of flatItems) {
    rawById.set(item.id, item);
  }
  const ownGroupKey = item => {
    if (item.artifactKey) return `key:${String(item.artifactKey).toLowerCase()}`;
    if (item.origin === 'outbox' && item.category === 'routine') return `outbox:${item.id}`;
    return buildArtifactGroupKey(item);
  };
  const resolveGroupKey = item => {
    if (item.artifactKey) return `key:${String(item.artifactKey).toLowerCase()}`;
    if (item.parentGroupId && rawById.has(item.parentGroupId)) {
      const seenChain = new Set([item.id]);
      let root = rawById.get(item.parentGroupId);
      while (root && root.parentGroupId && rawById.has(root.parentGroupId) && !seenChain.has(root.id)) {
        seenChain.add(root.id);
        root = rawById.get(root.parentGroupId);
      }
      if (root) return ownGroupKey(root);
    }
    return ownGroupKey(item);
  };

  // Group versions by artifactKey, parentGroupId lineage, or normalized title+type
  const groupsMap = new Map();
  const groupOrder = [];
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

  const byId = new Map();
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

export function summarizeMakeDeliverableCounts(groupsOrItems = []) {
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

export function filterMakeDeliverables(groupsOrItems = [], { category = 'all', query = '' } = {}) {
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
        item.content ? item.content.slice(0, 600) : '',
      ]
        .join('\n')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export function normalizeMakeAttachment(filename = '', rawText = '', maxChars = 16000) {
  const cleanName = String(filename || 'reference.txt')
    .replace(/[\\/\r\n<>:"|?*]+/g, '_')
    .trim()
    .slice(0, 80) || 'reference.txt';
  const normalized = String(rawText || '').replace(/\r\n/g, '\n').trim();
  const limit = Math.max(500, Number(maxChars) || 16000);
  const truncated = normalized.length > limit;
  const text = truncated ? normalized.slice(0, limit) : normalized;
  return {
    name: cleanName,
    sizeChars: normalized.length,
    truncated,
    text,
  };
}

export function buildMakeCreationPrompt({
  prompt = '',
  format = 'auto',
  title = '',
  topicScope = '',
  attachments = [],
} = {}) {
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) {
    return { ok: false, error: 'Describe the deliverable you want to create first.' };
  }
  const cleanFormat = String(format || 'auto').trim().toLowerCase();
  const resolvedFormat = cleanFormat === 'auto' ? 'auto' : normalizeDeliverableType(cleanFormat);
  const cleanTitle = String(title || '').trim().slice(0, 96);
  const cleanScope = String(topicScope || '').trim();
  const cleanAttachments = (Array.isArray(attachments) ? attachments : [])
    .filter(a => a && String(a.text || '').trim())
    .slice(0, 4);

  const lines = [
    cleanTitle
      ? `Create a standalone workspace deliverable titled "${cleanTitle}".`
      : 'Create a standalone workspace deliverable.',
  ];
  if (cleanScope) {
    lines.push(`Focus topic scope: ${cleanScope}.`);
  }
  if (resolvedFormat !== 'auto') {
    const typeAttr = resolvedFormat;
    const titleAttr = cleanTitle || 'Deliverable';
    lines.push(
      `Return the primary output wrapped inside <kb-artifact title="${titleAttr}" type="${typeAttr}">...</kb-artifact> so it opens immediately in the live preview canvas.`
    );
    if (resolvedFormat === 'quiz') {
      lines.push('Ensure valid JSON with title, timeLimitSec, marksPerQ, negativeMarks, and questions array inside the quiz artifact.');
    } else if (resolvedFormat === 'html') {
      lines.push('Make the HTML artifact self-contained with responsive dark-mode styling and interactive controls.');
    } else if (resolvedFormat === 'slides') {
      lines.push('Return valid JSON: {"title":"...","slides":[{"title":"...","subtitle":"...","bullets":["..."],"callout":"...","speakerNotes":"..."}]} with 5-8 concise slides.');
    } else if (resolvedFormat === 'sheet') {
      lines.push('Return valid JSON: {"title":"...","columns":["Metric","Q1","Q2","Total"],"rows":[["Revenue",120,150,"=SUM(B2:C2)"],["Average","","","=AVG(B2:C2)"]]} using 1-based cell references where row 1 is headers and row 2+ are data rows.');
    } else if (resolvedFormat === 'dashboard') {
      lines.push('Return valid JSON: {"title":"...","subtitle":"...","kpis":[{"label":"...","value":"...","delta":"+12%","tone":"ok"}],"charts":[{"title":"...","type":"bar","unit":"","labels":["A","B"],"values":[42,58]}],"insights":["..."]}.');
    }
  } else {
    lines.push(
      'Return the primary deliverable wrapped inside a <kb-artifact title="..." type="markdown|slides|sheet|dashboard|table|html|quiz|python|javascript">...</kb-artifact> block using the most effective format for the goal.'
    );
  }
  if (cleanAttachments.length) {
    lines.push('', 'Attached reference files:');
    for (const att of cleanAttachments) {
      const safeName = String(att.name || 'reference.txt').slice(0, 80);
      lines.push(`--- ${safeName} ---`, String(att.text || '').trim(), `--- end ${safeName} ---`);
    }
  }
  lines.push('', `User goal:\n${cleanPrompt}`);

  return {
    ok: true,
    format: resolvedFormat,
    title: cleanTitle || cleanPrompt.slice(0, 48) + (cleanPrompt.length > 48 ? '…' : ''),
    attachmentCount: cleanAttachments.length,
    userText: lines.join('\n'),
  };
}

export const MAKE_REFINE_PRESETS = [
  {
    id: 'sharpen',
    label: 'Sharpen & Shorten',
    targetFormat: '',
    instruction: 'Tighten wording by ~30%, remove filler, and highlight core formulas, edge cases, and key takeaways cleanly.',
  },
  {
    id: 'examples',
    label: 'Add Worked Examples',
    targetFormat: '',
    instruction: 'Add 2 realistic worked examples with step-by-step analysis and common pitfall warnings.',
  },
  {
    id: 'to_slides',
    label: 'Turn into Slide Deck',
    targetFormat: 'slides',
    instruction: 'Distill this deliverable into a structured JSON slide deck with 5-7 scannable slides, callouts, and speaker notes.',
  },
  {
    id: 'to_sheet',
    label: 'Turn into Spreadsheet',
    targetFormat: 'sheet',
    instruction: 'Extract structured data into a live-formula JSON spreadsheet with =SUM() and =AVG() calculations.',
  },
  {
    id: 'to_table',
    label: 'Convert to Matrix Table',
    targetFormat: 'table',
    instruction: 'Restructure the core rules, conditions, and traps into a clean side-by-side Markdown comparison matrix.',
  },
  {
    id: 'to_html',
    label: 'Make Interactive HTML',
    targetFormat: 'html',
    instruction: 'Transform this deliverable into a self-contained interactive HTML/CSS/JS visualizer with sliders, toggles, and live checks.',
  },
  {
    id: 'to_quiz',
    label: 'Turn into Timed Quiz',
    targetFormat: 'quiz',
    instruction: 'Convert the concepts in this deliverable into a 5-question timed practice quiz JSON.',
  },
];

function escapeHtmlBasic(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugArtifactKey(raw = '') {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function prepareNextDeliverableVersion({
  currentItem = null,
  currentGroup = null,
  nextContent = '',
  nextTitle = '',
  nextType = '',
  sourceLabel = 'Edited in Make',
  createdAt = '',
  newId = '',
} = {}) {
  const cleanContent = String(nextContent || '').trim();
  if (!currentItem || !cleanContent) {
    return { ok: false, error: 'Deliverable content cannot be empty.' };
  }
  const versions = Array.isArray(currentGroup?.versions) && currentGroup.versions.length
    ? currentGroup.versions
    : [currentItem];
  const maxVer = versions.reduce((acc, v) => Math.max(acc, Number(v?.version || 1) || 1), 1);
  const artifactKey = String(currentItem.artifactKey || '').trim();
  const parentGroupId = artifactKey ? '' : String(currentItem.parentGroupId || currentItem.id || '').trim();

  return {
    ok: true,
    entry: {
      id: String(newId || `make-edit-${Date.now().toString(36)}`),
      title: String(nextTitle || currentItem.title || 'Untitled Deliverable').trim(),
      type: normalizeDeliverableType(nextType || currentItem.type || 'markdown'),
      content: cleanContent,
      version: maxVer + 1,
      ...(artifactKey ? { artifactKey } : {}),
      ...(parentGroupId ? { parentGroupId } : {}),
      sourceLabel: String(sourceLabel || 'Edited in Make').slice(0, 80),
      createdAt: String(createdAt || ''),
      origin: 'custom',
    },
  };
}

export function buildMakeRefinementPrompt({
  deliverable = null,
  instruction = '',
  targetFormat = '',
  currentGroup = null,
} = {}) {
  const cleanInst = String(instruction || '').trim();
  if (!deliverable || (!deliverable.content && !deliverable.title)) {
    return { ok: false, error: 'Select a deliverable to iterate on first.' };
  }
  if (!cleanInst) {
    return { ok: false, error: 'Describe how you want to refine or transform this deliverable.' };
  }

  const baseType = normalizeDeliverableType(deliverable.type || 'markdown');
  const requestedFormat = String(targetFormat || '').trim().toLowerCase();
  const resolvedFormat = requestedFormat ? normalizeDeliverableType(requestedFormat) : baseType;
  const isFormatConversion = Boolean(requestedFormat && resolvedFormat !== baseType);

  const formatSuffixLabel =
    resolvedFormat === 'html'
      ? 'Interactive HTML'
      : resolvedFormat === 'quiz'
        ? 'Timed Quiz'
        : resolvedFormat === 'slides'
          ? 'Slide Deck'
          : resolvedFormat === 'sheet'
            ? 'Spreadsheet'
            : resolvedFormat === 'dashboard'
              ? 'Dashboard'
              : resolvedFormat === 'table'
                ? 'Matrix'
                : resolvedFormat === 'python'
                  ? 'Python Tool'
                  : resolvedFormat === 'javascript'
                    ? 'JS Tool'
                    : resolvedFormat.toUpperCase();

  const baseTitle = String(deliverable.title || 'Deliverable').trim();
  const nextTitle = isFormatConversion
    ? `${baseTitle} (${formatSuffixLabel})`.slice(0, 96)
    : baseTitle.slice(0, 96);

  const versions = Array.isArray(currentGroup?.versions) && currentGroup.versions.length
    ? currentGroup.versions
    : [deliverable];
  const maxVer = versions.reduce((acc, v) => Math.max(acc, Number(v?.version || 1) || 1), 1);

  const targetArtifactKey = isFormatConversion
    ? slugArtifactKey(`${baseTitle}-${resolvedFormat}`)
    : String(deliverable.artifactKey || '').trim();
  const targetParentGroupId = !isFormatConversion && !targetArtifactKey
    ? String(deliverable.parentGroupId || deliverable.id || '').trim()
    : '';
  const nextVersion = isFormatConversion ? 1 : maxVer + 1;

  const trimmedSource = String(deliverable.content || '').trim().slice(0, 14000);
  const keyAttr = targetArtifactKey ? ` key="${targetArtifactKey}"` : '';
  const verAttr = !isFormatConversion ? ` version="${nextVersion}"` : '';

  const lines = [
    isFormatConversion
      ? `Transform the existing deliverable "${baseTitle}" (currently ${baseType}) into a new standalone ${resolvedFormat} deliverable titled "${nextTitle}".`
      : `Refine the existing deliverable "${baseTitle}" (${baseType}, currently v${deliverable.version || 1}) to produce v${nextVersion}.`,
    `Return the updated primary deliverable wrapped inside <kb-artifact title="${nextTitle}" type="${resolvedFormat}"${keyAttr}${verAttr}>...</kb-artifact> so it updates the Live Deliverable Canvas cleanly.`,
  ];
  if (resolvedFormat === 'quiz') {
    lines.push('Ensure valid JSON with title, timeLimitSec, marksPerQ, negativeMarks, and questions array inside the quiz artifact.');
  } else if (resolvedFormat === 'html') {
    lines.push('Make the HTML artifact self-contained with responsive dark-slate styling and interactive controls.');
  } else if (resolvedFormat === 'slides') {
    lines.push('Return valid JSON: {"title":"...","slides":[{"title":"...","subtitle":"...","bullets":["..."],"callout":"...","speakerNotes":"..."}]}.');
  } else if (resolvedFormat === 'sheet') {
    lines.push('Return valid JSON: {"title":"...","columns":[...],"rows":[[...]]} supporting =SUM(), =AVG(), and arithmetic formulas.');
  } else if (resolvedFormat === 'dashboard') {
    lines.push('Return valid JSON: {"title":"...","subtitle":"...","kpis":[...],"charts":[...],"insights":[...]}.');
  }
  lines.push(
    '',
    `Refinement instruction:\n${cleanInst}`,
    '',
    `Current deliverable content (${baseType}):\n\`\`\`${baseType === 'table' ? 'markdown' : baseType}\n${trimmedSource}\n\`\`\``
  );

  return {
    ok: true,
    format: resolvedFormat,
    title: nextTitle,
    isFormatConversion,
    lineage: {
      artifactKey: targetArtifactKey,
      parentGroupId: targetParentGroupId,
      version: nextVersion,
      title: nextTitle,
      type: resolvedFormat,
    },
    userText: lines.join('\n'),
  };
}

export function computeDeliverableLineDiff(oldText = '', newText = '') {
  const normOld = String(oldText || '').replace(/\r\n/g, '\n');
  const normNew = String(newText || '').replace(/\r\n/g, '\n');
  const oldLines = normOld === '' ? [] : normOld.split('\n');
  const newLines = normNew === '' ? [] : normNew.split('\n');

  if (normOld === normNew) {
    return {
      addedCount: 0,
      removedCount: 0,
      unchangedCount: oldLines.length,
      isTruncatedFallback: false,
      lines: oldLines.map((text, idx) => ({
        kind: 'ctx',
        oldLine: idx + 1,
        newLine: idx + 1,
        text,
      })),
    };
  }

  let prefixLen = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefixLen < minLen && oldLines[prefixLen] === newLines[prefixLen]) {
    prefixLen += 1;
  }

  let suffixLen = 0;
  while (
    suffixLen < minLen - prefixLen &&
    oldLines[oldLines.length - 1 - suffixLen] === newLines[newLines.length - 1 - suffixLen]
  ) {
    suffixLen += 1;
  }

  const midOld = oldLines.slice(prefixLen, oldLines.length - suffixLen);
  const midNew = newLines.slice(prefixLen, newLines.length - suffixLen);

  const out = [];
  for (let i = 0; i < prefixLen; i++) {
    out.push({ kind: 'ctx', oldLine: i + 1, newLine: i + 1, text: oldLines[i] });
  }

  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = prefixLen + suffixLen;
  let isTruncatedFallback = false;

  const m = midOld.length;
  const n = midNew.length;

  if (m === 0 && n === 0) {
    // Nothing in the middle
  } else if (m * n <= 160000) {
    const stride = n + 1;
    const dp = new Int32Array((m + 1) * stride);
    for (let i = m - 1; i >= 0; i--) {
      const a = midOld[i];
      const rowOffset = i * stride;
      const nextRowOffset = (i + 1) * stride;
      for (let j = n - 1; j >= 0; j--) {
        if (a === midNew[j]) {
          dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
        } else {
          const down = dp[nextRowOffset + j];
          const right = dp[rowOffset + j + 1];
          dp[rowOffset + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) {
        out.push({
          kind: 'ctx',
          oldLine: prefixLen + i + 1,
          newLine: prefixLen + j + 1,
          text: midOld[i],
        });
        unchangedCount += 1;
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
        out.push({ kind: 'del', oldLine: prefixLen + i + 1, newLine: null, text: midOld[i] });
        removedCount += 1;
        i += 1;
      } else {
        out.push({ kind: 'add', oldLine: null, newLine: prefixLen + j + 1, text: midNew[j] });
        addedCount += 1;
        j += 1;
      }
    }
    while (i < m) {
      out.push({ kind: 'del', oldLine: prefixLen + i + 1, newLine: null, text: midOld[i] });
      removedCount += 1;
      i += 1;
    }
    while (j < n) {
      out.push({ kind: 'add', oldLine: null, newLine: prefixLen + j + 1, text: midNew[j] });
      addedCount += 1;
      j += 1;
    }
  } else {
    isTruncatedFallback = true;
    for (let i = 0; i < m; i++) {
      out.push({ kind: 'del', oldLine: prefixLen + i + 1, newLine: null, text: midOld[i] });
      removedCount += 1;
    }
    for (let j = 0; j < n; j++) {
      out.push({ kind: 'add', oldLine: null, newLine: prefixLen + j + 1, text: midNew[j] });
      addedCount += 1;
    }
  }

  for (let k = 0; k < suffixLen; k++) {
    const oIdx = oldLines.length - suffixLen + k;
    const nIdx = newLines.length - suffixLen + k;
    out.push({
      kind: 'ctx',
      oldLine: oIdx + 1,
      newLine: nIdx + 1,
      text: oldLines[oIdx],
    });
  }

  return {
    addedCount,
    removedCount,
    unchangedCount,
    isTruncatedFallback,
    lines: out,
  };
}

function splitMarkdownTableRow(line = '') {
  const trimmed = String(line || '').trim();
  if (!trimmed.includes('|')) return null;
  let body = trimmed;
  if (body.startsWith('|')) body = body.slice(1);
  if (body.endsWith('|') && !body.endsWith('\\|')) body = body.slice(0, -1);

  const cells = [];
  let cur = '';
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\\' && body[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (body[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += body[i];
    }
  }
  cells.push(cur.trim());
  return cells.length >= 2 ? cells : null;
}

function csvEscapeCell(val = '') {
  const str = String(val ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const MD_TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;

export function extractMarkdownTableToCsv(markdown = '') {
  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
  const tables = [];

  for (let i = 0; i < lines.length - 1; i++) {
    const headerCells = splitMarkdownTableRow(lines[i]);
    if (!headerCells) continue;
    if (!MD_TABLE_SEP_RE.test(lines[i + 1])) continue;
    const sepCells = splitMarkdownTableRow(lines[i + 1]);
    if (!sepCells || sepCells.length < 2) continue;

    const colCount = headerCells.length;
    const rows = [headerCells];
    let j = i + 2;
    while (j < lines.length) {
      const rowLine = lines[j];
      if (!rowLine.trim() || !rowLine.includes('|')) break;
      const rowCells = splitMarkdownTableRow(rowLine);
      if (!rowCells) break;
      const normalized = [];
      for (let c = 0; c < colCount; c++) {
        normalized.push(rowCells[c] !== undefined ? rowCells[c] : '');
      }
      rows.push(normalized);
      j += 1;
    }
    if (rows.length >= 2) {
      tables.push(rows);
    }
    i = j;
  }

  if (!tables.length) return '';
  return tables
    .map(rows => rows.map(row => row.map(csvEscapeCell).join(',')).join('\n'))
    .join('\n\n');
}

export function buildPrintableDeliverableHtml(deliverable = {}, renderedHtml = '') {
  const title = escapeHtmlBasic(deliverable?.title || 'Workspace Deliverable');
  const type = escapeHtmlBasic(String(deliverable?.type || 'markdown').toUpperCase());
  const version = `v${Number(deliverable?.version || 1) || 1}`;
  const sourceLabel = escapeHtmlBasic(deliverable?.sourceLabel || 'Make Studio');
  const createdAt = escapeHtmlBasic(deliverable?.createdAt || '');
  const metaLine = [type, version, sourceLabel, createdAt].filter(Boolean).join(' · ');

  const rawBody = renderedHtml
    ? String(renderedHtml)
    : `<pre>${escapeHtmlBasic(deliverable?.content || '')}</pre>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${title}</title>
<style>
  @page { margin: 16mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px 28px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    color: #0f172a;
    background: #ffffff;
    line-height: 1.55;
    font-size: 13.5px;
  }
  .print-header {
    border-bottom: 2px solid #cbd5e1;
    padding-bottom: 10px;
    margin-bottom: 18px;
  }
  .print-title {
    margin: 0 0 4px 0;
    font-size: 20px;
    font-weight: 700;
    color: #0f172a;
  }
  .print-meta {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
    color: #475569;
  }
  h1, h2, h3, h4 { color: #0f172a; margin: 16px 0 8px; page-break-after: avoid; }
  p, ul, ol { margin: 8px 0; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 12.5px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f1f5f9; font-weight: 600; }
  pre, code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 4px;
  }
  pre { padding: 10px 12px; white-space: pre-wrap; word-break: break-word; font-size: 12px; }
  code { padding: 1px 4px; font-size: 12px; }
  blockquote { border-left: 3px solid #94a3b8; margin: 10px 0; padding: 4px 12px; color: #334155; }
</style>
</head>
<body>
  <header class="print-header">
    <h1 class="print-title">${title}</h1>
    <div class="print-meta">${metaLine}</div>
  </header>
  <main class="print-body">${rawBody}</main>
</body>
</html>`;
}

function parseSimpleTagAttrs(attrStr = '') {
  const attrs = {};
  const re = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let m;
  while ((m = re.exec(String(attrStr || ''))) !== null) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return attrs;
}

export function extractStreamingDeliverablePreview(rawStreamText = '', fallbackTitle = '', fallbackFormat = 'auto') {
  const cleaned = String(rawStreamText || '')
    .replace(/\r\n/g, '\n')
    .replace(/<kb-memory\b[^>]*>[\s\S]*?<\/kb-memory>/gi, '')
    .replace(/<kb-memory\b[^>]*>[\s\S]*$/i, '')
    .replace(/<kb-wait\b[^>]*>[\s\S]*?<\/kb-wait>/gi, '')
    .replace(/<kb-wait\b[^>]*>[\s\S]*$/i, '')
    .trim();

  const resolvedFallbackType = fallbackFormat && fallbackFormat !== 'auto'
    ? normalizeDeliverableType(fallbackFormat)
    : 'markdown';
  const defaultTitle = String(fallbackTitle || 'Live Draft').trim() || 'Live Draft';

  // Check if there is an unclosed <kb-artifact ...> or <artifact ...> tail
  const openTagMatches = [...cleaned.matchAll(/<(kb-artifact|artifact)\b([^>]*)>/gi)];
  for (let i = openTagMatches.length - 1; i >= 0; i--) {
    const m = openTagMatches[i];
    const tagName = m[1].toLowerCase();
    const afterStart = m.index + m[0].length;
    const afterText = cleaned.slice(afterStart);
    const closeRe = new RegExp(`</${tagName}>`, 'i');
    const closeMatch = closeRe.exec(afterText);
    const attrs = parseSimpleTagAttrs(m[2] || '');
    const title = String(attrs.title || defaultTitle).trim() || defaultTitle;
    const type = normalizeDeliverableType(attrs.type || resolvedFallbackType);
    const preambleText = cleaned.slice(0, m.index).trim();
    if (!closeMatch) {
      const content = afterText.replace(/^\n/, '');
      return {
        isArtifactOpen: true,
        isClosed: false,
        title,
        type,
        content,
        preambleText,
        charCount: content.length,
        lineCount: content ? content.split('\n').length : 0,
      };
    }
    if (i === openTagMatches.length - 1) {
      const content = afterText.slice(0, closeMatch.index).trim();
      return {
        isArtifactOpen: true,
        isClosed: true,
        title,
        type,
        content,
        preambleText,
        charCount: content.length,
        lineCount: content ? content.split('\n').length : 0,
      };
    }
  }

  // Fallback: unclosed ```artifact block
  const fenceStart = cleaned.lastIndexOf('```artifact');
  if (fenceStart >= 0) {
    const afterFence = cleaned.slice(fenceStart + 11);
    const nlIdx = afterFence.indexOf('\n');
    const header = nlIdx >= 0 ? afterFence.slice(0, nlIdx).trim() : '';
    const body = nlIdx >= 0 ? afterFence.slice(nlIdx + 1) : '';
    const closeFence = body.indexOf('```');
    const attrs = parseSimpleTagAttrs(header);
    const title = String(attrs.title || (!header.includes('=') && header ? header : defaultTitle)).trim() || defaultTitle;
    const type = normalizeDeliverableType(attrs.type || resolvedFallbackType);
    const content = closeFence >= 0 ? body.slice(0, closeFence).trim() : body;
    return {
      isArtifactOpen: true,
      isClosed: closeFence >= 0,
      title,
      type,
      content,
      preambleText: cleaned.slice(0, fenceStart).trim(),
      charCount: content.length,
      lineCount: content ? content.split('\n').length : 0,
    };
  }

  return {
    isArtifactOpen: false,
    isClosed: false,
    title: defaultTitle,
    type: resolvedFallbackType,
    content: cleaned,
    preambleText: cleaned,
    charCount: cleaned.length,
    lineCount: cleaned ? cleaned.split('\n').length : 0,
  };
}

// ---------------------------------------------------------------------------
// Structured Formats: Slides Deck, Live Formula Spreadsheet, Data Dashboard
// ---------------------------------------------------------------------------

function extractJsonObjectOrArray(rawText = '') {
  const s = String(rawText || '').trim();
  if (!s) return null;
  const fence = s.match(/```(?:json)?\s*\n?([\s\S]*?)```/i);
  const candidate = fence ? fence[1].trim() : s;
  try {
    return JSON.parse(candidate);
  } catch {}
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    } catch {}
  }
  return null;
}

export function parseSlideDeck(rawContent = '', fallbackTitle = 'Presentation Deck') {
  const title = String(fallbackTitle || 'Presentation Deck').trim() || 'Presentation Deck';
  const parsed = extractJsonObjectOrArray(rawContent);
  if (parsed && typeof parsed === 'object') {
    const rawSlides = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.slides) ? parsed.slides : []);
    if (rawSlides.length) {
      return {
        title: String(parsed.title || title).trim() || title,
        slides: rawSlides.map((s, idx) => ({
          title: String(s?.title || s?.heading || `Slide ${idx + 1}`).trim(),
          subtitle: String(s?.subtitle || '').trim(),
          bullets: Array.isArray(s?.bullets)
            ? s.bullets.map(b => String(b || '').trim()).filter(Boolean)
            : typeof s?.body === 'string'
              ? s.body.split('\n').map(l => l.replace(/^[-*•]\s*/, '').trim()).filter(Boolean)
              : [],
          callout: String(s?.callout || '').trim(),
          speakerNotes: String(s?.speakerNotes || s?.notes || '').trim(),
        })),
      };
    }
  }

  const normalized = String(rawContent || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return {
      title,
      slides: [{ title, subtitle: 'Overview', bullets: ['Add slide takeaways here.'], callout: '', speakerNotes: '' }],
    };
  }

  const chunks = normalized.includes('\n---')
    ? normalized.split(/\n-{3,}\n/)
    : normalized.split(/(?=^#{1,3}\s+)/m).filter(c => c.trim());

  const slides = (chunks.length ? chunks : [normalized]).map((chunk, idx) => {
    const lines = chunk.split('\n').map(l => l.trim()).filter(Boolean);
    let slideTitle = `Slide ${idx + 1}`;
    const bullets = [];
    const notesLines = [];
    let callout = '';
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      const hMatch = ln.match(/^#{1,4}\s+(.+)$/);
      if (hMatch && i === 0) {
        slideTitle = hMatch[1].trim();
      } else if (/^>\s*/.test(ln)) {
        const cleanQ = ln.replace(/^>\s*/, '').trim();
        if (/^(?:note|notes|speaker):/i.test(cleanQ)) notesLines.push(cleanQ.replace(/^(?:note|notes|speaker):\s*/i, ''));
        else callout = callout ? `${callout} ${cleanQ}` : cleanQ;
      } else {
        bullets.push(ln.replace(/^(?:[-*•]|\d+[.)])\s*/, '').trim());
      }
    }
    return {
      title: slideTitle,
      subtitle: '',
      bullets: bullets.length ? bullets : [''],
      callout,
      speakerNotes: notesLines.join(' '),
    };
  });

  return { title, slides };
}

export function serializeSlideDeck(deck = {}) {
  const safe = {
    title: String(deck?.title || 'Presentation Deck').trim() || 'Presentation Deck',
    slides: (Array.isArray(deck?.slides) ? deck.slides : []).map((s, idx) => ({
      title: String(s?.title || `Slide ${idx + 1}`).trim() || `Slide ${idx + 1}`,
      subtitle: String(s?.subtitle || '').trim(),
      bullets: (Array.isArray(s?.bullets) ? s.bullets : []).map(b => String(b ?? '').trim()).filter(Boolean),
      callout: String(s?.callout || '').trim(),
      speakerNotes: String(s?.speakerNotes || '').trim(),
    })),
  };
  if (!safe.slides.length) {
    safe.slides.push({ title: safe.title, subtitle: '', bullets: ['Key takeaway'], callout: '', speakerNotes: '' });
  }
  return JSON.stringify(safe, null, 2);
}

export function columnIndexToLetters(idx = 0) {
  let n = Math.max(0, Math.trunc(Number(idx) || 0));
  let letters = '';
  while (n >= 0) {
    letters = String.fromCharCode(65 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  }
  return letters;
}

export function columnLettersToIndex(letters = 'A') {
  const clean = String(letters || 'A').trim().toUpperCase();
  if (!/^[A-Z]+$/.test(clean)) return 0;
  let idx = 0;
  for (let i = 0; i < clean.length; i++) {
    idx = idx * 26 + (clean.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseCsvLineSimple(line = '') {
  const cells = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQ = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === ',') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

export function parseSheetData(rawContent = '', fallbackTitle = 'Spreadsheet') {
  const title = String(fallbackTitle || 'Spreadsheet').trim() || 'Spreadsheet';
  const parsed = extractJsonObjectOrArray(rawContent);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const cols = Array.isArray(parsed.columns) ? parsed.columns.map(c => String(c ?? '')) : [];
    const rows = Array.isArray(parsed.rows)
      ? parsed.rows.map(r => (Array.isArray(r) ? r.map(v => (v === null || v === undefined ? '' : v)) : []))
      : [];
    if (cols.length || rows.length) {
      const colCount = Math.max(cols.length, ...rows.map(r => r.length), 1);
      const normCols = Array.from({ length: colCount }, (_, i) => cols[i] ?? `Column ${columnIndexToLetters(i)}`);
      const normRows = rows.map(r => Array.from({ length: colCount }, (_, i) => (r[i] !== undefined ? r[i] : '')));
      return { title: String(parsed.title || title).trim() || title, columns: normCols, rows: normRows };
    }
  }

  const raw = String(rawContent || '').replace(/\r\n/g, '\n').trim();
  const mdLines = raw.split('\n');
  for (let i = 0; i < mdLines.length - 1; i++) {
    const hdr = splitMarkdownTableRow(mdLines[i]);
    if (hdr && MD_TABLE_SEP_RE.test(mdLines[i + 1])) {
      const rows = [];
      let j = i + 2;
      while (j < mdLines.length && mdLines[j].includes('|')) {
        const rc = splitMarkdownTableRow(mdLines[j]);
        if (!rc) break;
        rows.push(Array.from({ length: hdr.length }, (_, k) => rc[k] ?? ''));
        j += 1;
      }
      return { title, columns: hdr, rows: rows.length ? rows : [Array(hdr.length).fill('')] };
    }
  }

  const csvLines = raw.split('\n').map(l => l.trim()).filter(Boolean);
  if (csvLines.length >= 1 && csvLines[0].includes(',')) {
    const parsedCsv = csvLines.map(parseCsvLineSimple);
    const colCount = Math.max(...parsedCsv.map(r => r.length), 1);
    const columns = Array.from({ length: colCount }, (_, i) => parsedCsv[0][i] || `Col ${columnIndexToLetters(i)}`);
    const rows = parsedCsv.slice(1).map(r => Array.from({ length: colCount }, (_, i) => r[i] ?? ''));
    return { title, columns, rows: rows.length ? rows : [Array(colCount).fill('')] };
  }

  return {
    title,
    columns: ['Item', 'Q1', 'Q2', 'Total'],
    rows: [
      ['Metric A', 100, 125, '=SUM(B2:C2)'],
      ['Metric B', 80, 95, '=SUM(B3:C3)'],
      ['Portfolio Avg', '=AVG(B2:B3)', '=AVG(C2:C3)', '=SUM(D2:D3)'],
    ],
  };
}

export function serializeSheetData(sheet = {}) {
  const norm = parseSheetData(JSON.stringify(sheet), sheet?.title || 'Spreadsheet');
  return JSON.stringify(norm, null, 2);
}

function tokenizeArithmeticExpr(expr = '') {
  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if ('+-*/()'.includes(ch)) {
      tokens.push({ type: ch, value: ch });
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        numStr += expr[i];
        i += 1;
      }
      const n = Number(numStr);
      tokens.push({ type: 'num', value: Number.isFinite(n) ? n : 0 });
      continue;
    }
    throw new Error('#NAME?');
  }
  return tokens;
}

function evalSafeArithmetic(expr = '') {
  const tokens = tokenizeArithmeticExpr(expr);
  if (!tokens.length) return 0;
  let pos = 0;
  const peek = () => tokens[pos] || null;
  const consume = () => tokens[pos++];

  const parsePrimary = () => {
    const t = peek();
    if (!t) throw new Error('#VALUE!');
    if (t.type === '+') {
      consume();
      return parsePrimary();
    }
    if (t.type === '-') {
      consume();
      return -parsePrimary();
    }
    if (t.type === '(') {
      consume();
      const val = parseAddSub();
      if (!peek() || peek().type !== ')') throw new Error('#VALUE!');
      consume();
      return val;
    }
    if (t.type === 'num') {
      consume();
      return t.value;
    }
    throw new Error('#VALUE!');
  };

  const parseMulDiv = () => {
    let left = parsePrimary();
    while (peek() && (peek().type === '*' || peek().type === '/')) {
      const op = consume().type;
      const right = parsePrimary();
      if (op === '/') {
        if (right === 0) throw new Error('#DIV/0!');
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  };

  const parseAddSub = () => {
    let left = parseMulDiv();
    while (peek() && (peek().type === '+' || peek().type === '-')) {
      const op = consume().type;
      const right = parseMulDiv();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const result = parseAddSub();
  if (pos < tokens.length) throw new Error('#VALUE!');
  return result;
}

export function evaluateSheetFormulas(sheetInput = {}) {
  const sheet = Array.isArray(sheetInput?.columns) && Array.isArray(sheetInput?.rows)
    ? sheetInput
    : parseSheetData(JSON.stringify(sheetInput));
  const cols = sheet.columns || [];
  const rawRows = sheet.rows || [];
  const memo = new Map();

  const toNumberOrZero = val => {
    if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
    const cleaned = String(val ?? '').replace(/[$,%\s,]/g, '').trim();
    if (!cleaned) return 0;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  };

  const readCellRaw = (colIdx, sheetRowOneBased) => {
    // Row 1 = headers (columns), Row 2+ = data rows (rows[0] is row 2)
    if (colIdx < 0 || colIdx >= cols.length || sheetRowOneBased < 1) return '';
    if (sheetRowOneBased === 1) return cols[colIdx];
    const dataIdx = sheetRowOneBased - 2;
    if (dataIdx < 0 || dataIdx >= rawRows.length) return '';
    return rawRows[dataIdx][colIdx] ?? '';
  };

  const evalCell = (colIdx, sheetRowOneBased, stack = new Set()) => {
    const key = `${colIdx}:${sheetRowOneBased}`;
    if (memo.has(key)) return memo.get(key);
    if (stack.has(key)) return '#CYCLE!';
    const raw = readCellRaw(colIdx, sheetRowOneBased);
    const str = String(raw ?? '');
    if (!str.startsWith('=')) {
      memo.set(key, raw);
      return raw;
    }
    const nextStack = new Set(stack);
    nextStack.add(key);

    const resolveRangeNumericValues = (aRef, bRef) => {
      const m1 = String(aRef).match(/^([A-Z]+)(\d+)$/i);
      const m2 = String(bRef).match(/^([A-Z]+)(\d+)$/i);
      if (!m1 || !m2) return [];
      const c1 = columnLettersToIndex(m1[1]);
      const r1 = Number.parseInt(m1[2], 10);
      const c2 = columnLettersToIndex(m2[1]);
      const r2 = Number.parseInt(m2[2], 10);
      const vals = [];
      for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) {
        for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) {
          const v = evalCell(c, r, nextStack);
          if (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(String(v).replace(/[$,%]/g, ''))))) {
            vals.push(toNumberOrZero(v));
          }
        }
      }
      return vals;
    };

    const expandArgs = argListStr => {
      const nums = [];
      for (const part of String(argListStr || '').split(',').map(p => p.trim()).filter(Boolean)) {
        const rangeM = part.match(/^([A-Z]+\d+)\s*:\s*([A-Z]+\d+)$/i);
        if (rangeM) {
          nums.push(...resolveRangeNumericValues(rangeM[1], rangeM[2]));
          continue;
        }
        const cellM = part.match(/^([A-Z]+)(\d+)$/i);
        if (cellM) {
          nums.push(toNumberOrZero(evalCell(columnLettersToIndex(cellM[1]), Number.parseInt(cellM[2], 10), nextStack)));
          continue;
        }
        const n = Number(part);
        if (Number.isFinite(n)) nums.push(n);
      }
      return nums;
    };

    try {
      let expr = str.slice(1).trim();
      // Iteratively fold function calls SUM/AVG/AVERAGE/COUNT/MIN/MAX/ROUND from innermost out
      for (let pass = 0; pass < 6; pass++) {
        let replaced = false;
        expr = expr.replace(/\b(SUM|AVERAGE|AVG|COUNT|MIN|MAX|ROUND)\s*\(([^()]*)\)/gi, (_m, fnName, args) => {
          replaced = true;
          const fn = fnName.toUpperCase();
          if (fn === 'ROUND') {
            const parts = args.split(',').map(p => p.trim());
            const vExpr = parts[0] || '0';
            const dec = Math.max(0, Math.min(8, Number.parseInt(parts[1] || '2', 10) || 0));
            const valResolved = vExpr.replace(/\b([A-Z]+)(\d+)\b/gi, (_cm, cl, rw) =>
              String(toNumberOrZero(evalCell(columnLettersToIndex(cl), Number.parseInt(rw, 10), nextStack)))
            );
            const num = evalSafeArithmetic(valResolved);
            return String(Number(num.toFixed(dec)));
          }
          const vals = expandArgs(args);
          if (fn === 'SUM') return String(vals.reduce((a, b) => a + b, 0));
          if (fn === 'AVERAGE' || fn === 'AVG') return String(vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0);
          if (fn === 'COUNT') return String(vals.length);
          if (fn === 'MIN') return String(vals.length ? Math.min(...vals) : 0);
          if (fn === 'MAX') return String(vals.length ? Math.max(...vals) : 0);
          return '0';
        });
        if (!replaced) break;
      }

      expr = expr.replace(/\b([A-Z]+)(\d+)\b/gi, (_cm, cl, rw) =>
        String(toNumberOrZero(evalCell(columnLettersToIndex(cl), Number.parseInt(rw, 10), nextStack)))
      );
      const val = evalSafeArithmetic(expr);
      const rounded = Number.isFinite(val) ? Math.round(val * 10000) / 10000 : 0;
      memo.set(key, rounded);
      return rounded;
    } catch (err) {
      const errCode = err?.message && err.message.startsWith('#') ? err.message : '#ERR!';
      memo.set(key, errCode);
      return errCode;
    }
  };

  const evaluatedRows = rawRows.map((row, rIdx) =>
    cols.map((_, cIdx) => evalCell(cIdx, rIdx + 2))
  );

  return {
    title: sheet.title || 'Spreadsheet',
    columns: cols,
    rows: rawRows,
    evaluatedRows,
  };
}

export function sheetToCsv(sheetInput = {}) {
  const evaluated = evaluateSheetFormulas(sheetInput);
  const allRows = [evaluated.columns, ...evaluated.evaluatedRows];
  return allRows.map(row => row.map(csvEscapeCell).join(',')).join('\n');
}

export function parseDashboardData(rawContent = '', fallbackTitle = 'Data Dashboard') {
  const title = String(fallbackTitle || 'Data Dashboard').trim() || 'Data Dashboard';
  const parsed = extractJsonObjectOrArray(rawContent);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return {
      title: String(parsed.title || title).trim() || title,
      subtitle: String(parsed.subtitle || '').trim(),
      kpis: (Array.isArray(parsed.kpis) ? parsed.kpis : []).map(k => ({
        label: String(k?.label || 'Metric').trim(),
        value: String(k?.value ?? '0').trim(),
        delta: String(k?.delta || '').trim(),
        tone: ['ok', 'warn', 'err'].includes(String(k?.tone || '').toLowerCase()) ? String(k.tone).toLowerCase() : '',
      })),
      charts: (Array.isArray(parsed.charts) ? parsed.charts : []).map(c => ({
        title: String(c?.title || 'Chart').trim(),
        type: String(c?.type || 'bar').toLowerCase() === 'line' ? 'line' : 'bar',
        unit: String(c?.unit || '').trim(),
        labels: Array.isArray(c?.labels) ? c.labels.map(l => String(l ?? '')) : [],
        values: Array.isArray(c?.values) ? c.values.map(v => Number(v) || 0) : [],
      })),
      insights: (Array.isArray(parsed.insights) ? parsed.insights : Array.isArray(parsed.notes) ? parsed.notes : [])
        .map(n => String(n ?? '').trim())
        .filter(Boolean),
    };
  }

  // Fallback synthesis from markdown tables or bullet lists
  const csv = extractMarkdownTableToCsv(rawContent);
  const kpis = [];
  const charts = [];
  if (csv) {
    const sheet = parseSheetData(csv, title);
    const ev = evaluateSheetFormulas(sheet);
    if (sheet.columns.length >= 2 && ev.evaluatedRows.length) {
      charts.push({
        title: `${sheet.columns[1] || 'Series'} by ${sheet.columns[0] || 'Category'}`,
        type: 'bar',
        unit: '',
        labels: ev.evaluatedRows.map(r => String(r[0] ?? '')),
        values: ev.evaluatedRows.map(r => Number(r[1]) || 0),
      });
      kpis.push(
        { label: 'Rows Analyzed', value: String(ev.evaluatedRows.length), delta: '', tone: 'ok' },
        { label: sheet.columns[1] || 'Series 1', value: String(ev.evaluatedRows[0]?.[1] ?? '—'), delta: '', tone: '' }
      );
    }
  }
  const insights = String(rawContent || '')
    .split('\n')
    .filter(l => /^[-*•]\s+/.test(l.trim()))
    .map(l => l.replace(/^[-*•]\s+/, '').trim())
    .slice(0, 6);

  return { title, subtitle: 'Visual Summary', kpis, charts, insights };
}

export function extractDeliverableBlocks(deliverable = {}) {
  const type = normalizeDeliverableType(deliverable?.type || 'markdown');
  const content = String(deliverable?.content || '');
  if (type === 'slides') {
    const deck = parseSlideDeck(content, deliverable?.title);
    return deck.slides.map((s, idx) => ({
      anchorId: `slide-${idx + 1}`,
      label: `Slide ${idx + 1}: ${s.title}`,
      text: `${s.title} — ${(s.bullets || []).slice(0, 3).join('; ')}`.slice(0, 220),
    }));
  }
  if (type === 'sheet') {
    const sheet = evaluateSheetFormulas(parseSheetData(content, deliverable?.title));
    return sheet.rows.map((r, idx) => ({
      anchorId: `row-${idx + 2}`,
      label: `Row ${idx + 2}: ${String(r[0] || 'Entry')}`,
      text: sheet.columns.map((c, ci) => `${c}: ${sheet.evaluatedRows[idx]?.[ci] ?? ''}`).join(' | ').slice(0, 220),
    }));
  }
  if (type === 'dashboard') {
    const dash = parseDashboardData(content, deliverable?.title);
    const out = [];
    dash.kpis.forEach((k, idx) => out.push({ anchorId: `kpi-${idx + 1}`, label: `KPI: ${k.label}`, text: `${k.label} = ${k.value} ${k.delta}`.trim() }));
    dash.charts.forEach((c, idx) => out.push({ anchorId: `chart-${idx + 1}`, label: `Chart: ${c.title}`, text: `${c.title} (${c.labels.slice(0, 4).join(', ')})` }));
    return out.length ? out : [{ anchorId: 'overview', label: 'Dashboard Overview', text: dash.title }];
  }

  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let curTitle = deliverable?.title || 'Section 1';
  let curLines = [];
  const flush = () => {
    const joined = curLines.join(' ').replace(/\s+/g, ' ').trim();
    if (joined) {
      blocks.push({
        anchorId: `sec-${blocks.length + 1}`,
        label: curTitle.slice(0, 64),
        text: joined.slice(0, 220),
      });
    }
    curLines = [];
  };
  for (const ln of lines) {
    const hm = ln.trim().match(/^#{1,4}\s+(.+)$/);
    if (hm) {
      flush();
      curTitle = hm[1].trim();
    } else if (ln.trim()) {
      curLines.push(ln.trim());
    }
  }
  flush();
  return blocks.length
    ? blocks.slice(0, 24)
    : [{ anchorId: 'full', label: String(deliverable?.title || 'Deliverable').slice(0, 64), text: content.slice(0, 220) }];
}

// ---------------------------------------------------------------------------
// Inline Targeted Deliverable Comments & Comment-Grounded Refinement
// ---------------------------------------------------------------------------

export function normalizeDeliverableComments(raw = []) {
  const arr = Array.isArray(raw) ? raw : [];
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const text = String(item.text || '').trim().slice(0, 600);
    if (!text) continue;
    const id = String(item.id || `cmt_${out.length + 1}`).trim().slice(0, 64);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      anchorId: String(item.anchorId || 'full').trim().slice(0, 64),
      anchorLabel: String(item.anchorLabel || 'General').trim().slice(0, 120),
      text,
      author: String(item.author || 'You').trim().slice(0, 48),
      resolved: Boolean(item.resolved),
      createdAt: String(item.createdAt || new Date().toISOString()),
    });
  }
  return out;
}

export function addDeliverableComment(list = [], { anchorId = 'full', anchorLabel = 'General', text = '', author = 'You', nowIso = '' } = {}) {
  const cleanText = String(text || '').trim().slice(0, 600);
  if (!cleanText) return { ok: false, error: 'Comment text cannot be empty.', comments: normalizeDeliverableComments(list) };
  const cur = normalizeDeliverableComments(list);
  const entry = {
    id: `cmt_${Date.now().toString(36)}_${cur.length + 1}`,
    anchorId: String(anchorId || 'full').trim().slice(0, 64),
    anchorLabel: String(anchorLabel || 'General').trim().slice(0, 120),
    text: cleanText,
    author: String(author || 'You').trim().slice(0, 48),
    resolved: false,
    createdAt: String(nowIso || new Date().toISOString()),
  };
  return { ok: true, entry, comments: [...cur, entry] };
}

export function toggleResolveDeliverableComment(list = [], commentId = '') {
  const id = String(commentId || '').trim();
  return normalizeDeliverableComments(list).map(c => (c.id === id ? { ...c, resolved: !c.resolved } : c));
}

export function deleteDeliverableComment(list = [], commentId = '') {
  const id = String(commentId || '').trim();
  return normalizeDeliverableComments(list).filter(c => c.id !== id);
}

export function buildCommentGroundedRefinePrompt({
  deliverable = null,
  comments = [],
  instruction = '',
  currentGroup = null,
} = {}) {
  const openComments = normalizeDeliverableComments(comments).filter(c => !c.resolved);
  const extraInst = String(instruction || '').trim();
  if (!openComments.length && !extraInst) {
    return { ok: false, error: 'Add at least one unresolved comment or refinement instruction.' };
  }
  const commentLines = openComments.map(
    (c, i) => `${i + 1}. [Target: ${c.anchorLabel} (${c.anchorId})] ${c.text}`
  );
  const combined = [
    openComments.length ? `Address each targeted review comment below in context:\n${commentLines.join('\n')}` : '',
    extraInst ? `Additional direction:\n${extraInst}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  return buildMakeRefinementPrompt({
    deliverable,
    instruction: combined,
    currentGroup,
  });
}

// ---------------------------------------------------------------------------
// Zero-Dependency Pure JS OOXML (.docx / .pptx / .xlsx) & ZIP Builder
// ---------------------------------------------------------------------------

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32Bytes(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function encodeUtf8(str = '') {
  return new TextEncoder().encode(String(str ?? ''));
}

function escapeXml(str = '') {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildZipArchive(entries = []) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const entry of Array.isArray(entries) ? entries : []) {
    const nameBytes = encodeUtf8(entry.name);
    const dataBytes = entry.data instanceof Uint8Array ? entry.data : encodeUtf8(entry.data || '');
    const crc = crc32Bytes(dataBytes);
    const size = dataBytes.length;

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true); // STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    localChunks.push(lh, dataBytes);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);

    centralChunks.push(ch);
    offset += lh.length + dataBytes.length;
  }

  const centralSize = centralChunks.reduce((a, b) => a + b.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const chunk of localChunks) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  for (const chunk of centralChunks) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  out.set(eocd, cursor);
  return out;
}

export function buildDocxBytes(deliverable = {}) {
  const title = String(deliverable?.title || 'Deliverable').trim() || 'Deliverable';
  const type = normalizeDeliverableType(deliverable?.type || 'markdown');
  let lines = [];
  if (type === 'slides') {
    const deck = parseSlideDeck(deliverable?.content || '', title);
    lines = deck.slides.flatMap((s, i) => [
      `Slide ${i + 1}: ${s.title}`,
      ...(s.bullets || []).map(b => `• ${b}`),
      ...(s.speakerNotes ? [`Notes: ${s.speakerNotes}`] : []),
    ]);
  } else if (type === 'sheet') {
    const ev = evaluateSheetFormulas(parseSheetData(deliverable?.content || '', title));
    lines = [
      ev.columns.join(' | '),
      ...ev.evaluatedRows.map(r => r.map(v => String(v ?? '')).join(' | ')),
    ];
  } else {
    lines = String(deliverable?.content || '')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map(l => l.trimEnd());
  }

  const paraXml = [
    `<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="36"/></w:rPr><w:t>${escapeXml(title)}</w:t></w:r></w:p>`,
    ...lines.map(line => {
      const clean = line.replace(/^#{1,4}\s+/, '').trim();
      const isHeading = /^#{1,4}\s+/.test(line.trim());
      if (!clean) return '<w:p/>';
      return isHeading
        ? `<w:p><w:r><w:rPr><w:b/><w:sz w:val="28"/></w:rPr><w:t xml:space="preserve">${escapeXml(clean)}</w:t></w:r></w:p>`
        : `<w:p><w:r><w:t xml:space="preserve">${escapeXml(clean)}</w:t></w:r></w:p>`;
    }),
  ].join('');

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paraXml}
    <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
  </w:body>
</w:document>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  return buildZipArchive([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: 'word/document.xml', data: documentXml },
  ]);
}

export function buildXlsxBytes(deliverable = {}) {
  const title = String(deliverable?.title || 'Workbook').trim() || 'Workbook';
  const sheet = parseSheetData(deliverable?.content || '', title);
  const evaluated = evaluateSheetFormulas(sheet);

  const rowXmls = [];
  // Row 1: column headers
  const headerCells = evaluated.columns
    .map((col, cIdx) => {
      const ref = `${columnIndexToLetters(cIdx)}1`;
      return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(String(col ?? ''))}</t></is></c>`;
    })
    .join('');
  rowXmls.push(`<row r="1">${headerCells}</row>`);

  // Row 2..N: data rows preserving formulas + cached numeric value
  evaluated.rows.forEach((row, rIdx) => {
    const rNum = rIdx + 2;
    const cellsXml = evaluated.columns
      .map((_, cIdx) => {
        const ref = `${columnIndexToLetters(cIdx)}${rNum}`;
        const raw = row[cIdx] ?? '';
        const evalVal = evaluated.evaluatedRows[rIdx]?.[cIdx] ?? raw;
        if (typeof raw === 'string' && raw.startsWith('=')) {
          const numVal = typeof evalVal === 'number' && Number.isFinite(evalVal) ? evalVal : 0;
          return `<c r="${ref}"><f>${escapeXml(raw.slice(1))}</f><v>${numVal}</v></c>`;
        }
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          return `<c r="${ref}"><v>${raw}</v></c>`;
        }
        const trimmedNum = typeof raw === 'string' && /^-?\d+(?:\.\d+)?$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
        if (Number.isFinite(trimmedNum)) {
          return `<c r="${ref}"><v>${trimmedNum}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(String(raw ?? ''))}</t></is></c>`;
      })
      .join('');
    rowXmls.push(`<row r="${rNum}">${cellsXml}</row>`);
  });

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowXmls.join('')}</sheetData>
</worksheet>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="${escapeXml(title.replace(/[\[\]:*?/\\]/g, '').slice(0, 31) || 'Sheet1')}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;

  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  return buildZipArchive([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'xl/workbook.xml', data: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', data: wbRels },
    { name: 'xl/worksheets/sheet1.xml', data: sheetXml },
  ]);
}

export function buildPptxBytes(deliverable = {}) {
  const deck = parseSlideDeck(deliverable?.content || '', deliverable?.title || 'Presentation');
  const slides = deck.slides.slice(0, 40);

  const slideIdsXml = [];
  const presRels = [
    '<Relationship Id="rIdMaster" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>',
  ];
  const contentTypeOverrides = [
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>',
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>',
    '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>',
  ];

  const entries = [];

  slides.forEach((sl, idx) => {
    const num = idx + 1;
    const rId = `rIdS${num}`;
    slideIdsXml.push(`<p:sldId id="${255 + num}" r:id="${rId}"/>`);
    presRels.push(`<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${num}.xml"/>`);
    contentTypeOverrides.push(`<Override PartName="/ppt/slides/slide${num}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);

    const bulletParas = (sl.bullets && sl.bullets.length ? sl.bullets : ['']).map(
      b => `<a:p><a:r><a:rPr lang="en-US" sz="2000"/><a:t>• ${escapeXml(b)}</a:t></a:r></a:p>`
    ).join('');
    const calloutPara = sl.callout
      ? `<a:p><a:r><a:rPr lang="en-US" b="1" sz="1800"/><a:t>Takeaway: ${escapeXml(sl.callout)}</a:t></a:r></a:p>`
      : '';

    const slideXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="457200" y="365125"/><a:ext cx="8229600" cy="914400"/></a:xfrm></p:spPr>
        <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" b="1" sz="3200"/><a:t>${escapeXml(sl.title || `Slide ${num}`)}</a:t></a:r></a:p></p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Content"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="457200" y="1371600"/><a:ext cx="8229600" cy="4800600"/></a:xfrm></p:spPr>
        <p:txBody><a:bodyPr/><a:lstStyle/>${bulletParas}${calloutPara}</p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`;

    const slideRel = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`;

    entries.push({ name: `ppt/slides/slide${num}.xml`, data: slideXml });
    entries.push({ name: `ppt/slides/_rels/slide${num}.xml.rels`, data: slideRel });
  });

  const presentationXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdMaster"/></p:sldMasterIdLst>
  <p:sldIdLst>${slideIdsXml.join('')}</p:sldIdLst>
  <p:sldSz cx="9144000" cy="6858000" type="screen4x3"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`;

  const slideLayoutXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="obj">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
</p:sldLayout>`;

  const slideLayoutRel = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`;

  const slideMasterXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>`;

  const slideMasterRel = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${contentTypeOverrides.join('\n  ')}
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`;

  return buildZipArchive([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'ppt/presentation.xml', data: presentationXml },
    { name: 'ppt/_rels/presentation.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels.join('')}</Relationships>` },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: slideMasterXml },
    { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: slideMasterRel },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: slideLayoutXml },
    { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: slideLayoutRel },
    ...entries,
  ]);
}



