import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAKE_FORMAT_STARTERS,
  MAKE_REFINE_PRESETS,
  buildMakeCreationPrompt,
  buildMakeDeliverablesCatalog,
  buildMakeRefinementPrompt,
  buildPrintableDeliverableHtml,
  classifyDeliverableCategory,
  computeDeliverableLineDiff,
  extractMarkdownTableToCsv,
  extractStreamingDeliverablePreview,
  filterMakeDeliverables,
  normalizeMakeAttachment,
  prepareNextDeliverableVersion,
  summarizeMakeDeliverableCounts,
} from '../web/lib/make-studio-core.mjs';

test('make-studio-core: classifies artifact and outbox categories accurately', () => {
  assert.equal(classifyDeliverableCategory({ type: 'html' }), 'html');
  assert.equal(classifyDeliverableCategory({ type: 'svg' }), 'html');
  assert.equal(classifyDeliverableCategory({ type: 'quiz' }), 'quiz');
  assert.equal(classifyDeliverableCategory({ type: 'python' }), 'code');
  assert.equal(classifyDeliverableCategory({ type: 'javascript' }), 'code');
  assert.equal(classifyDeliverableCategory({ type: 'markdown' }), 'docs');
  assert.equal(classifyDeliverableCategory({ type: 'table' }), 'docs');
  assert.equal(classifyDeliverableCategory({ origin: 'outbox', type: 'markdown' }), 'routine');
});

test('make-studio-core: builds versioned deliverables catalog across custom, outbox, and seed items', () => {
  const catalog = buildMakeDeliverablesCatalog({
    customArtifacts: [
      {
        id: 'art-v1',
        artifactKey: 'ratio-matrix',
        title: 'Ratio Traps Matrix',
        type: 'table',
        version: 1,
        content: '| Case | Trap |\n|---|---|\n| A | B |',
        sourceLabel: 'Quant Worker',
        createdAt: '2026-12-13',
      },
      {
        id: 'art-v2',
        artifactKey: 'ratio-matrix',
        title: 'Ratio Traps Matrix',
        type: 'table',
        version: 2,
        content: '| Case | Trap |\n|---|---|\n| A | Updated |',
        sourceLabel: 'Quant Worker',
        createdAt: '2026-12-14',
      },
      {
        id: 'art-viz',
        title: 'Compound Interest Visualizer',
        type: 'html',
        version: 1,
        content: '<div>Visualizer</div>',
      },
    ],
    outboxItems: [
      {
        id: 'ob-1',
        kind: 'routine',
        routineId: 'rtn-morning',
        title: 'Morning Study Brief',
        summary: '3 priority drills ready.',
        contentPreview: '1. Ratio drill\n2. RC inference',
        status: 'unread',
        createdAt: '2026-12-14T07:30:00Z',
      },
      {
        id: 'ob-dismissed',
        kind: 'routine',
        title: 'Old Brief',
        summary: 'Should not appear',
        status: 'dismissed',
      },
    ],
    seedArtifacts: [
      {
        id: 'seed-quiz',
        title: 'Quick Quant Quiz',
        type: 'quiz',
        version: 1,
        content: '{"title":"Quick Quant Quiz","questions":[]}',
      },
    ],
  });

  // Dismissed outbox item excluded; v1 & v2 grouped under ratio-matrix
  assert.equal(catalog.byId.has('outbox_ob-dismissed'), false);
  assert.equal(catalog.byId.has('outbox_ob-1'), true);
  assert.equal(catalog.groups.length, 4);

  const ratioGroup = catalog.groups.find(g => g.latest.artifactKey === 'ratio-matrix');
  assert.ok(ratioGroup);
  assert.equal(ratioGroup.versions.length, 2);
  assert.equal(ratioGroup.latest.id, 'art-v2');
  assert.equal(ratioGroup.latest.version, 2);

  const counts = summarizeMakeDeliverableCounts(catalog.groups);
  assert.deepEqual(counts, {
    all: 4,
    html: 1,
    docs: 1,
    quiz: 1,
    code: 0,
    routine: 1,
  });

  assert.equal(filterMakeDeliverables(catalog.groups, { category: 'html' }).length, 1);
  assert.equal(filterMakeDeliverables(catalog.groups, { category: 'routine' }).length, 1);
  assert.equal(filterMakeDeliverables(catalog.groups, { query: 'visualizer' }).length, 1);
  assert.equal(filterMakeDeliverables(catalog.groups, { query: 'morning study' }).length, 1);
});

test('make-studio-core: validates and formats inline creation prompt', () => {
  const empty = buildMakeCreationPrompt({ prompt: '   ' });
  assert.equal(empty.ok, false);
  assert.match(empty.error, /describe/i);

  const htmlReq = buildMakeCreationPrompt({
    prompt: 'Build an interactive percentage change slider tool',
    format: 'html',
    title: 'Pct Change Lab',
    topicScope: 'Percentages',
  });
  assert.equal(htmlReq.ok, true);
  assert.equal(htmlReq.format, 'html');
  assert.equal(htmlReq.title, 'Pct Change Lab');
  assert.match(htmlReq.userText, /<kb-artifact title="Pct Change Lab" type="html">/);
  assert.match(htmlReq.userText, /Percentages/);

  assert.ok(MAKE_FORMAT_STARTERS.length >= 4);
});

