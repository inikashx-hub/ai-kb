import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  FOCUS_TOOL_NAMES,
  consolidateFocusPhase,
  getFocusToolDeclarations,
  isFocusKnowledgeTurn,
  isFocusMemoryTool,
  normalizeFocusState,
  renderFocusKnowledgeBlockMarkdown,
  startFocusPhase,
} from '../web/lib/focus-compression-core.mjs';
import {
  buildLoopCheckpoint,
  hydrateCheckpointLoopContents,
} from '../web/lib/agent-loop-core.mjs';
import {
  RECAP_NODE_KINDS,
  buildOrUpdateContextGraph,
  selectContextFromGraph,
} from '../web/lib/recap-context-graph-core.mjs';
import { runManagedToolLoop } from '../web/lib/managed-agent-harness.mjs';
import { createAgentRunStore } from '../server-runs.mjs';
import { WorkspaceDO } from '../workers/worker-workspace/worker.mjs';

function makeTurnPair(toolName, args, result, { callId = '', roleText = '' } = {}) {
  const fc = { name: toolName, args, ...(callId ? { id: callId } : {}) };
  const fr = { functionResponse: { ...(callId ? { id: callId } : {}), name: toolName, response: { result } } };
  const modelParts = roleText ? [{ text: roleText }, { functionCall: fc }] : [{ functionCall: fc }];
  return [
    { role: 'model', parts: modelParts },
    { role: 'user', parts: [fr] },
  ];
}

function makeMockSqlStorage(sqliteDb) {
  return {
    exec(sqlText, ...params) {
      const trimmed = String(sqlText || '').trim();
      if (params.length === 0 && !/^\s*(SELECT|PRAGMA)\b/i.test(trimmed)) {
        sqliteDb.exec(trimmed);
        return { toArray: () => [] };
      }
      const stmt = sqliteDb.prepare(trimmed);
      if (/^\s*(SELECT|PRAGMA)\b/i.test(trimmed) || trimmed.toUpperCase().includes('RETURNING')) {
        const rows = stmt.all(...params);
        return { toArray: () => rows };
      }
      stmt.run(...params);
      return { toArray: () => [] };
    },
  };
}

function makeMemoryStorage() {
  const kv = new Map();
  let alarmAt = null;
  return {
    async get(key) { return kv.get(key); },
    async put(key, val) { kv.set(key, val); },
    async delete(key) { kv.delete(key); },
    async setAlarm(ms) { alarmAt = ms; },
    getAlarmValue() { return alarmAt; },
  };
}

