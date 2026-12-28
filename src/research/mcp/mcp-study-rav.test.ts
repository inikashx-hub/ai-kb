import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_STUDY_RAV_VISUAL_OVERRIDES,
  STUDY_RAV_MAX_REVISIONS,
  buildRavVlmCriticPrompt,
  detectDomBoundingBoxOverlaps,
  evaluateStudyRavChecklist,
  parseRavVlmCriticResponse,
  planStudyRavRevisionPatch,
  summarizeStudyRavReport,
  type StudyRavStageCapture,
} from './mcp-study-rav.js';
import {
  MCP_APP_HTML_MIME,
  createStudyArtifactStore,
  renderStudyArtifactHtml,
} from './mcp-study-ui-bridge.js';
import { createMcpRegistry } from '../../../server-mcp.mjs';

function makeCleanCaptures(): StudyRavStageCapture[] {
  const diag = {
    viewportWidth: 900,
    viewportHeight: 760,
    scrollWidth: 900,
    overflowPx: 0,
    clippedElements: [],
    overlappingPairs: [],
    consoleErrors: [],
    interactiveCount: 12,
    renderedLedgerCount: 4,
    svgNodeCount: 4,
    svgLabelCount: 8,
  };
  const now = new Date().toISOString();
  return [
    {
      stage: 'initial',
      label: 'Before Interaction',
      activeView: 'map',
      summaryText: '4 concept nodes visible',
      stateChanged: false,
      domDiagnostics: diag,
      capturedAt: now,
    },
    {
      stage: 'during',
      label: 'During Interaction',
      activeView: 'timeline',
      summaryText: 'Trace scrubbed to step 2',
      stateChanged: true,
      domDiagnostics: diag,
      capturedAt: now,
    },
    {
      stage: 'after',
      label: 'After Interaction',
      activeView: 'quiz',
      summaryText: 'Quiz card active',
      stateChanged: true,
      domDiagnostics: diag,
      capturedAt: now,
    },
  ];
}

test('detectDomBoundingBoxOverlaps catches colliding peer SVG nodes and ignores subpixel/parent tolerance', () => {
  const overlaps = detectDomBoundingBoxOverlaps([
    { id: 'c1', kind: 'svg_node', label: 'Node A', x: 10, y: 20, width: 120, height: 48 },
    { id: 'c1::label', kind: 'svg_label', label: 'A', x: 20, y: 30, width: 80, height: 18 },
    { id: 'c2', kind: 'svg_node', label: 'Node B', x: 110, y: 26, width: 120, height: 48 },
    { id: 'c3', kind: 'svg_node', label: 'Node C', x: 229.5, y: 26, width: 100, height: 48 },
  ]);
  assert.equal(overlaps.length, 1);
  assert.equal(overlaps[0].a, 'c1');
  assert.equal(overlaps[0].b, 'c2');
  assert.equal(overlaps[0].overlapWidth, 20);
  assert.equal(overlaps[0].overlapHeight, 42);
});

