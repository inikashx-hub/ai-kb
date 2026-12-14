/**
 * Pure Make Studio domain helpers: deliverable normalization, catalog aggregation,
 * category classification, search filtering, format starters, and creation prompt formatting.
 * Shared across Node tests and browser ES modules.
 */

export const MAKE_DELIVERABLE_CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'html', label: 'HTML & Visuals' },
  { id: 'docs', label: 'Docs & Tables' },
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
      'Create a concise, exam-ready structured study brief covering core rules, edge cases, and common SBI PO traps.',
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
      'Generate a 5-question timed Mains-level quiz with realistic traps, hints, and step-by-step explanations.',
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
  if (t === 'html' || t === 'svg' || t === 'quiz' || t === 'python' || t === 'javascript' || t === 'table' || t === 'markdown') {
    return t;
  }
  if (t === 'js') return 'javascript';
  if (t === 'py') return 'python';
  if (t === 'md' || t === 'brief' || t === 'doc') return 'markdown';
  return 'markdown';
}

export function classifyDeliverableCategory(item = {}) {
  if (item.origin === 'outbox' && !item.typeOverride) {
    return 'routine';
  }
  const type = normalizeDeliverableType(item.type || item.format || '');
  if (type === 'html' || type === 'svg') return 'html';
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
    }
  } else {
    lines.push(
      'Return the primary deliverable wrapped inside a <kb-artifact title="..." type="markdown|table|html|quiz|python|javascript">...</kb-artifact> block using the most effective format for the goal.'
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
    instruction: 'Tighten wording by ~30%, remove filler, and highlight core formulas, edge cases, and exam traps cleanly.',
  },
  {
    id: 'examples',
    label: 'Add Worked Examples',
    targetFormat: '',
    instruction: 'Add 2 realistic SBI PO Mains worked examples with step-by-step calculations and common trap warnings.',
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
    instruction: 'Convert the concepts in this deliverable into a 5-question timed Mains-level practice quiz JSON.',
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


