import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAKE_FORMAT_STARTERS,
  MAKE_REFINE_PRESETS,
  addDeliverableComment,
  buildCommentGroundedRefinePrompt,
  buildDocxBytes,
  buildMakeCreationPrompt,
  buildMakeDeliverablesCatalog,
  buildMakeRefinementPrompt,
  buildPptxBytes,
  buildPrintableDeliverableHtml,
  buildXlsxBytes,
  classifyDeliverableCategory,
  computeDeliverableLineDiff,
  deleteDeliverableComment,
  evaluateSheetFormulas,
  extractDeliverableBlocks,
  extractMarkdownTableToCsv,
  extractStreamingDeliverablePreview,
  filterMakeDeliverables,
  normalizeMakeAttachment,
  parseDashboardData,
  parseSheetData,
  parseSlideDeck,
  prepareNextDeliverableVersion,
  serializeSlideDeck,
  sheetToCsv,
  summarizeMakeDeliverableCounts,
  toggleResolveDeliverableComment,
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

test('make-studio-core: parses and serializes slide decks cleanly', () => {
  const mdDeck = parseSlideDeck('# Executive Brief\n- Bullet 1\n> Callout: High ROI\n---\n## Roadmap\n- Phase 1\n> Speaker: Emphasize Q1', 'Fallback Deck');
  assert.equal(mdDeck.slides.length, 2);
  assert.equal(mdDeck.slides[0].title, 'Executive Brief');
  assert.equal(mdDeck.slides[0].callout, 'Callout: High ROI');
  assert.equal(mdDeck.slides[1].speakerNotes, 'Emphasize Q1');

  const jsonStr = serializeSlideDeck(mdDeck);
  const roundTripped = parseSlideDeck(jsonStr, 'Ignored');
  assert.equal(roundTripped.slides.length, 2);
  assert.equal(roundTripped.slides[1].title, 'Roadmap');
});

test('make-studio-core: parses sheets, evaluates live formulas including #DIV/0!, and exports CSV', () => {
  const sheet = parseSheetData(JSON.stringify({
    title: 'Quarterly Revenue',
    columns: ['Line Item', 'Q1', 'Q2', 'Total', 'Ratio'],
    rows: [
      ['Core', 100, 150, '=SUM(B2:C2)', '=C2/0'],
      ['Expansion', 50, 70, '=SUM(B3:C3)', '=AVG(B2:C3)'],
      ['Grand Total', '=SUM(B2:B3)', '=SUM(C2:C3)', '=SUM(D2:D3)', '=MAX(B2:C3)'],
    ],
  }));

  const ev = evaluateSheetFormulas(sheet);
  assert.equal(ev.evaluatedRows[0][3], 250);
  assert.equal(ev.evaluatedRows[0][4], '#DIV/0!');
  assert.equal(ev.evaluatedRows[1][3], 120);
  assert.equal(ev.evaluatedRows[1][4], 92.5);
  assert.equal(ev.evaluatedRows[2][3], 370);
  assert.equal(ev.evaluatedRows[2][4], 150);

  // Recalculate after editing a cell
  sheet.rows[0][1] = 200;
  const ev2 = evaluateSheetFormulas(sheet);
  assert.equal(ev2.evaluatedRows[0][3], 350);
  assert.equal(ev2.evaluatedRows[2][3], 470);

  const csv = sheetToCsv(sheet);
  assert.match(csv, /^Line Item,Q1,Q2,Total,Ratio/);
  assert.match(csv, /Core,200,150,350,#DIV\/0!/);
});

test('make-studio-core: parses structured dashboards and synthesizes markdown table fallback', () => {
  const structured = parseDashboardData(JSON.stringify({
    title: 'Pipeline Health',
    subtitle: 'Q4 Snapshot',
    kpis: [{ label: 'Conversion', value: '34%', delta: '+4%', tone: 'ok' }],
    charts: [{ title: 'Monthly Revenue', type: 'line', labels: ['Jan', 'Feb'], values: [12, 18] }],
    insights: ['Growth led by inbound signups.'],
  }));
  assert.equal(structured.title, 'Pipeline Health');
  assert.equal(structured.kpis[0].tone, 'ok');
  assert.equal(structured.charts[0].type, 'line');
  assert.equal(structured.insights[0], 'Growth led by inbound signups.');

  const mdFallback = parseDashboardData('| Segment | Value |\n|---|---|\n| Enterprise | 82 |\n| SMB | 45 |\n\n- Strong enterprise retention', 'Fallback');
  assert.equal(mdFallback.charts.length, 1);
  assert.deepEqual(mdFallback.charts[0].labels, ['Enterprise', 'SMB']);
  assert.deepEqual(mdFallback.charts[0].values, [82, 45]);
  assert.deepEqual(mdFallback.insights, ['Strong enterprise retention']);
});

test('make-studio-core: extracts comment blocks, manages comment lifecycle, and builds grounded refine prompts', () => {
  const deliv = {
    id: 'del-1',
    artifactKey: 'q4-memo',
    title: 'Q4 Launch Memo',
    type: 'markdown',
    version: 1,
    content: '# Executive Summary\nInitial summary text.\n\n## Risks\nTimeline sensitivity.',
  };
  const blocks = extractDeliverableBlocks(deliv);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].anchorId, 'sec-1');
  assert.equal(blocks[1].anchorId, 'sec-2');

  const added1 = addDeliverableComment([], {
    anchorId: blocks[1].anchorId,
    anchorLabel: blocks[1].label,
    text: 'Quantify buffer days here.',
    nowIso: '2026-12-14T10:00:00Z',
  });
  assert.equal(added1.ok, true);
  assert.equal(added1.comments.length, 1);

  const added2 = addDeliverableComment(added1.comments, {
    anchorId: blocks[0].anchorId,
    anchorLabel: blocks[0].label,
    text: 'Add headline metric.',
  });
  assert.equal(added2.comments.length, 2);

  // Resolve comment 1 -> only comment 2 should feed into prompt
  const afterResolve = toggleResolveDeliverableComment(added2.comments, added1.entry.id);
  const refine = buildCommentGroundedRefinePrompt({
    deliverable: deliv,
    comments: afterResolve,
    currentGroup: { versions: [deliv] },
  });
  assert.equal(refine.ok, true);
  assert.match(refine.userText, /\[Target: Executive Summary \(sec-1\)\] Add headline metric\./);
  assert.doesNotMatch(refine.userText, /Quantify buffer days/);

  const afterDel = deleteDeliverableComment(afterResolve, added1.entry.id);
  assert.equal(afterDel.length, 1);
});

