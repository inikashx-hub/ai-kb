import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyStudyArtifactJsonPatch,
  buildStudyPatchPresets,
  parseJsonPointer,
  validateStudyArtifactSpec,
} from './mcp-study-schema.js';
import { createStudyArtifactStore } from './mcp-study-ui-bridge.js';

function getSeedSpec() {
  const store = createStudyArtifactStore();
  const seed = store.getArtifact('ui://study/seed-di-ratios');
  assert.ok(seed);
  return { store, seed };
}

test('Canonical StudyArtifactSpec includes concepts, edges, steps, questions, parameters, sourceRefs, and version', () => {
  const { seed } = getSeedSpec();
  assert.equal(seed.version, 1);
  assert.ok(seed.concepts.length >= 4);
  assert.ok(seed.edges.length >= 3);
  assert.ok(seed.steps.length >= 4);
  assert.ok(seed.questions.length >= 1);
  assert.ok(seed.parameters.length >= 2);
  assert.ok(seed.sourceRefs.length >= 2);
  assert.deepEqual(seed.nodes, seed.concepts);
  assert.deepEqual(seed.question, seed.questions[0]);
  assert.equal(validateStudyArtifactSpec(seed).ok, true);
});

test('applyStudyArtifactJsonPatch applies add/replace/remove/test atomically and increments version', () => {
  const { seed } = getSeedSpec();
  const res = applyStudyArtifactJsonPatch(
    seed,
    [
      { op: 'test', path: '/subject', value: 'Quant' },
      { op: 'replace', path: '/title', value: 'Successive Shift Lab (Patched)' },
      {
        op: 'add',
        path: '/steps/-',
        value: {
          id: 'step-5',
          order: 5,
          title: 'Verify Reverse Order',
          detail: 'Swap +r and -d order to confirm multiplication commutes.',
          conceptId: 'net',
        },
      },
      {
        op: 'add',
        path: '/sourceRefs/-',
        value: {
          id: 'src-di-3',
          sourceChunkId: 'quant-pct-03',
          title: 'Commutativity Note',
          excerpt: '(1 + r/100)(1 - d/100) equals (1 - d/100)(1 + r/100).',
        },
      },
      { op: 'replace', path: '/parameters/0/max', value: 80 },
    ],
    { baseVersion: 1, reason: 'Add commutativity verification' }
  );

  assert.equal(res.ok, true);
  assert.equal(res.prevVersion, 1);
  assert.equal(res.version, 2);
  assert.equal(res.artifact?.title, 'Successive Shift Lab (Patched)');
  assert.equal(res.artifact?.steps.length, seed.steps.length + 1);
  assert.equal(res.artifact?.sourceRefs.length, seed.sourceRefs.length + 1);
  assert.equal(res.artifact?.parameters[0].max, 80);
  assert.equal(res.artifact?.patchHistory.length, 1);
  assert.equal(res.artifact?.patchHistory[0].reason, 'Add commutativity verification');
  // Original spec remains untouched
  assert.equal(seed.version, 1);
  assert.equal(seed.steps.length, 4);
});

test('applyStudyArtifactJsonPatch blocks prototype pollution, immutable roots, and rolls back invalid edits', () => {
  const { seed } = getSeedSpec();

  assert.equal(parseJsonPointer('/__proto__/polluted').ok, false);
  assert.equal(parseJsonPointer('/constructor/prototype').ok, false);
  assert.equal(parseJsonPointer('/state/streak').ok, false);
  assert.equal(parseJsonPointer('/_meta/ui/resourceUri').ok, false);
  assert.equal(parseJsonPointer('/uri').ok, false);

  // Version mismatch
  const stale = applyStudyArtifactJsonPatch(
    seed,
    [{ op: 'replace', path: '/title', value: 'Should fail' }],
    { baseVersion: 99 }
  );
  assert.equal(stale.ok, false);
  assert.match(String(stale.error), /Version conflict/);

  // Multi-op patch failing on op #2 rolls back op #1 atomically
  const rollback = applyStudyArtifactJsonPatch(seed, [
    { op: 'replace', path: '/title', value: 'Transient Title' },
    { op: 'test', path: '/subject', value: 'Biology' },
  ]);
  assert.equal(rollback.ok, false);
  assert.equal(seed.title, 'Successive Percentage & Base-Shift Lab');

  // Dangling edge target fails schema validation
  const badEdge = applyStudyArtifactJsonPatch(seed, [
    {
      op: 'add',
      path: '/edges/-',
      value: { id: 'e-bad', sourceId: 'base', targetId: 'missing-node', label: 'bad' },
    },
  ]);
  assert.equal(badEdge.ok, false);
  assert.match(String(badEdge.error), /Schema validation failed/);

  // Bad question correctOptionId fails schema validation
  const badQ = applyStudyArtifactJsonPatch(seed, [
    { op: 'replace', path: '/questions/0/correctOptionId', value: 'z' },
  ]);
  assert.equal(badQ.ok, false);
  assert.match(String(badQ.error), /Schema validation failed/);
});

