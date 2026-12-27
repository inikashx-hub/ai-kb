import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DEFAULT_OBSERVATION_KEEP_LAST_TURNS,
  DEFAULT_OBSERVATION_MASK_MIN_CHARS,
  createObservationMaskAccumulator,
  maskOldToolResponsesForPrompt,
  recordObservationMaskStats,
} from '../web/research/agents/observation-masking.js';
import { runManagedToolLoop } from '../web/research/agents/managed-agent-harness.js';
import { createCodingSessionManager } from '../server-coding.mjs';

function makeReadTurn(id, filePath, lineCount = 40) {
  const numberedContent = Array.from(
    { length: lineCount },
    (_, i) => `${i + 1} | export const line_${id}_${i + 1} = ${i + 1};`
  ).join('\n');
  return {
    role: 'user',
    parts: [
      {
        functionResponse: {
          id: `call_${id}`,
          name: 'code_read_file',
          response: {
            result: {
              ok: true,
              path: filePath,
              totalLines: lineCount,
              numberedContent,
            },
          },
        },
      },
    ],
  };
}

test('maskOldToolResponsesForPrompt masks older verbose tool payloads, protects last K turns and errors, and never mutates input', () => {
  assert.equal(DEFAULT_OBSERVATION_KEEP_LAST_TURNS, 3);
  assert.equal(DEFAULT_OBSERVATION_MASK_MIN_CHARS, 480);

  const errTurn = {
    role: 'user',
    parts: [
      {
        functionResponse: {
          id: 'call_err',
          name: 'code_edit_file',
          response: {
            result: {
              ok: false,
              gated: true,
              error: `Syntax gate rejected edit: ${'missing ) '.repeat(80)}`,
            },
          },
        },
      },
    ],
  };
  const shortTurn = {
    role: 'user',
    parts: [
      {
        functionResponse: {
          id: 'call_short',
          name: 'code_glob',
          response: { result: { ok: true, files: [{ path: 'src/a.ts' }] } },
        },
      },
    ],
  };
  const contents = [
    { role: 'user', parts: [{ text: 'Fix the bug' }] },
    makeReadTurn(1, 'src/old1.ts'),
    errTurn,
    shortTurn,
    makeReadTurn(2, 'src/old2.ts'),
    makeReadTurn(3, 'src/recent1.ts'),
    makeReadTurn(4, 'src/recent2.ts'),
    makeReadTurn(5, 'src/recent3.ts'),
  ];

  const origFirstLen = contents[1].parts[0].functionResponse.response.result.numberedContent.length;
  const res = maskOldToolResponsesForPrompt(contents, { keepLastTurns: 3, minChars: 480 });

  // Original input must remain untouched
  assert.equal(contents[1].parts[0].functionResponse.response.result.masked, undefined);
  assert.equal(contents[1].parts[0].functionResponse.response.result.numberedContent.length, origFirstLen);

  // Older verbose reads (idx 1, idx 4) must be masked with structured stubs
  const stub1 = res.contents[1].parts[0].functionResponse;
  assert.equal(stub1.id, 'call_1');
  assert.equal(stub1.name, 'code_read_file');
  assert.equal(stub1.response.result.masked, true);
  assert.equal(stub1.response.result.path, 'src/old1.ts');
  assert.equal(stub1.response.result.totalLines, 40);
  assert.match(stub1.response.result.hint, /src\/old1\.ts/);
  assert.equal(res.contents[4].parts[0].functionResponse.response.result.masked, true);

  // Error turn & short turn must remain verbatim
  assert.equal(res.contents[2].parts[0].functionResponse.response.result.ok, false);
  assert.equal(res.contents[2].parts[0].functionResponse.response.result.gated, true);
  assert.equal(res.contents[3].parts[0].functionResponse.response.result.masked, undefined);

  // Last 3 tool turns (idx 5, 6, 7) must remain verbatim
  assert.equal(res.contents[5].parts[0].functionResponse.response.result.masked, undefined);
  assert.equal(res.contents[6].parts[0].functionResponse.response.result.masked, undefined);
  assert.equal(res.contents[7].parts[0].functionResponse.response.result.masked, undefined);

  assert.equal(res.stats.maskedCount, 2);
  assert.equal(res.stats.skippedErrorCount, 1);
  assert.equal(res.stats.skippedShortCount, 1);
  assert.ok(res.stats.savedChars > 1000);
  assert.ok(res.stats.savedPct > 20);

  // Disabled mode passes through unchanged
  const off = maskOldToolResponsesForPrompt(contents, { enabled: false });
  assert.equal(off.stats.maskedCount, 0);
  assert.equal(off.contents, contents);

  // Accumulator tracks multi-round metrics
  const acc = createObservationMaskAccumulator();
  recordObservationMaskStats(acc, res.stats);
  assert.equal(acc.roundsEvaluated, 1);
  assert.equal(acc.roundsMasked, 1);
  assert.equal(acc.totalObservationsMasked, 2);
  assert.equal(acc.peakSavedPct, res.stats.savedPct);
});

