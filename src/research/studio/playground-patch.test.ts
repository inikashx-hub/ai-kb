import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyJsonPatchWithLog,
  buildTwoWayPatchTools,
  createSnapshotDiffOps,
  detectPatchConflicts,
  isAllowedPatchPath,
  replayPatchLog,
  revertPatchEntry,
  type PlaygroundSharedSnapshot,
} from './playground-patch';

const BASELINE: PlaygroundSharedSnapshot = {
  systemInstruction: 'Cite sources using [id].',
  prompt: 'List 3 grammar traps.',
  structuredOutput: false,
  jsonSchemaText: '',
  targetRecall: 0.9,
  useCacheWeaver: true,
  seedText: '',
  splitEnabled: true,
  evidenceIds: ['distilled-all', 'sbi-po-oral-02'],
  rubricFocus: ['accuracy'],
  dimSteerAxes: {
    conciseness: 50,
    citationStrictness: 50,
    trapDepth: 50,
    formality: 50,
  },
  branchA: {
    model: 'gemini-helium',
    thinkingLevel: 'medium',
    outputText: 'Sample output A.',
  },
  branchB: {
    model: 'gemini-helium',
    thinkingLevel: 'high',
    outputText: 'Sample output B.',
  },
};

test('applyJsonPatchWithLog applies valid RFC 6902 ops and captures exact inverse ops', () => {
  const res = applyJsonPatchWithLog({
    snapshot: BASELINE,
    currentRevision: 0,
    baseRevision: 0,
    actor: 'agent',
    summary: 'Enable structured JSON and tighten recall',
    rawOps: [
      { op: 'test', path: '/targetRecall', value: 0.9 },
      { op: 'replace', path: '/targetRecall', value: 0.75 },
      { op: 'replace', path: '/structuredOutput', value: true },
      { op: 'add', path: '/evidenceIds/-', value: 'daily-briefing-2026-12-20' },
      { op: 'replace', path: '/branchB/model', value: 'gemini-3.5-flash-lite' },
    ],
  });

  assert.equal(res.ok, true);
  assert.equal(res.nextRevision, 1);
  assert.equal(res.nextSnapshot.targetRecall, 0.75);
  assert.equal(res.nextSnapshot.structuredOutput, true);
  assert.deepEqual(res.nextSnapshot.evidenceIds, ['distilled-all', 'sbi-po-oral-02', 'daily-briefing-2026-12-20']);
  assert.equal(res.nextSnapshot.branchB.model, 'gemini-3.5-flash-lite');
  // xhigh/high/medium normalized safely on flash-lite if incompatible; high is valid on flash-lite
  assert.equal(res.nextSnapshot.branchB.thinkingLevel, 'high');
  assert.ok(res.entry);

  // Undo restores exact baseline snapshot
  const undone = revertPatchEntry(res.nextSnapshot, res.entry);
  assert.equal(undone.ok, true);
  assert.deepEqual(undone.snapshot, BASELINE);
});

test('applyJsonPatchWithLog rejects prototype pollution, disallowed paths, and bad types', () => {
  assert.equal(isAllowedPatchPath('/__proto__/polluted'), false);
  assert.equal(isAllowedPatchPath('/constructor/prototype'), false);
  assert.equal(isAllowedPatchPath('/arbitraryKey'), false);
  assert.equal(isAllowedPatchPath('/prompt'), true);
  assert.equal(isAllowedPatchPath('/evidenceIds/0'), true);

  const protoAttempt = applyJsonPatchWithLog({
    snapshot: BASELINE,
    currentRevision: 0,
    actor: 'patch',
    summary: 'evil',
    rawOps: [{ op: 'replace', path: '/__proto__/polluted', value: true }],
  });
  assert.equal(protoAttempt.ok, false);
  assert.equal(protoAttempt.nextRevision, 0);

  const badType = applyJsonPatchWithLog({
    snapshot: BASELINE,
    currentRevision: 0,
    actor: 'patch',
    summary: 'bad recall',
    rawOps: [{ op: 'replace', path: '/targetRecall', value: 1.5 }],
  });
  assert.equal(badType.ok, false);

  const badThink = applyJsonPatchWithLog({
    snapshot: BASELINE,
    currentRevision: 0,
    actor: 'patch',
    summary: 'bad thinking',
    rawOps: [
      { op: 'replace', path: '/branchA/model', value: 'gemini-4-neon' },
      { op: 'replace', path: '/branchA/thinkingLevel', value: 'minimal' },
    ],
  });
  assert.equal(badThink.ok, false);
  assert.equal(badThink.nextSnapshot.branchA.model, 'gemini-helium');
});

test('failed RFC 6902 test op performs atomic rollback without mutating state', () => {
  const res = applyJsonPatchWithLog({
    snapshot: BASELINE,
    currentRevision: 2,
    baseRevision: 2,
    actor: 'agent',
    summary: 'Atomic rollback test',
    rawOps: [
      { op: 'replace', path: '/prompt', value: 'Mutated prompt' },
      { op: 'test', path: '/targetRecall', value: 0.55 },
    ],
  });
  assert.equal(res.ok, false);
  assert.equal(res.nextRevision, 2);
  assert.equal(res.nextSnapshot.prompt, BASELINE.prompt);
  assert.equal(res.conflicts.length, 1);
});

