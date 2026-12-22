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