test('StudyArtifactStore.patchArtifactSchema records schema_patched events and keeps presets valid', () => {
  const { store, seed } = getSeedSpec();
  const presets = buildStudyPatchPresets(seed);
  assert.ok(presets.length >= 3);

  for (const preset of presets) {
    const cur = store.getArtifact(seed.uri);
    assert.ok(cur);
    const patched = store.patchArtifactSchema(seed.uri, preset.ops, {
      baseVersion: cur.version,
      reason: preset.reason,
    });
    assert.equal(patched.ok, true, `Preset "${preset.id}" failed: ${patched.error}`);
    assert.equal(patched.version, cur.version + 1);
  }

  const after = store.getArtifact(seed.uri);
  assert.ok(after);
  assert.equal(after.steps.length, seed.steps.length + 1);
  assert.equal(after.sourceRefs.length, seed.sourceRefs.length + 1);
  assert.equal(after.questions.length, seed.questions.length + 1);
  const logs = store.getEventLog(seed.uri);
  assert.ok(logs.some(e => e.toolName === 'patch_artifact_schema' && e.eventType === 'schema_patched'));
});

test('applyStudyArtifactJsonPatch preserves pedagogy, RaV, memory, contrast, notation fields, and sanitizes patched text', () => {
  const { seed } = getSeedSpec();
  const baseWithExtras = {
    ...seed,
    ravSummary: {
      passed: true,
      runner: 'static_fallback' as const,
      overallScore: 100,
      revisionCount: 1,
      maxRevisions: 2,
      checksPassed: 5,
      checksTotal: 5,
      lastVerifiedAt: '2026-12-22T00:00:00.000Z',
    },
    contrastSpec: {
      id: 'contrast-base-net',
      sourceArtifactId: seed.id,
      conceptA: {
        conceptId: 'base',
        label: 'Base Shift',
        role: 'foundation',
        coreRule: 'Track B0.',
        formula: 'B0 = 100',
        typicalTrap: 'Using final value as base.',
        whenToApply: 'Start of change.',
        workedCue: 'Anchor at 100.',
        artifactId: seed.id,
      },
      conceptB: {
        conceptId: 'net',
        label: 'Net Change',
        role: 'transfer',
        coreRule: 'Multiply factors.',
        formula: 'B2/B0 - 1',
        typicalTrap: 'Adding raw percents.',
        whenToApply: 'After two shifts.',
        workedCue: 'Include -rd/100.',
        artifactId: seed.id,
      },
      sharedSurface: 'Both use percentages',
      keyDiscriminator: 'Reference base shifts after step 1',
      interferenceScore: 0.72,
      semanticSimilarity: 0.65,
      coMistakeCount: 2,
      coMistakeRate: 0.5,
      comparisonRows: [
        { dimension: 'Base', conceptAValue: 'B0', conceptBValue: 'B1', discriminator: 'Step 2 multiplies B1' },
      ],
      socraticCheck: 'Which value is multiplied by (1 - d/100)?',
      createdAt: '2026-12-22T00:00:00.000Z',
    },
    jitCallouts: [
      {
        id: 'jit-1',
        conceptId: 'base',
        conceptLabel: 'Base Shift',
        severity: 'high' as const,
        source: 'direct_mistake' as const,
        headline: 'Watch the shifting base',
        socraticPrompt: 'Does the discount apply to 100 or to B1?',
        misconceptionTag: 'additive_percent_error',
        hintTierSeen: 1,
        wrongCount: 2,
        similarityScore: 0.8,
        ts: '2026-12-22T00:00:00.000Z',
      },
    ],
  };

  const patched = applyStudyArtifactJsonPatch(
    baseWithExtras,
    [
      { op: 'replace', path: '/title', value: 'Safe <script>alert(1)</script> Patched Lab' },
      { op: 'replace', path: '/visualOverrides/svgHeight', value: 180 },
      { op: 'replace', path: '/pedagogyPlan/notationRule', value: 'Always label B0, B1, B2 in fixed colors.' },
      { op: 'replace', path: '/questions/0/conceptId', value: 'rise' },
      {
        op: 'replace',
        path: '/symbolLedger/0',
        value: {
          id: 'sym-custom-base',
          symbol: 'P₀',
          meaning: 'Custom principal base',
          colorToken: 'teal',
          units: 'INR',
          role: 'baseline',
          conceptId: 'base',
        },
      },
    ],
    { baseVersion: seed.version, reason: 'Preserve Step 2+ fields on patch' }
  );

  assert.equal(patched.ok, true, patched.error);
  const art = patched.artifact!;
  assert.ok(!art.title.includes('<script>'));
  assert.equal(art.title, 'Safe Patched Lab');
  assert.equal(art.visualOverrides?.svgHeight, 180);
  assert.equal(art.pedagogyPlan?.notationRule, 'Always label B0, B1, B2 in fixed colors.');
  assert.equal(art.symbolLedger?.[0]?.symbol, 'P₀');
  assert.equal(art.symbolLedger?.[0]?.colorToken, 'teal');
  assert.equal(art.symbolLedger?.[0]?.units, 'INR');
  assert.equal(art.questions[0].conceptId, 'rise');
  assert.equal(art.ravSummary?.overallScore, 100);
  assert.equal(art.contrastSpec?.conceptA.label, 'Base Shift');
  assert.equal(art.contrastSpec?.comparisonRows.length, 1);
  assert.equal(art.jitCallouts?.[0]?.id, 'jit-1');
  assert.equal(art.concepts[0].colorToken, seed.concepts[0].colorToken);
  assert.equal(art.steps[0].colorToken, seed.steps[0].colorToken);
  assert.equal(art.chartSeries[0].colorToken, 'teal');

  // Subsequent malleable control patch keeps all preserved fields intact
  const malleablePatch = applyStudyArtifactJsonPatch(
    art,
    [{ op: 'replace', path: '/malleableControls/depth', value: 'rigorous' }],
    { baseVersion: art.version, reason: 'Malleable update' }
  );
  assert.equal(malleablePatch.ok, true, malleablePatch.error);
  assert.equal(malleablePatch.artifact?.visualOverrides?.svgHeight, 180);
  assert.equal(malleablePatch.artifact?.pedagogyPlan?.notationRule, 'Always label B0, B1, B2 in fixed colors.');
  assert.equal(malleablePatch.artifact?.symbolLedger?.[0]?.symbol, 'P₀');
  assert.equal(malleablePatch.artifact?.ravSummary?.overallScore, 100);
  assert.equal(malleablePatch.artifact?.contrastSpec?.id, 'contrast-base-net');
  assert.equal(malleablePatch.artifact?.jitCallouts?.length, 1);
});

test('Phase 14 TRL-2 P2: applyStudyArtifactJsonPatch rejects non-string __proto__ object on string fields instead of coercing to [object Object]', () => {
  const { seed } = getSeedSpec();
  const protoTitle = applyStudyArtifactJsonPatch(
    seed,
    [{ op: 'replace', path: '/title', value: JSON.parse('{"__proto__":{"polluted":true}}') }],
    { baseVersion: seed.version }
  );
  assert.equal(protoTitle.ok, false);
  assert.match(String(protoTitle.error || ''), /title must be a non-empty string/i);
});

