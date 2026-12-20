import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createDefaultHarnessConfig,
  createEmptyHarnessArchive,
  addHarnessVariantToArchive,
} from '../web/lib/coding-session-core.mjs';
import {
  createGeminiPairwiseJudge,
  parseEvolveHarnessArgs,
} from '../scripts/evolve-harness.mjs';

test('evolve-harness parseEvolveHarnessArgs parses CLI flags accurately', () => {
  const parsed = parseEvolveHarnessArgs([
    '--suites', 'repo,safety',
    '--rounds', '3',
    '--budget', '4',
    '--mode', 'baseline',
    '--model', 'gemini-2.5-pro',
    '--use-llm-judge',
    '--isolated-worktree',
  ]);
  assert.deepEqual(parsed.suites, ['repo', 'safety']);
  assert.equal(parsed.rounds, 3);
  assert.equal(parsed.budget, 4);
  assert.equal(parsed.mode, 'baseline');
  assert.equal(parsed.model, 'gemini-2.5-pro');
  assert.equal(parsed.useLlmJudge, true);
  assert.equal(parsed.isolatedWorktree, true);
});

test('createGeminiPairwiseJudge uses LLM output when provided and falls back cleanly on errors', async () => {
  let archive = createEmptyHarnessArchive();
  const a = addHarnessVariantToArchive(archive, {
    id: 'var_1',
    parentId: archive.rootId,
    generation: 1,
    label: 'Strict Variant',
    mutationKind: 'verification',
    mutationRationale: 'Enable mutation gate',
    config: { ...createDefaultHarnessConfig(), enableMutationGate: true },
    createdAt: new Date().toISOString(),
  });
  archive = a.archive;
  const b = addHarnessVariantToArchive(archive, {
    id: 'var_2',
    parentId: archive.rootId,
    generation: 1,
    label: 'Weak Variant',
    mutationKind: 'masking',
    mutationRationale: 'Disable mutation gate and stale epoch masking',
    config: {
      ...createDefaultHarnessConfig(),
      enableMutationGate: false,
      enableReproJvr: false,
      maskStaleEpoch: false,
      keepLastTurns: 2,
    },
    createdAt: new Date().toISOString(),
  });

  const judgeOk = createGeminiPairwiseJudge({
    callModelFn: async ({ prompt }) => {
      assert.match(prompt, /var_1/);
      assert.match(prompt, /var_2/);
      return '{"winnerId":"var_1","margin":0.9,"rationale":"Strict verification gate wins"}';
    },
  });
  const resOk = await judgeOk(a.node, b.node);
  assert.equal(resOk.winnerId, 'var_1');
  assert.equal(resOk.margin, 0.9);

  const judgeFallback = createGeminiPairwiseJudge({
    callModelFn: async () => {
      throw new Error('simulated network timeout');
    },
  });
  const resFallback = await judgeFallback(a.node, b.node);
  assert.equal(resFallback.winnerId, 'var_1');
  assert.match(resFallback.rationale, /LLM judge fallback/);
});