test('make-studio-core: keeps Seed and Outbox v1 -> v2 -> v3 version lineage intact on edits', () => {
  const seed = {
    id: 'seed-mastery-quant',
    title: 'Quant — L1 Cheat-Sheet',
    type: 'markdown',
    version: 1,
    content: '# Formulas\n- A = P(1 + r)^t',
  };
  const outbox = {
    id: 'ob-daily',
    kind: 'routine',
    routineId: 'rtn-1',
    title: 'Morning Plan',
    contentPreview: 'Drill 1: Ratio',
    status: 'unread',
  };

  const cat1 = buildMakeDeliverablesCatalog({ seedArtifacts: [seed], outboxItems: [outbox] });
  const seedGroup1 = cat1.groups.find(g => g.latest.id === 'seed-mastery-quant');
  const obGroup1 = cat1.groups.find(g => g.latest.id === 'outbox_ob-daily');

  const editSeedV2 = prepareNextDeliverableVersion({
    currentItem: seedGroup1.latest,
    currentGroup: seedGroup1,
    nextContent: '# Formulas\n- A = P(1 + r)^t\n- CI - SI (2yr) = P(r/100)^2',
    newId: 'custom-seed-v2',
    createdAt: '2026-12-14',
  });
  assert.equal(editSeedV2.ok, true);
  assert.equal(editSeedV2.entry.version, 2);
  assert.equal(editSeedV2.entry.parentGroupId, 'seed-mastery-quant');

  const editObV2 = prepareNextDeliverableVersion({
    currentItem: obGroup1.latest,
    currentGroup: obGroup1,
    nextContent: 'Drill 1: Ratio\nDrill 2: Caselet DI',
    newId: 'custom-ob-v2',
    createdAt: '2026-12-14',
  });
  assert.equal(editObV2.ok, true);
  assert.equal(editObV2.entry.version, 2);
  assert.equal(editObV2.entry.parentGroupId, 'outbox_ob-daily');

  const cat2 = buildMakeDeliverablesCatalog({
    customArtifacts: [editSeedV2.entry, editObV2.entry],
    seedArtifacts: [seed],
    outboxItems: [outbox],
  });
  assert.equal(cat2.groups.length, 2);
  const seedGroup2 = cat2.groups.find(g => g.latest.id === 'custom-seed-v2');
  const obGroup2 = cat2.groups.find(g => g.latest.id === 'custom-ob-v2');
  assert.deepEqual(seedGroup2.versions.map(v => v.id), ['seed-mastery-quant', 'custom-seed-v2']);
  assert.deepEqual(obGroup2.versions.map(v => v.id), ['outbox_ob-daily', 'custom-ob-v2']);

  // Third edit builds cleanly on v2 -> v3 in the same group
  const editSeedV3 = prepareNextDeliverableVersion({
    currentItem: seedGroup2.latest,
    currentGroup: seedGroup2,
    nextContent: '# Formulas\n- Updated v3',
    newId: 'custom-seed-v3',
  });
  assert.equal(editSeedV3.entry.version, 3);
  assert.equal(editSeedV3.entry.parentGroupId, 'seed-mastery-quant');
});

test('make-studio-core: builds in-place refinement and cross-format conversion prompts', () => {
  assert.ok(MAKE_REFINE_PRESETS.length >= 4);

  const missing = buildMakeRefinementPrompt({ deliverable: null, instruction: 'Shorten' });
  assert.equal(missing.ok, false);

  const base = {
    id: 'art-1',
    artifactKey: 'rbi-policy',
    title: 'RBI Monetary Tools',
    type: 'markdown',
    version: 1,
    content: '# Repo & Reverse Repo\nUsed to manage liquidity.',
  };

  const sameFormat = buildMakeRefinementPrompt({
    deliverable: base,
    instruction: 'Add 2 Mains examples',
    currentGroup: { versions: [base] },
  });
  assert.equal(sameFormat.ok, true);
  assert.equal(sameFormat.isFormatConversion, false);
  assert.equal(sameFormat.lineage.artifactKey, 'rbi-policy');
  assert.equal(sameFormat.lineage.version, 2);
  assert.match(sameFormat.userText, /key="rbi-policy"/);
  assert.match(sameFormat.userText, /version="2"/);

  const toHtml = buildMakeRefinementPrompt({
    deliverable: base,
    instruction: 'Make interactive sliders',
    targetFormat: 'html',
    currentGroup: { versions: [base] },
  });
  assert.equal(toHtml.ok, true);
  assert.equal(toHtml.isFormatConversion, true);
  assert.equal(toHtml.format, 'html');
  assert.equal(toHtml.title, 'RBI Monetary Tools (Interactive HTML)');
  assert.equal(toHtml.lineage.version, 1);
  assert.match(toHtml.userText, /type="html"/);
});