test('evaluateStudyRavChecklist scores 5/5 cleanly and detects overflow, dead interaction, and VLM findings', () => {
  const captures = makeCleanCaptures();
  const cleanResult = evaluateStudyRavChecklist({
    artifactTitle: 'Clean Artifact',
    conceptCount: 4,
    hasTrace: true,
    hasQuestion: true,
    hasPedagogyPlan: true,
    visualOverrides: DEFAULT_STUDY_RAV_VISUAL_OVERRIDES,
    symbolConsistency: { ok: true, coveragePct: 100, issues: [] },
    captures,
  });
  assert.equal(cleanResult.passed, true);
  assert.equal(cleanResult.overallScore, 100);
  assert.equal(cleanResult.defects.length, 0);
  assert.equal(cleanResult.checklist.filter(c => c.passed).length, 5);

  const flawedCaptures = makeCleanCaptures();
  flawedCaptures[0] = {
    ...flawedCaptures[0],
    domDiagnostics: {
      ...flawedCaptures[0].domDiagnostics,
      scrollWidth: 978,
      overflowPx: 78,
      overlappingPairs: [
        { a: 'c1', b: 'c2', aLabel: 'Alpha', bLabel: 'Beta', overlapWidth: 18, overlapHeight: 24 },
      ],
    },
  };
  flawedCaptures[1] = { ...flawedCaptures[1], stateChanged: false };
  flawedCaptures[2] = { ...flawedCaptures[2], stateChanged: false };

  const failedResult = evaluateStudyRavChecklist({
    artifactTitle: 'Crowded Artifact',
    conceptCount: 6,
    hasTrace: true,
    hasQuestion: true,
    hasPedagogyPlan: true,
    visualOverrides: { ...DEFAULT_STUDY_RAV_VISUAL_OVERRIDES, svgHeight: 120 },
    symbolConsistency: {
      ok: false,
      coveragePct: 75,
      issues: [{ code: 'drift', severity: 'error', message: 'Mismatch hex' }],
    },
    captures: flawedCaptures,
    vlmReview: {
      used: true,
      model: 'gemini-helium',
      verdict: 'revise',
      visualScore: 60,
      summary: 'Labels intersect edge.',
      findings: [
        {
          checklistId: 'layout_clarity',
          severity: 'high',
          issue: 'SVG nodes overlap right label border.',
          fixSuggestion: 'Increase nodeGapScale and enable wrapTextCss.',
        },
      ],
    },
  });

  assert.equal(failedResult.passed, false);
  assert.equal(failedResult.source, 'vlm_hybrid');
  const codes = failedResult.defects.map(d => d.code);
  assert.ok(codes.includes('overflow_detected'));
  assert.ok(codes.includes('overlap_detected'));
  assert.ok(codes.includes('svg_crowding'));
  assert.ok(codes.includes('symbol_ledger_drift'));
  assert.ok(codes.includes('dead_interaction'));
  assert.ok(codes.includes('vlm_flagged_issue'));
});

test('planStudyRavRevisionPatch escalates overrides safely up to attempt 2 and skips when zero defects', () => {
  const noop = planStudyRavRevisionPatch({
    attempt: 1,
    currentOverrides: DEFAULT_STUDY_RAV_VISUAL_OVERRIDES,
    defects: [],
    conceptCount: 4,
  });
  assert.equal(noop.shouldRevise, false);

  const patch1 = planStudyRavRevisionPatch({
    attempt: 1,
    currentOverrides: DEFAULT_STUDY_RAV_VISUAL_OVERRIDES,
    defects: [
      {
        code: 'svg_crowding',
        severity: 'medium',
        stage: 'initial',
        message: 'Crowded graph',
        repairHint: 'Expand svgHeight',
      },
      {
        code: 'symbol_ledger_drift',
        severity: 'high',
        stage: 'initial',
        message: 'Color drift',
        repairHint: 'Rehydrate ledger',
      },
    ],
    conceptCount: 6,
  });
  assert.equal(patch1.shouldRevise, true);
  assert.equal(patch1.repairLedger, true);
  assert.equal(patch1.nextOverrides.svgHeight, 204);
  assert.equal(patch1.nextOverrides.compactLabels, true);
  assert.equal(patch1.nextOverrides.wrapTextCss, true);
  assert.ok(patch1.nextOverrides.nodeGapScale >= 1.35);

  const patch2 = planStudyRavRevisionPatch({
    attempt: 2,
    currentOverrides: patch1.nextOverrides,
    defects: [
      {
        code: 'overlap_detected',
        severity: 'high',
        stage: 'initial',
        message: 'Remaining overlap',
        repairHint: 'Increase spacing further',
      },
    ],
    conceptCount: 6,
  });
  assert.equal(patch2.shouldRevise, true);
  assert.equal(patch2.nextOverrides.svgHeight, 232);
  assert.equal(patch2.nextOverrides.nodeGapScale, 1.65);
});