test('focus-compression-core: brackets phases, prunes verbose raw tool logs, preserves user follow-ups and strict alternation', () => {
  const decls = getFocusToolDeclarations();
  assert.deepEqual(
    decls.map(d => d.name),
    ['start_focus', 'complete_focus', 'checkpoint_focus']
  );
  assert.equal(isFocusMemoryTool('start_focus'), true);
  assert.equal(isFocusMemoryTool('consolidate_phase'), true);
  assert.equal(isFocusMemoryTool('vm_read_file'), false);
  assert.ok(FOCUS_TOOL_NAMES.includes('checkpoint_focus'));

  const goal = { role: 'user', parts: [{ text: 'Refactor auth middleware and add regression tests.' }] };
  const contents = [goal];

  const startOut = startFocusPhase({
    args: {
      phaseLabel: 'Inspect existing auth & session files',
      objective: 'Locate JWT verification and workspace isolation checks',
      targetScope: ['server-auth.mjs', 'tests/auth.test.mjs'],
    },
    contents,
    round: 1,
  });
  assert.equal(startOut.result.ok, true);
  assert.equal(startOut.focusState.activePhase.phaseLabel, 'Inspect existing auth & session files');

  // Add verbose intermediate reads & a human user follow-up hint inside the bracket
  contents.push(...makeTurnPair('vm_read_file', { path: 'server-auth.mjs' }, { ok: true, content: 'a'.repeat(1800) }, { callId: 'c1' }));
  contents.push({ role: 'user', parts: [{ text: 'Make sure viewer role cannot mutate rules either.' }] });
  contents.push(...makeTurnPair('vm_exec', { command: 'node --test tests/auth.test.mjs' }, { ok: true, stdout: 'b'.repeat(1600) }, { callId: 'c2' }));

  const consOut = consolidateFocusPhase({
    focusState: startOut.focusState,
    toolName: 'complete_focus',
    args: {
      knowledgeSummary: 'Verified verifySessionToken checks workspaceId & viewer role at server-auth.mjs:88-112.',
      verifiedFacts: ['Viewer role is read-only', 'Tests currently pass 12/12'],
      fileRefs: ['server-auth.mjs', 'tests/auth.test.mjs'],
      outcome: 'succeeded',
    },
    contents,
    currentRound: 4,
  });

  assert.equal(consOut.compacted, true);
  assert.equal(consOut.prunedTurnCount, 4);
  assert.ok(consOut.prunedBytes > 3000);
  assert.equal(consOut.focusState.activePhase, null);
  assert.equal(consOut.focusState.knowledgeBlocks.length, 1);
  assert.equal(consOut.focusState.stats.phasesCompleted, 1);

  // Initial goal, <focus-knowledge> block, and human follow-up preserved
  assert.equal(consOut.contents[0].parts[0].text, goal.parts[0].text);
  assert.ok(consOut.contents.some(t => isFocusKnowledgeTurn(t)));
  assert.ok(consOut.contents.some(t => t.parts?.[0]?.text?.includes('viewer role cannot mutate rules')));
  // Raw verbose payloads pruned
  const serializedAfter = JSON.stringify(consOut.contents);
  assert.ok(!serializedAfter.includes('a'.repeat(400)));
  assert.ok(!serializedAfter.includes('b'.repeat(400)));

  // Strict alternating user / model roles
  for (let i = 1; i < consOut.contents.length; i++) {
    assert.notEqual(consOut.contents[i].role, consOut.contents[i - 1].role);
  }

  // Unresolved errors are preserved when outcome === 'partial' or 'blocked'
  const errContents = [
    goal,
    ...makeTurnPair('vm_exec', { command: 'npm test' }, { ok: false, error: 'TypeError: missing claim' }, { callId: 'e1' }),
    ...makeTurnPair('vm_read_file', { path: 'noise.txt' }, { ok: true, text: 'z'.repeat(900) }, { callId: 'r1' }),
  ];
  const partialOut = consolidateFocusPhase({
    focusState: consOut.focusState,
    toolName: 'checkpoint_focus',
    args: {
      phaseLabel: 'Reproduced claim failure',
      knowledgeSummary: 'Still hitting TypeError on missing claim.',
      outcome: 'partial',
    },
    contents: errContents,
    currentRound: 5,
  });
  const partialJson = JSON.stringify(partialOut.contents);
  assert.ok(partialJson.includes('TypeError: missing claim'));
  assert.ok(!partialJson.includes('z'.repeat(300)));
  assert.equal(partialOut.focusState.knowledgeBlocks.length, 2);
});