test('make-studio-core: builds valid OOXML ZIP headers and XML payloads for .docx, .xlsx, and .pptx', () => {
  const decoder = new TextDecoder('utf-8');
  const assertZipAndPayload = (bytes, expectedPathSnippet) => {
    assert.ok(bytes instanceof Uint8Array);
    // ZIP local file header signature PK\x03\x04
    assert.deepEqual(Array.from(bytes.slice(0, 4)), [0x50, 0x4b, 0x03, 0x04]);
    const text = decoder.decode(bytes);
    assert.ok(text.includes(expectedPathSnippet), `Expected ${expectedPathSnippet} inside archive`);
    assert.ok(text.includes('[Content_Types].xml'));
  };

  const docx = buildDocxBytes({ title: 'Brief', type: 'markdown', content: '# Goals\nLaunch cleanly' });
  assertZipAndPayload(docx, 'word/document.xml');
  assert.ok(decoder.decode(docx).includes('Launch cleanly'));

  const xlsx = buildXlsxBytes({
    title: 'Budget',
    type: 'sheet',
    content: JSON.stringify({ columns: ['Item', 'Cost'], rows: [['Server', 40], ['Total', '=SUM(B2:B2)']] }),
  });
  assertZipAndPayload(xlsx, 'xl/worksheets/sheet1.xml');
  assert.ok(decoder.decode(xlsx).includes('<f>SUM(B2:B2)</f>'));

  const pptx = buildPptxBytes({
    title: 'Deck',
    type: 'slides',
    content: JSON.stringify({ title: 'Deck', slides: [{ title: 'Slide One', bullets: ['Point A'] }] }),
  });
  assertZipAndPayload(pptx, 'ppt/slides/slide1.xml');
  assert.ok(decoder.decode(pptx).includes('Slide One'));
});

test('make-studio-core: evaluateSheetFormulas parses currency, commas, and accounting parens consistently', () => {
  const ev = evaluateSheetFormulas({
    title: 'Formatted',
    columns: ['Item', 'Amount'],
    rows: [
      ['Q1', '$1,250'],
      ['Q2', '₹5,000'],
      ['Adj', '(250)'],
      ['Total', '=SUM(B2:B4)'],
      ['Direct', '=B2+B3+B4'],
      ['Avg', '=AVG(B2:B4)'],
    ],
  });
  assert.equal(ev.evaluatedRows[3][1], 6000);
  assert.equal(ev.evaluatedRows[4][1], 6000);
  assert.equal(ev.evaluatedRows[5][1], 2000);
});

test('Phase 10 TRL-3 P2: enforces #LIMIT! on oversized ranges, filters non-object JSON slides, and parses negated parens & metric units', () => {
  const hugeRange = evaluateSheetFormulas({
    title: 'Big Range',
    columns: ['Label', 'Formula'],
    rows: [['Sum', '=SUM(A3:Z5000)']],
  });
  assert.equal(hugeRange.evaluatedRows[0][1], '#LIMIT!');

  const badSlides = parseSlideDeck('[null, 123, "raw"]', 'Fallback Slide');
  assert.equal(badSlides.slides.length, 1);
  assert.equal(badSlides.slides[0].title, 'Fallback Slide');

  const dash = parseDashboardData(
    '| Metric | Value |\n|---|---|\n| Drawdown | -(1,250) |\n| Spread | 12.5 bps |\n| Multiple | 3.2x |',
    'Metrics'
  );
  assert.deepEqual(dash.charts[0].values, [-1250, 12.5, 3.2]);
});