test('buildRavVlmCriticPrompt & parseRavVlmCriticResponse handle fenced JSON and malformed fallback cleanly', () => {
  const prompt = buildRavVlmCriticPrompt(
    {
      uri: 'ui://study/seed-di-ratios',
      title: 'DI Ratio Bridge',
      topic: 'Data Interpretation',
      conceptCount: 4,
      ledgerSymbols: ['R', 'Delta', 'mu', 'S'],
    },
    makeCleanCaptures()
  );
  assert.ok(prompt.includes('ui://study/seed-di-ratios'));
  assert.ok(prompt.includes('symbol_ledger_match'));

  const valid = parseRavVlmCriticResponse(
    '```json\n{"verdict":"revise","visualScore":74,"summary":"Mild overlap on x-axis.","findings":[{"checklistId":"layout_clarity","severity":"medium","issue":"Tick clipped","fixSuggestion":"Enable compactLabels"}]}\n```'
  );
  assert.equal(valid.used, true);
  assert.equal(valid.verdict, 'revise');
  assert.equal(valid.visualScore, 74);
  assert.equal(valid.findings.length, 1);

  const malformed = parseRavVlmCriticResponse('not valid json output');
  assert.equal(malformed.used, false);
  assert.equal(malformed.verdict, 'pass');
});

test('renderStudyArtifactHtml honors visualOverrides CSS class and SVG dimensions', () => {
  const store = createStudyArtifactStore();
  const base = store.getArtifact('seed-di-ratios');
  assert.ok(base);
  store.applyRavRevision('seed-di-ratios', {
    attempt: 1,
    rationale: 'Expand SVG canvas & wrap text',
    visualOverrides: {
      svgHeight: 204,
      chartHeight: 112,
      nodeGapScale: 1.4,
      compactLabels: true,
      wrapTextCss: true,
    },
  });
  const updated = store.getArtifact('seed-di-ratios');
  assert.ok(updated);
  const html = renderStudyArtifactHtml(updated);
  assert.ok(html.includes('data-rav-svg-h="204"'));
  assert.ok(html.includes('data-rav-wrap="1"'));
  assert.ok(html.includes('<body class="rav-wrap">'));
  assert.ok(html.includes('viewBox="0 0 560 204"'));
});

test('StudyArtifactStore.verifyArtifactStatic self-corrects svg_crowding, overflow, and ledger_drift within max 2 revisions', () => {
  const store = createStudyArtifactStore();

  for (const defect of ['svg_crowding', 'overflow', 'ledger_drift'] as const) {
    const created = store.createArtifact({
      title: `Defect Lab ${defect}`,
      subject: 'Quant',
      topic: 'Self Correction',
    });
    const before = store.getArtifact(created.resourceUri)!;
    const beforeSvgH = before.visualOverrides?.svgHeight;
    const beforeWrap = before.visualOverrides?.wrapTextCss;
    const beforeVersion = before.version;
    const report = store.verifyArtifactStatic(created.resourceUri, {
      simulateDefect: defect,
    });
    assert.equal(report.ok, true);
    assert.equal(report.passed, true, `Expected ${defect} to self-correct cleanly`);
    assert.ok(report.revisionCount >= 1 && report.revisionCount <= STUDY_RAV_MAX_REVISIONS);
    assert.equal(report.captures.length, 3);
    assert.equal(report.domSummary.maxOverflowPx, 0);
    assert.equal(report.domSummary.overlapCount, 0);
    assert.ok(report.artifact?.ravSummary?.verified);
    const after = store.getArtifact(created.resourceUri)!;
    assert.equal(after.version, beforeVersion, `simulateDefect="${defect}" must not bump live store version`);
    assert.equal(after.visualOverrides?.svgHeight, beforeSvgH, `simulateDefect="${defect}" must not leak svgHeight`);
    assert.equal(after.visualOverrides?.wrapTextCss, beforeWrap, `simulateDefect="${defect}" must not leak wrapTextCss`);
    const compact = summarizeStudyRavReport(report);
    assert.equal(compact.revisionCount, report.revisionCount);
  }
});