test('detectPatchConflicts blocks overlapping concurrent edits and allows disjoint edits', () => {
  const step1 = applyJsonPatchWithLog({
    snapshot: BASELINE,
    currentRevision: 0,
    baseRevision: 0,
    actor: 'user',
    summary: 'Edit prompt',
    rawOps: [{ op: 'replace', path: '/prompt', value: 'Updated prompt by user' }],
  });
  assert.equal(step1.ok, true);
  assert.ok(step1.entry);

  const overlap = detectPatchConflicts(
    [{ op: 'replace', path: '/prompt', value: 'Stale agent rewrite' }],
    0,
    1,
    [step1.entry]
  );
  assert.equal(overlap.length, 1);

  const disjoint = applyJsonPatchWithLog({
    snapshot: step1.nextSnapshot,
    currentRevision: 1,
    baseRevision: 0,
    actor: 'agent',
    summary: 'Disjoint recall edit',
    history: [step1.entry],
    rawOps: [{ op: 'replace', path: '/targetRecall', value: 0.8 }],
  });
  assert.equal(disjoint.ok, true);
  assert.equal(disjoint.nextSnapshot.prompt, 'Updated prompt by user');
  assert.equal(disjoint.nextSnapshot.targetRecall, 0.8);
});

test('createSnapshotDiffOps and replayPatchLog reproduce exact state at any revision', () => {
  const target: PlaygroundSharedSnapshot = {
    ...BASELINE,
    prompt: 'Explain CBDC vs UPI.',
    structuredOutput: true,
    evidenceIds: ['sbi-po-oral-02'],
    branchA: { ...BASELINE.branchA, thinkingLevel: 'low' },
  };
  const ops = createSnapshotDiffOps(BASELINE, target);
  assert.ok(ops.length === 4);

  const e1 = applyJsonPatchWithLog({
    snapshot: BASELINE,
    currentRevision: 0,
    actor: 'user',
    summary: 'Change prompt & schema',
    rawOps: ops.slice(0, 2),
  });
  assert.ok(e1.ok && e1.entry);

  const e2 = applyJsonPatchWithLog({
    snapshot: e1.nextSnapshot,
    currentRevision: 1,
    actor: 'agent',
    summary: 'Prune evidence & tune thinking',
    rawOps: ops.slice(2),
  });
  assert.ok(e2.ok && e2.entry);

  const midReplay = replayPatchLog(BASELINE, [e1.entry, e2.entry], 1);
  assert.equal(midReplay.revision, 1);
  assert.equal(midReplay.snapshot.prompt, 'Explain CBDC vs UPI.');
  assert.equal(midReplay.snapshot.structuredOutput, true);
  assert.deepEqual(midReplay.snapshot.evidenceIds, BASELINE.evidenceIds);

  const fullReplay = replayPatchLog(BASELINE, [e1.entry, e2.entry]);
  assert.equal(fullReplay.revision, 2);
  assert.deepEqual(fullReplay.snapshot, target);
});

test('model switch auto-normalizes incompatible thinkingLevel and preserves exact undo', () => {
  const start: PlaygroundSharedSnapshot = {
    ...BASELINE,
    branchA: { ...BASELINE.branchA, model: 'gemini-helium', thinkingLevel: 'minimal' },
  };
  const res = applyJsonPatchWithLog({
    snapshot: start,
    currentRevision: 0,
    actor: 'agent',
    summary: 'Switch to neon',
    rawOps: [{ op: 'replace', path: '/branchA/model', value: 'gemini-4-neon' }],
  });
  assert.equal(res.ok, true);
  assert.equal(res.nextSnapshot.branchA.thinkingLevel, 'high');
  assert.ok(res.entry);

  const undone = revertPatchEntry(res.nextSnapshot, res.entry);
  assert.equal(undone.ok, true);
  assert.equal(undone.snapshot.branchA.model, 'gemini-helium');
  assert.equal(undone.snapshot.branchA.thinkingLevel, 'minimal');
});

test('buildTwoWayPatchTools declares read and patch functions matching Interactions API', () => {
  const tools = buildTwoWayPatchTools();
  assert.equal(tools.length, 2);
  assert.equal(tools[0].name, 'read_playground_state');
  assert.equal(tools[1].name, 'patch_playground_state');
  assert.equal(tools[0].type, 'function');
  assert.equal(tools[1].type, 'function');
});