test('managed-agent-harness: exposes Focus tools automatically and prunes verbose reads immediately before compactionByteThreshold', async () => {
  const seenPrompts = [];
  const seenToolNamesPerRound = [];
  const focusEvents = [];
  const compactionEvents = [];
  const checkpoints = [];
  let roundCounter = 0;

  const loopRes = await runManagedToolLoop({
    keys: ['AIzaFakeTestKey1234567890'],
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: [],
    contents: [{ role: 'user', parts: [{ text: 'Investigate module A and module B, checkpoint after A, then summarize both.' }] }],
    toolDeclarations: [
      {
        name: 'vm_read_file',
        description: 'Read a file in workspace',
        parameters: { type: 'OBJECT', properties: { path: { type: 'STRING' } }, required: ['path'] },
      },
      {
        name: 'vm_exec',
        description: 'Run test command',
        parameters: { type: 'OBJECT', properties: { cmd: { type: 'STRING' } }, required: ['cmd'] },
      },
    ],
    compactionTurnThreshold: 40,
    compactionByteThreshold: 500_000, // Very high so passive compaction never fires
    onFocusConsolidated: evt => focusEvents.push(evt),
    onContextCompacted: evt => compactionEvents.push(evt),
    onRoundCheckpoint: cp => checkpoints.push(cp),
    generateRound: async ({ contents, toolDeclarations }) => {
      seenPrompts.push(contents);
      seenToolNamesPerRound.push(toolDeclarations.map(d => d.name));
      roundCounter += 1;

      if (roundCounter === 1) {
        return {
          functionCalls: [{ id: 'fc_1', name: 'start_focus', args: { phaseLabel: 'Explore Module A', objective: 'Read parser & run unit test' } }],
          text: '',
          content: { role: 'model', parts: [{ functionCall: { id: 'fc_1', name: 'start_focus', args: { phaseLabel: 'Explore Module A', objective: 'Read parser & run unit test' } } }] },
        };
      }
      if (roundCounter === 2) {
        return {
          functionCalls: [{ id: 'fc_2', name: 'vm_read_file', args: { path: 'src/modA.mjs' } }],
          text: '',
          content: { role: 'model', parts: [{ functionCall: { id: 'fc_2', name: 'vm_read_file', args: { path: 'src/modA.mjs' } } }] },
        };
      }
      if (roundCounter === 3) {
        return {
          functionCalls: [{ id: 'fc_3', name: 'vm_exec', args: { cmd: 'node --test modA.test.mjs' } }],
          text: '',
          content: { role: 'model', parts: [{ functionCall: { id: 'fc_3', name: 'vm_exec', args: { cmd: 'node --test modA.test.mjs' } } }] },
        };
      }
      if (roundCounter === 4) {
        return {
          functionCalls: [{
            id: 'fc_4',
            name: 'complete_focus',
            args: {
              knowledgeSummary: 'Module A exports parseConfig(raw) and passes 8/8 tests.',
              verifiedFacts: ['parseConfig validates port 1..65535'],
              fileRefs: ['src/modA.mjs', 'modA.test.mjs'],
              outcome: 'succeeded',
            },
          }],
          text: '',
          content: {
            role: 'model',
            parts: [{
              functionCall: {
                id: 'fc_4',
                name: 'complete_focus',
                args: {
                  knowledgeSummary: 'Module A exports parseConfig(raw) and passes 8/8 tests.',
                  verifiedFacts: ['parseConfig validates port 1..65535'],
                  fileRefs: ['src/modA.mjs', 'modA.test.mjs'],
                  outcome: 'succeeded',
                },
              },
            }],
          },
        };
      }
      if (roundCounter === 5) {
        // Test parallel mix of worker tool + one-shot checkpoint_focus in the same round!
        return {
          functionCalls: [
            { id: 'fc_5a', name: 'vm_read_file', args: { path: 'src/modB.mjs' } },
            {
              id: 'fc_5b',
              name: 'checkpoint_focus',
              args: {
                phaseLabel: 'Check Module B & consolidate',
                knowledgeSummary: 'Module B delegates directly to parseConfig.',
                fileRefs: ['src/modB.mjs'],
              },
            },
          ],
          text: '',
          content: {
            role: 'model',
            parts: [
              { functionCall: { id: 'fc_5a', name: 'vm_read_file', args: { path: 'src/modB.mjs' } } },
              {
                functionCall: {
                  id: 'fc_5b',
                  name: 'checkpoint_focus',
                  args: {
                    phaseLabel: 'Check Module B & consolidate',
                    knowledgeSummary: 'Module B delegates directly to parseConfig.',
                    fileRefs: ['src/modB.mjs'],
                  },
                },
              },
            ],
          },
        };
      }
      return {
        functionCalls: [],
        text: 'Both Module A and Module B verified and consolidated.',
        content: null,
      };
    },
    executeCallBatch: async ({ calls }) => {
      const responseParts = calls.map(c => {
        if (c.name === 'vm_read_file') {
          return {
            functionResponse: {
              id: c.id,
              name: c.name,
              response: { result: { ok: true, content: `VERBOSE_FILE_${c.args.path}_${'Q'.repeat(2400)}` } },
            },
          };
        }
        return {
          functionResponse: {
            id: c.id,
            name: c.name,
            response: { result: { ok: true, stdout: `VERBOSE_TEST_LOG_${'T'.repeat(2200)}` } },
          },
        };
      });
      return { paused: false, responseParts };
    },
  });

  assert.equal(loopRes.completed, true);
  assert.ok(loopRes.text.includes('Both Module A and Module B verified'));
  // Focus tools injected alongside caller tools
  for (const names of seenToolNamesPerRound) {
    assert.ok(names.includes('start_focus'));
    assert.ok(names.includes('complete_focus'));
    assert.ok(names.includes('checkpoint_focus'));
  }

  // After Round 4 complete_focus, Round 5 prompt must contain <focus-knowledge> and NOT the verbose Q/T logs from Rounds 2-3!
  const promptRound5Json = JSON.stringify(seenPrompts[4]);
  assert.ok(promptRound5Json.includes('<focus-knowledge>'));
  assert.ok(promptRound5Json.includes('Module A exports parseConfig(raw)'));
  assert.ok(!promptRound5Json.includes('VERBOSE_FILE_src/modA.mjs'));
  assert.ok(!promptRound5Json.includes('VERBOSE_TEST_LOG_'));

  // Focus events & focusState persisted on result & checkpoints
  assert.equal(focusEvents.length, 2);
  assert.ok(compactionEvents.some(e => e.stage === 'focus_phase' && e.compactorModel === 'focus-active-compression'));
  assert.equal(loopRes.focusState.knowledgeBlocks.length, 2);
  assert.ok(loopRes.focusState.stats.totalPrunedTurns >= 4);
  assert.equal(checkpoints.at(-1).focusState.knowledgeBlocks.length, 2);

  // Strict user/model alternation on every round prompt
  for (const turnList of seenPrompts) {
    for (let i = 1; i < turnList.length; i++) {
      assert.notEqual(turnList[i].role, turnList[i - 1].role);
    }
  }
});