test('runManagedToolLoop applies non-destructive observation masking to generateRound and streamFinalAnswer while preserving full contentsSnapshot', async () => {
  const seenGenerateRoundMasks = [];
  const maskEvents = [];
  let synthesisMaskedCount = 0;

  const result = await runManagedToolLoop({
    keys: ['dummy-test-key'],
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: [],
    contents: [{ role: 'user', parts: [{ text: 'Inspect 5 files and summarize.' }] }],
    systemInstruction: 'You are a test harness.',
    maxRounds: 6,
    enableObservationMasking: true,
    observationKeepLastTurns: 3,
    observationMaskMinChars: 480,
    enableSelfHealing: false,
    enableCheckpointElision: false,
    enablePlanCache: false,
    onObservationMasked: evt => {
      maskEvents.push(evt);
    },
    generateRound: async ({ contents, round }) => {
      const maskedInRound = contents.filter(turn =>
        (turn.parts || []).some(p => p?.functionResponse?.response?.result?.masked === true)
      ).length;
      seenGenerateRoundMasks.push({ round, maskedInRound });

      return {
        text: '',
        content: {
          role: 'model',
          parts: [{ functionCall: { id: `fc_${round}`, name: 'code_read_file', args: { path: `src/f${round}.ts` } } }],
        },
        functionCalls: [{ id: `fc_${round}`, name: 'code_read_file', args: { path: `src/f${round}.ts` } }],
      };
    },
    executeCallBatch: async ({ calls }) => ({
      paused: false,
      responseParts: calls.map(c => ({
        functionResponse: {
          id: c.id,
          name: c.name,
          response: {
            result: {
              ok: true,
              path: c.args.path,
              totalLines: 30,
              numberedContent: Array.from({ length: 30 }, (_, i) => `${i + 1} | const v_${c.id}_${i} = ${i};`).join('\n'),
            },
          },
        },
      })),
      traceSteps: [],
    }),
    streamFinalAnswer: async ({ contents }) => {
      synthesisMaskedCount = contents.filter(turn =>
        (turn.parts || []).some(p => p?.functionResponse?.response?.result?.masked === true)
      ).length;
      return 'Final masked synthesis';
    },
  });

  assert.equal(result.completed, true);
  assert.equal(result.text, 'Final masked synthesis');
  // By round 4 (4 tool turns completed -> 1 older than keepLastTurns=3)
  assert.ok(seenGenerateRoundMasks.some(x => x.round === 4 && x.maskedInRound >= 1), JSON.stringify(seenGenerateRoundMasks));
  // Final synthesis sees all 5 tool turns -> 2 older than keepLastTurns=3
  assert.ok(synthesisMaskedCount >= 2, `Expected >=2 masked turns in synthesis, got ${synthesisMaskedCount}`);
  assert.ok(maskEvents.length >= 2);
  assert.ok(result.observationMaskStats.totalObservationsMasked >= 3);
  assert.ok(result.observationMaskStats.totalSavedChars > 1000);

  // Non-destructive guarantee: persisted contentsSnapshot must retain full unmasked payloads
  const persisted = result.contentsSnapshot.toArray();
  const persistedToolTurns = persisted.filter(t => (t.parts || []).some(p => p?.functionResponse));
  assert.equal(persistedToolTurns.length, 5);
  for (const t of persistedToolTurns) {
    const r = t.parts[0].functionResponse.response.result;
    assert.equal(r.masked, undefined);
    assert.equal(typeof r.numberedContent, 'string');
  }
});

test('applyPatch pre-commit syntax gate rejects broken added files atomically', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-step2-patch-'));
  const baseDir = path.join(tmpRoot, 'workspaces');
  const dataDir = path.join(tmpRoot, 'data');
  const manager = createCodingSessionManager({ defaultBaseDir: baseDir, dataDir });

  try {
    const started = await manager.startSession({ workspaceId: 'ws_s2', title: 'Step 2 Patch Gate' });
    assert.equal(started.ok, true);
    const { session } = started;

    manager.writeFile({
      workspaceId: 'ws_s2',
      sessionId: session.sessionId,
      path: 'ok.mjs',
      content: 'export const val = 1;\n',
    });

    const badAddPatch = [
      '*** Begin Patch',
      '*** Update File: ok.mjs',
      '@@',
      '-export const val = 1;',
      '+export const val = 2;',
      '*** Add File: broken_new.mjs',
      '+export function oops(a, b { return a + b; }',
      '*** End Patch',
    ].join('\n');

    const res = manager.applyPatch({
      workspaceId: 'ws_s2',
      sessionId: session.sessionId,
      patch: badAddPatch,
    });
    assert.equal(res.ok, false);
    assert.equal(res.gated, true);
    assert.equal(fs.readFileSync(path.join(session.worktreeDir, 'ok.mjs'), 'utf8'), 'export const val = 1;\n');
    assert.equal(fs.existsSync(path.join(session.worktreeDir, 'broken_new.mjs')), false);
  } finally {
    manager.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
