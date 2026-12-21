import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyKnowledgeTriageToTurns,
  applyRollingCompaction,
  buildDeterministicFallbackSummary,
  buildToolCallSignature,
  classifyKnowledgeTriageTier,
  compactLoopContents,
  compressToolOutputsToPlaceholdersSync,
  createRepeatCallDetector,
  decomposeEvidenceToRecord,
  extractJsonPathValue,
  filterLinesByPattern,
  renderDtocCompactionManifest,
  resolveDtocRestoration,
  shouldCompactLoopHistory,
  sliceLinesWithRange,
  stableJsonArgs,
} from './agent-loop-compaction.js';

test('agent-loop-compaction: DTOC placeholder compression, jsonPath/line/pattern slicing, and restoration', async () => {
  const bigJson = JSON.stringify({
    items: Array.from({ length: 80 }, (_, i) => ({
      id: `item-${i}`,
      title: `RBI circular ${i}`,
      body: `Detailed banking policy rule number ${i} covering CRR and SLR requirements.`,
    })),
  });

  const loopContents = [
    { role: 'user', parts: [{ text: 'Search RBI rules' }] },
    { role: 'model', parts: [{ functionCall: { name: 'search_kb_hybrid', args: { query: 'rbi' } } }] },
    { role: 'user', parts: [{ functionResponse: { name: 'search_kb_hybrid', response: { payload: bigJson } } }] },
  ];

  const compressed = compressToolOutputsToPlaceholdersSync(loopContents, {
    thresholdBytes: 1200,
    runId: 'run-w1',
    workspaceId: 'ws-w1',
  });
  assert.ok(compressed.offloadedCount >= 1);
  assert.ok(compressed.placeholderIds.length >= 1);
  const manifest = renderDtocCompactionManifest(compressed.dtocState);
  assert.match(manifest, /dtoc_/);

  // Pure slice/filter/jsonPath helpers
  assert.equal(extractJsonPathValue({ a: { b: [10, 20] } }, 'a.b[1]').value, 20);
  assert.equal(extractJsonPathValue('{invalid', 'a').ok, false);
  const linesText = 'alpha\nbeta ratio\ngamma\ndelta ratio\nepsilon';
  assert.match(sliceLinesWithRange(linesText, 2, 3).content, /beta ratio/);
  assert.match(filterLinesByPattern(linesText, 'ratio').content, /delta ratio/);

  // Restoration via mock artifact fetch
  const firstId = compressed.placeholderIds[0];
  const restored = await resolveDtocRestoration({
    dtocState: compressed.dtocState,
    args: { placeholderId: firstId, pattern: 'circular 12' },
    fetchArtifactFn: async () => ({ ok: true, content: bigJson }),
    runId: 'run-w1',
    currentRound: 2,
  });
  assert.equal(restored.ok, true);
  assert.match(String(restored.content || restored.text || ''), /circular 12/);
});

test('agent-loop-compaction: repeat detector, history compaction trigger, knowledge triage, and rolling summary', () => {
  assert.equal(stableJsonArgs({ b: 2, a: 1 }), stableJsonArgs({ a: 1, b: 2 }));
  assert.equal(buildToolCallSignature('grep', { q: 'x', f: 1 }), buildToolCallSignature('grep', { f: 1, q: 'x' }));

  const detector = createRepeatCallDetector({ windowRounds: 3, threshold: 3 });
  assert.equal(detector.checkAndRecord([{ name: 'search_kb_hybrid', args: { q: 'crr' } }], 1).repeated, false);
  assert.equal(detector.checkAndRecord([{ name: 'search_kb_hybrid', args: { q: 'crr' } }], 2).repeated, false);
  const third = detector.checkAndRecord([{ name: 'search_kb_hybrid', args: { q: 'crr' } }], 3);
  assert.equal(third.repeated, true);

  const manyTurns = Array.from({ length: 34 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'model',
    parts: [{ text: `Turn ${i}: ` + 'x'.repeat(200) }],
  }));
  const check = shouldCompactLoopHistory(manyTurns, { turnThreshold: 20, byteThreshold: 999_999 });
  assert.equal(check.shouldCompact, true);

  const trimmed = compactLoopContents(manyTurns, 12);
  assert.ok(trimmed.length <= 12);

  // Knowledge triage classification & evidence decomposition
  const tier = classifyKnowledgeTriageTier({
    role: 'user',
    parts: [{ functionResponse: { name: 'search_kb_hybrid', response: { error: 'timeout' } } }],
  });
  assert.ok(typeof tier.tier === 'string');

  const ev = decomposeEvidenceToRecord(
    { role: 'user', parts: [{ functionResponse: { name: 'read_pack_section', response: { text: 'CRR is 4.5%.' } } }] },
    { turnIdx: 1 }
  );
  assert.ok(ev);

  const triaged = applyKnowledgeTriageToTurns(manyTurns.slice(0, 6), { runId: 'run-triage' });
  assert.ok(Array.isArray(triaged.classifications));

  const fallback = buildDeterministicFallbackSummary({
    droppedTurns: manyTurns.slice(0, 10),
    previousSummary: 'Earlier summary',
  });
  assert.match(fallback, /Earlier summary/);

  const compacted = applyRollingCompaction({
    contents: manyTurns,
    previousSummary: '',
    summaryText: 'Condensed turns 0-23.',
    keepRecentTurns: 8,
  });
  assert.ok(compacted.contents.length <= 10);
  assert.match(compacted.compactionSummary, /Condensed turns/);
});