test('Built-in MCP tool verify_study_artifact returns valid _meta, ravReport, and updated HTML resource', async () => {
  const reg = createMcpRegistry({});
  try {
    const result = await reg.executeTool('study-actions', 'verify_study_artifact', {
      artifactId: 'seed-di-ratios',
      simulateDefect: 'svg_crowding',
    });
    assert.ok(!result.isError);
    assert.equal(result._meta?.ui?.resourceUri, 'ui://study/seed-di-ratios');
    assert.equal(result._meta?.ui?.mimeType, MCP_APP_HTML_MIME);
    assert.equal(result.ravReport?.passed, true);
    assert.ok((result.ravReport?.revisionCount || 0) >= 1);
    const resBlock = Array.isArray(result.content)
      ? result.content.find((c: { type?: string }) => c.type === 'resource')
      : null;
    const html = String(resBlock?.resource?.text || '');
    assert.ok(html.includes('id="innerSandboxFrame"'));
    assert.ok(html.includes('sandbox="allow-scripts"'));
    assert.ok(html.includes('data-rav-wrap=&quot;1&quot;'));
  } finally {
    reg.close();
  }
});

test('Step 8 catches steps symbol ledger drift, repairs via RaV, and tracks specVersion on MCP tools/resources', async () => {
  const { checkSymbolLedgerConsistency } = await import('./mcp-study-pedagogy.js');
  const driftReport = checkSymbolLedgerConsistency({
    symbolLedger: [
      {
        id: 'sym-a',
        symbol: 'x',
        meaning: 'Base quantity',
        colorToken: 'blue',
        colorHex: '#3b82f6',
        units: 'units',
        conceptId: 'def',
      },
    ],
    concepts: [{ id: 'def', label: 'Definition', symbol: 'x', colorHex: '#3b82f6' }],
    steps: [{ id: 'step-1', title: 'Setup', conceptId: 'def', symbol: 'x', colorHex: '#f43f5e' }],
    chartSeries: [{ id: 's1', label: 'Series', color: '#3b82f6' }],
  });
  assert.equal(driftReport.ok, false);
  assert.ok(driftReport.issues.some(i => i.entityRef === 'step:step-1' && i.code === 'color_hex_mismatch'));

  const store = createStudyArtifactStore();
  const created = store.createArtifact({
    title: 'Steps Ledger Drift Lab',
    subject: 'Quant',
    topic: 'Symbol Consistency',
  });
  const report = store.verifyArtifactStatic(created.resourceUri, {
    simulateDefect: 'ledger_drift',
    useVlm: false,
  });
  assert.equal(report.ok, true);
  assert.equal(report.passed, true);
  assert.ok(report.revisionCount >= 1);
  assert.equal(report.artifact?.ravSummary?.verified, true);
  assert.equal(report.artifact?.ravSummary?.specVersion, report.artifact?.version);

  const reg = createMcpRegistry({});
  try {
    const createdRes = await reg.executeTool('study-actions', 'create_study_artifact', {
      title: 'Pre-Serve RaV Check',
      subject: 'Quant',
      topic: 'Ratios',
    });
    assert.ok(!createdRes.isError);
    assert.equal(createdRes.artifact?.ravSummary?.verified, true);
    assert.equal(createdRes.artifact?.ravSummary?.specVersion, createdRes.artifact?.version);

    const contrastRes = await reg.executeTool('study-actions', 'create_contrast_artifact', {
      artifactId: createdRes.artifact?.id,
    });
    assert.ok(!contrastRes.isError);
    assert.equal(contrastRes.artifact?.ravSummary?.verified, true);
    assert.equal(contrastRes.artifact?.ravSummary?.specVersion, contrastRes.artifact?.version);

    const readRes = await reg.readResource('study-actions', contrastRes.resourceUri);
    const html = readRes?.contents?.[0]?.text || '';
    assert.ok(html.includes('id="innerSandboxFrame"'));
    assert.ok(html.includes('sandbox="allow-scripts"'));
    assert.ok(html.includes('id=&quot;contrastPanel&quot;'));
  } finally {
    reg.close();
  }
});

