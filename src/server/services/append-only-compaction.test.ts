import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compactGeminiContentsAppendOnly,
  type GeminiContentItem,
} from './append-only-compaction.js';
import {
  buildLoopCheckpoint,
  hydrateCheckpointLoopContents,
  prepareCompactedLoopContext,
} from '../../research/agents/agent-loop.js';
import { runManagedToolLoop } from '../../research/agents/managed-agent-harness.js';

function makeGeminiHistory(count: number): GeminiContentItem[] {
  const items: GeminiContentItem[] = [];
  for (let i = 0; i < count; i += 1) {
    items.push({
      role: i % 2 === 0 ? 'user' : 'model',
      parts: [{ text: `turn-${i} payload ${'x'.repeat(24)}` }],
    });
  }
  return items;
}

test('compactGeminiContentsAppendOnly rolls watermark summaries under user role and preserves prefix on monotonic appends', () => {
  const raw = makeGeminiHistory(40);
  const originalLen = raw.length;

  const first = compactGeminiContentsAppendOnly(raw, {
    maxEntries: 28,
    keepTailEntries: 10,
    watermarkStride: 8,
  });

  assert.equal(raw.length, originalLen, 'caller history must not be mutated');
  assert.ok(first.compactionState);
  assert.equal(first.compacted, true);
  assert.equal(first.historyResetReason, null);

  const summaryItems = first.contents.filter(c =>
    Array.isArray(c.parts) && c.parts.some(p => typeof p.text === 'string' && p.text.includes('WATERMARK_SUMMARY'))
  );
  assert.ok(summaryItems.length >= 1, 'expected watermark summary entry');
  for (const s of summaryItems) {
    assert.equal(s.role, 'user');
  }
  assert.equal(first.contents.length - summaryItems.length, 10);

  const extended = [
    ...raw,
    { role: 'user', parts: [{ text: 'turn-40 follow-up' }] },
    { role: 'model', parts: [{ text: 'turn-41 answer' }] },
  ];
  const second = compactGeminiContentsAppendOnly(extended, {
    state: first.compactionState,
    maxEntries: 28,
    keepTailEntries: 10,
    watermarkStride: 8,
  });

  assert.equal(second.historyResetReason, null);
  assert.equal(second.cacheMetrics?.rootPrefixExactMatch, true);
  assert.equal(second.contents.length, first.contents.length + 2);
});

test('prepareCompactedLoopContext honors append_only_watermark mode and checkpoints round-trip compactionState', async () => {
  const raw = makeGeminiHistory(32);
  const compacted = await prepareCompactedLoopContext({
    contents: raw,
    rawContents: raw,
    compactionMode: 'append_only_watermark',
    turnThreshold: 20,
    keepRecentTurns: 8,
    appendOnlyCompactFn: compactGeminiContentsAppendOnly,
    summarizeFn: async () => {
      throw new Error('LLM summarizer must not be called in append_only_watermark mode');
    },
  });

  assert.equal(compacted.compactorModel, 'append-only-watermark');
  assert.equal(compacted.compacted, true);
  assert.equal(compacted.historyResetReason, null);
  assert.ok(compacted.compactionState && typeof compacted.compactionState === 'object');

  const cp = buildLoopCheckpoint({
    jobId: 'job_ao',
    runId: 'run_ao',
    loopContents: compacted.contents,
    compactionSummary: compacted.compactionSummary,
    compactionState: compacted.compactionState,
  });
  const hydrated = hydrateCheckpointLoopContents(cp);
  assert.deepEqual(hydrated.compactionState, compacted.compactionState);
});

test('runManagedToolLoop maintains monotonic raw history across rounds in append_only_watermark mode', async () => {
  const initial = makeGeminiHistory(18);
  const compactionEvents: Array<{ historyResetReason?: string | null; rootPrefixExactMatch?: boolean }> = [];
  const checkpointStates: Array<Record<string, unknown> | null> = [];
  let genCount = 0;

  const res = await runManagedToolLoop({
    keys: ['test-key-1'],
    primaryModel: 'gemini-3.8-flash',
    contents: initial,
    systemInstruction: 'You are a coding assistant.',
    toolDeclarations: [
      {
        name: 'code_read_file',
        description: 'Read a file',
        parameters: { type: 'object', properties: { path: { type: 'string' } } },
      },
    ],
    compactionMode: 'append_only_watermark',
    compactionTurnThreshold: 16,
    compactionRecentTurns: 6,
    appendOnlyCompactFn: compactGeminiContentsAppendOnly,
    maxRounds: 6,
    enableObservationMasking: false,
    enablePlanCache: false,
    onContextCompacted: (info: { historyResetReason?: string | null; cacheMetrics?: { rootPrefixExactMatch?: boolean } }) => {
      compactionEvents.push({
        historyResetReason: info.historyResetReason ?? null,
        rootPrefixExactMatch: info.cacheMetrics?.rootPrefixExactMatch,
      });
    },
    onRoundCheckpoint: (info: { compactionState?: Record<string, unknown> | null }) => {
      checkpointStates.push(info.compactionState || null);
    },
    generateRound: async () => {
      genCount += 1;
      if (genCount <= 2) {
        return {
          functionCalls: [{ id: `fc_${genCount}`, name: 'code_read_file', args: { path: `file${genCount}.ts` } }],
          text: '',
          content: {
            role: 'model',
            parts: [{ functionCall: { id: `fc_${genCount}`, name: 'code_read_file', args: { path: `file${genCount}.ts` } } }],
          },
        };
      }
      return {
        functionCalls: [],
        text: 'All done.',
        content: { role: 'model', parts: [{ text: 'All done.' }] },
      };
    },
    streamFinalAnswer: async ({ onChunk }: { onChunk?: (text: string) => void }) => {
      onChunk?.('All done.');
      return 'All done.';
    },
    executeCallBatch: async ({ calls }: { calls: Array<{ id?: string; name: string }> }) => ({
      paused: false,
      responseParts: calls.map(c => ({
        functionResponse: {
          ...(c.id ? { id: c.id } : {}),
          name: c.name,
          response: { result: { ok: true, content: 'export const x = 1;' } },
        },
      })),
    }),
  });

  assert.equal(res.completed, true);
  assert.ok(res.compactionState && typeof res.compactionState === 'object');
  assert.ok(compactionEvents.length >= 1);
  for (const evt of compactionEvents) {
    assert.equal(evt.historyResetReason, null);
    if (evt.rootPrefixExactMatch !== undefined) {
      assert.equal(evt.rootPrefixExactMatch, true);
    }
  }
  assert.ok(checkpointStates.length >= 1);
  assert.ok(checkpointStates.every(s => s && typeof s === 'object'));
  assert.equal(res.cacheMetrics?.rootPrefixExactMatch, true);
});