test('agent-loop-core & recap-context-graph-core: checkpoint round-trips focusState and ReCAP preserves <focus-knowledge> anchors', () => {
  const focusState = normalizeFocusState({
    knowledgeBlocks: [
      {
        blockId: 'fk_1',
        phaseLabel: 'Audit DB migrations',
        summary: 'Verified focus_state_json column added across SQLite and Postgres.',
        verifiedFacts: ['Migration idempotent'],
        fileRefs: ['server-runs.mjs', 'server-postgres.mjs'],
        outcome: 'succeeded',
        startedRound: 0,
        completedRound: 2,
        prunedTurnCount: 6,
        prunedBytes: 4200,
      },
    ],
  });
  const knowledgeMd = renderFocusKnowledgeBlockMarkdown(focusState.knowledgeBlocks);
  const cp = buildLoopCheckpoint({
    runId: 'run-focus-cp-1',
    loopContents: [
      { role: 'user', parts: [{ text: 'Check migrations and continue.' }] },
      { role: 'model', parts: [{ text: knowledgeMd }] },
      { role: 'user', parts: [{ text: 'Now check Worker DO.' }] },
    ],
    focusState,
  });

  assert.equal(cp.focusState.knowledgeBlocks.length, 1);
  const hydrated = hydrateCheckpointLoopContents(cp);
  assert.equal(hydrated.focusState.knowledgeBlocks.length, 1);
  assert.equal(hydrated.focusState.knowledgeBlocks[0].phaseLabel, 'Audit DB migrations');

  // ReCAP classifies <focus-knowledge> turn as SUMMARY_ANCHOR and retains it even under tight token budget
  const bloatedTurns = [
    { role: 'user', parts: [{ text: 'Check migrations and continue.' }] },
    { role: 'model', parts: [{ text: knowledgeMd }] },
    ...Array.from({ length: 12 }, (_, i) =>
      makeTurnPair('search_kb_hybrid', { query: `filler-${i}` }, { ok: true, note: `F_${i}_${'x'.repeat(500)}` }, { callId: `f${i}` })
    ).flat(),
  ];
  const graph = buildOrUpdateContextGraph(bloatedTurns, { runId: 'run-focus-cp-1' });
  const fkNode = graph.nodes.find(n => n.turnIdx === 1);
  assert.equal(fkNode.kind, RECAP_NODE_KINDS.SUMMARY_ANCHOR);

  const sel = selectContextFromGraph({
    graph,
    contents: bloatedTurns,
    maxTokens: 1200,
    keepRecentTurns: 4,
    taskQuery: 'verify worker migrations',
  });
  assert.ok(sel.contents.some(t => isFocusKnowledgeTurn(t)));
});