test('make-studio-core: computes LCS line diffs accurately', () => {
  const same = computeDeliverableLineDiff('a\nb', 'a\nb');
  assert.equal(same.addedCount, 0);
  assert.equal(same.removedCount, 0);
  assert.equal(same.unchangedCount, 2);

  const diff = computeDeliverableLineDiff(
    'line 1\nold line\nline 3\nline 4',
    'line 1\nnew line A\nnew line B\nline 3\nline 4'
  );
  assert.equal(diff.removedCount, 1);
  assert.equal(diff.addedCount, 2);
  assert.equal(diff.unchangedCount, 3);
  assert.deepEqual(
    diff.lines.map(l => `${l.kind}:${l.text}`),
    ['ctx:line 1', 'del:old line', 'add:new line A', 'add:new line B', 'ctx:line 3', 'ctx:line 4']
  );
});

test('make-studio-core: extracts Markdown pipe tables to RFC-4180 CSV and builds printable HTML', () => {
  assert.equal(extractMarkdownTableToCsv('# Heading\nNo table here.'), '');

  const md = [
    '# RBI Policy Matrix',
    '',
    '| Tool | Rate, 2026 | Note |',
    '| :--- | :---: | ---: |',
    '| Repo Rate | 6.25% | "Policy benchmark" |',
    '| SDF | 6.00% | Uncollateralized |',
  ].join('\n');
  const csv = extractMarkdownTableToCsv(md);
  assert.equal(
    csv,
    'Tool,"Rate, 2026",Note\nRepo Rate,6.25%,"""Policy benchmark"""\nSDF,6.00%,Uncollateralized'
  );

  const html = buildPrintableDeliverableHtml(
    { title: 'RBI <Policy>', type: 'table', version: 2, sourceLabel: 'Make Studio', createdAt: '2026-12-14' },
    '<table><tr><th>Tool</th></tr><tr><td>Repo</td></tr></table>'
  );
  assert.match(html, /<title>RBI &lt;Policy&gt;<\/title>/);
  assert.match(html, /TABLE · v2 · Make Studio · 2026-12-14/);
  assert.match(html, /<table><tr><th>Tool<\/th><\/tr>/);
});

test('make-studio-core: normalizes reference attachments and includes them in creation prompts', () => {
  const att = normalizeMakeAttachment('syllabus/../rbi notes?.md', 'Repo = 6.25%\r\nSDF = 6.00%', 500);
  assert.equal(att.name, 'syllabus_.._rbi notes_.md');
  assert.equal(att.truncated, false);
  assert.equal(att.text, 'Repo = 6.25%\nSDF = 6.00%');

  const prompt = buildMakeCreationPrompt({
    prompt: 'Turn these notes into a table',
    format: 'table',
    attachments: [att],
  });
  assert.equal(prompt.ok, true);
  assert.equal(prompt.attachmentCount, 1);
  assert.match(prompt.userText, /Attached reference files:/);
  assert.match(prompt.userText, /Repo = 6\.25%/);
});

test('make-studio-core: extracts partial and closed streaming deliverable previews cleanly', () => {
  const preArtifact = extractStreamingDeliverablePreview(
    '<kb-memory>note</kb-memory>Analyzing notes...\nDrafting matrix...',
    'RBI Policy Matrix',
    'table'
  );
  assert.equal(preArtifact.isArtifactOpen, false);
  assert.equal(preArtifact.type, 'table');
  assert.equal(preArtifact.title, 'RBI Policy Matrix');
  assert.match(preArtifact.content, /Analyzing notes/);
  assert.doesNotMatch(preArtifact.content, /<kb-memory>/);

  const openStream = extractStreamingDeliverablePreview(
    'Thinking...\n<kb-artifact title="CI Calculator" type="html">\n<div><h1>CI</h1>\n<input type="range"',
    'Fallback',
    'auto'
  );
  assert.equal(openStream.isArtifactOpen, true);
  assert.equal(openStream.isClosed, false);
  assert.equal(openStream.title, 'CI Calculator');
  assert.equal(openStream.type, 'html');
  assert.equal(openStream.lineCount, 2);
  assert.match(openStream.content, /^<div><h1>CI<\/h1>/);

  const closedFence = extractStreamingDeliverablePreview(
    'Done.\n```artifact title="Quick Quiz" type="quiz"\n{"title":"Q1","questions":[]}\n```',
    'Fallback',
    'auto'
  );
  assert.equal(closedFence.isArtifactOpen, true);
  assert.equal(closedFence.isClosed, true);
  assert.equal(closedFence.title, 'Quick Quiz');
  assert.equal(closedFence.type, 'quiz');
});