test('dimSteerAxes participates in RFC 6902 patch, validation, conflict detection, undo, and diff replay', () => {
  assert.equal(isAllowedPatchPath('/dimSteerAxes'), true);
  assert.equal(isAllowedPatchPath('/dimSteerAxes/conciseness'), true);
  assert.equal(isAllowedPatchPath('/dimSteerAxes/unknownAxis'), false);

  const badAxis = applyJsonPatchWithLog({
    snapshot: BASELINE,
    currentRevision: 0,
    actor: 'agent',
    summary: 'Out of bounds axis',
    rawOps: [{ op: 'replace', path: '/dimSteerAxes/conciseness', value: 140 }],
  });
  assert.equal(badAxis.ok, false);

  const step1 = applyJsonPatchWithLog({
    snapshot: BASELINE,
    currentRevision: 0,
    baseRevision: 0,
    actor: 'user',
    summary: 'Tighten conciseness to 80',
    rawOps: [{ op: 'replace', path: '/dimSteerAxes/conciseness', value: 80 }],
  });
  assert.equal(step1.ok, true);
  assert.equal(step1.nextSnapshot.dimSteerAxes.conciseness, 80);
  assert.ok(step1.entry);

  // Disjoint axis update on /dimSteerAxes/trapDepth with stale baseRevision=0 succeeds
  const step2 = applyJsonPatchWithLog({
    snapshot: step1.nextSnapshot,
    currentRevision: 1,
    baseRevision: 0,
    actor: 'agent',
    summary: 'Increase trapDepth to 85',
    history: [step1.entry],
    rawOps: [{ op: 'replace', path: '/dimSteerAxes/trapDepth', value: 85 }],
  });
  assert.equal(step2.ok, true);
  assert.equal(step2.nextSnapshot.dimSteerAxes.conciseness, 80);
  assert.equal(step2.nextSnapshot.dimSteerAxes.trapDepth, 85);
  assert.ok(step2.entry);

  // Whole-object /dimSteerAxes patch at baseRevision=0 conflicts with /dimSteerAxes/conciseness edit
  const wholeOverlap = detectPatchConflicts(
    [{ op: 'replace', path: '/dimSteerAxes', value: { conciseness: 20 } }],
    0,
    2,
    [step1.entry, step2.entry]
  );
  assert.equal(wholeOverlap.length, 1);

  // Undo step2 then step1 restores BASELINE identically
  const undo2 = revertPatchEntry(step2.nextSnapshot, step2.entry);
  assert.equal(undo2.ok, true);
  assert.equal(undo2.snapshot.dimSteerAxes.trapDepth, 50);
  const undo1 = revertPatchEntry(undo2.snapshot, step1.entry);
  assert.equal(undo1.ok, true);
  assert.deepEqual(undo1.snapshot, BASELINE);

  // createSnapshotDiffOps + replayPatchLog preserve dimSteerAxes diffs
  const diffOps = createSnapshotDiffOps(BASELINE, step2.nextSnapshot);
  assert.equal(diffOps.some((op) => op.path === '/dimSteerAxes/conciseness' && op.value === 80), true);
  assert.equal(diffOps.some((op) => op.path === '/dimSteerAxes/trapDepth' && op.value === 85), true);
  const replayed = replayPatchLog(BASELINE, [step1.entry, step2.entry]);
  assert.deepEqual(replayed.snapshot, step2.nextSnapshot);
});

test('replayPatchLog mutates a single working clone with atomic mid-entry rollback and leaves baseline untouched', () => {
  const start: PlaygroundSharedSnapshot = {
    ...BASELINE,
    branchA: { ...BASELINE.branchA, model: 'gemini-helium', thinkingLevel: 'minimal' },
  };
  const good = applyJsonPatchWithLog({
    snapshot: start,
    currentRevision: 0,
    actor: 'user',
    summary: 'Valid edit',
    rawOps: [
      { op: 'replace', path: '/prompt', value: 'Committed prompt' },
      { op: 'add', path: '/evidenceIds/-', value: 'pack-extra' },
    ],
  });
  assert.ok(good.ok && good.entry);

  // Second entry mutates model (auto-normalizing thinkingLevel), prompt, and evidence,
  // then fails a trailing test op — working snapshot must roll back cleanly to rev 1.
  const failingEntry = {
    ...good.entry,
    id: 'patch-fail-2',
    revision: 2,
    baseRevision: 1,
    summary: 'Failing multi-op entry',
    ops: [
      { op: 'replace' as const, path: '/prompt', value: 'Should be rolled back' },
      { op: 'replace' as const, path: '/branchA/model', value: 'gemini-4-neon' },
      { op: 'remove' as const, path: '/evidenceIds/0' },
      { op: 'test' as const, path: '/targetRecall', value: 0.55 },
    ],
    reverseOps: [],
  };

  const replayed = replayPatchLog(start, [good.entry, failingEntry]);
  assert.equal(replayed.revision, 1);
  assert.equal(replayed.appliedCount, 1);
  assert.ok(replayed.error?.includes('rev 2'));
  assert.deepEqual(replayed.snapshot, good.nextSnapshot);
  assert.equal(replayed.snapshot.branchA.model, 'gemini-helium');
  assert.equal(replayed.snapshot.branchA.thinkingLevel, 'minimal');

  // Baseline object itself must remain completely unchanged.
  assert.equal(start.prompt, BASELINE.prompt);
  assert.deepEqual(start.evidenceIds, BASELINE.evidenceIds);
  assert.equal(start.branchA.model, 'gemini-helium');
});