test('server-runs: persists focus_state_json and serves getRunFocusMemory', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-focus-runs-'));
  const dbPath = path.join(tmpDir, 'runs.db');
  const store = createAgentRunStore({ dbPath });
  store.init();

  try {
    const focusState = normalizeFocusState({
      knowledgeBlocks: [
        {
          blockId: 'fk_store_1',
          phaseLabel: 'Backend scan',
          summary: 'Mapped run store SQLite and PG schemas.',
          fileRefs: ['server-runs.mjs'],
          outcome: 'succeeded',
          prunedTurnCount: 4,
          prunedBytes: 2800,
        },
      ],
    });
    const run = store.createRun({
      runId: 'run_focus_persist_1',
      workspaceId: 'ws_alpha',
      kind: 'chat',
      modelUsed: 'gemini-4-hydrogen',
      checkpoint: {
        loopContents: [{ role: 'user', parts: [{ text: 'Scan backend' }] }],
        focusState,
      },
      focusState,
    });
    assert.equal(run.focusState.knowledgeBlocks.length, 1);

    const fm = store.getRunFocusMemory('run_focus_persist_1');
    assert.equal(fm.ok, true);
    assert.equal(fm.source, 'persisted');
    assert.equal(fm.focusState.knowledgeBlocks[0].blockId, 'fk_store_1');
    assert.ok(fm.knowledgeMarkdown.includes('<focus-knowledge>'));
    assert.ok(fm.knowledgeMarkdown.includes('Mapped run store SQLite and PG schemas.'));

    // Update with a second completed phase
    const updatedFocus = normalizeFocusState({
      knowledgeBlocks: [
        ...focusState.knowledgeBlocks,
        {
          blockId: 'fk_store_2',
          phaseLabel: 'Tests pass',
          summary: 'All 419 tests green.',
          outcome: 'succeeded',
          prunedTurnCount: 2,
          prunedBytes: 1500,
        },
      ],
    });
    store.updateRunState('run_focus_persist_1', 'completed', { focusState: updatedFocus });
    const fm2 = store.getRunFocusMemory('run_focus_persist_1');
    assert.equal(fm2.focusState.knowledgeBlocks.length, 2);
    assert.equal(fm2.focusState.stats.phasesCompleted, 2);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('WorkspaceDO: persists focus_state_json and serves GET /api/edge/runs/:runId/focus-memory', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-do-focus-'));
  const sqliteDb = new DatabaseSync(path.join(tmpDir, 'do.sqlite'));
  const state = {
    storage: {
      ...makeMemoryStorage(),
      sql: makeMockSqlStorage(sqliteDb),
    },
    waitUntil: () => {},
  };
  const env = { WORKSPACE_AUTH_SECRET: 'focus-secret-xyz', EDGE_SHARED_SECRET: 'focus-secret-xyz' };

  try {
    const worker = new WorkspaceDO(state, env);
    const jobId = 'job_edge_focus_1';
    const runId = worker.ensureDurableRunForJob({ jobId, threadId: 't_1', kind: 'chat', sandboxMode: 'cloud_vm' });

    const focusState = normalizeFocusState({
      knowledgeBlocks: [
        {
          blockId: 'fk_do_1',
          phaseLabel: 'Edge DO check',
          summary: 'Validated DO Focus state endpoint and SQLite persistence.',
          fileRefs: ['workers/worker-workspace/worker.mjs'],
          outcome: 'succeeded',
          prunedTurnCount: 6,
          prunedBytes: 5100,
        },
      ],
    });
    worker.updateDurableRun(runId, 'running', { focusState });

    const res = await worker.fetch(
      new Request(`https://edge.local/api/edge/runs/${runId}/focus-memory`, {
        method: 'GET',
        headers: { Authorization: 'Bearer focus-secret-xyz' },
      })
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.source, 'persisted');
    assert.equal(data.focusState.knowledgeBlocks.length, 1);
    assert.equal(data.focusState.knowledgeBlocks[0].blockId, 'fk_do_1');
    assert.ok(data.knowledgeMarkdown.includes('Validated DO Focus state endpoint'));
  } finally {
    sqliteDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
