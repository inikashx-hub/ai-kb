import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DTOC_TOOL_NAME,
  RESTORE_TOOL_OUTPUT_DECLARATION,
  compressToolOutputsToPlaceholders,
  normalizeDtocState,
  renderDtocCompactionManifest,
  resolveDtocRestoration,
} from '../web/lib/dtoc-placeholders-core.mjs';
import {
  PTC_FORBIDDEN_NESTED_TOOLS,
} from '../web/lib/iptc-core.mjs';
import {
  READ_ONLY_AGENT_TOOLS,
} from '../web/lib/checkpoint-elision-core.mjs';
import {
  applyRollingCompaction,
  buildLoopCheckpoint,
  classifyKnowledgeTriageTier,
  hydrateCheckpointLoopContents,
  prepareCompactedLoopContext,
} from '../web/lib/agent-loop-core.mjs';
import { createAgentRunStore } from '../server-runs.mjs';
import { WorkspaceDO } from '../workers/worker-workspace/worker.mjs';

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

test('dtoc-placeholders-core: ESM shims, I-PTC exclusion, and Crab read-only classification align', () => {
  assert.equal(DTOC_TOOL_NAME, 'restore_tool_output');
  assert.equal(RESTORE_TOOL_OUTPUT_DECLARATION.name, 'restore_tool_output');
  assert.equal(PTC_FORBIDDEN_NESTED_TOOLS.has('restore_tool_output'), true);
  assert.equal(READ_ONLY_AGENT_TOOLS.has('restore_tool_output'), true);
});

test('server-runs: persists dtoc_state_json, serves getRunDtocPlaceholders, and enforces allowLargeSlice on artifacts', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-dtoc-runs-'));
  const dbPath = path.join(tmpDir, 'runs.db');
  const store = createAgentRunStore({ dbPath });
  store.init();

  try {
    const dtocState = normalizeDtocState({
      entries: {
        dtoc_srv_1: {
          placeholderId: 'dtoc_srv_1',
          artifactId: 'art_dtoc_big_1',
          toolName: 'search_kb_hybrid',
          format: 'json',
          bytes: 90_000,
          placeholderBytes: 210,
          lineCount: 1200,
          shapeSummary: 'JSON keys=[items, total]',
          status: 'placeholder',
          confidentiality: 'internal',
          integrity: 'trusted_internal',
        },
      },
    });

    const run = store.createRun({
      runId: 'run_dtoc_persist_1',
      workspaceId: 'ws_dtoc',
      kind: 'chat',
      modelUsed: 'gemini-4-hydrogen',
      checkpoint: {
        loopContents: [{ role: 'user', parts: [{ text: 'Check DTOC persistence' }] }],
        dtocState,
      },
      dtocState,
    });
    assert.ok(run.dtocState.entries.dtoc_srv_1);

    const dto = store.getRunDtocPlaceholders('run_dtoc_persist_1');
    assert.equal(dto.ok, true);
    assert.equal(dto.source, 'persisted');
    assert.equal(dto.dtocState.entries.dtoc_srv_1.artifactId, 'art_dtoc_big_1');
    assert.ok(dto.manifestMarkdown.includes('<dtoc-placeholders'));
    assert.ok(dto.manifestMarkdown.includes('</dtoc-placeholders>'));

    // Save a 90KB artifact and verify normal slice cap (32k) vs DTOC allowLargeSlice (256k)
    const bigJson = JSON.stringify({
      ok: true,
      items: Array.from({ length: 1200 }, (_, i) => ({ id: i, tag: `tag-${i}`, pad: 'A'.repeat(40) })),
    });
    store.saveArtifact({
      artifactId: 'art_dtoc_big_1',
      runId: 'run_dtoc_persist_1',
      workspaceId: 'ws_dtoc',
      toolName: 'search_kb_hybrid',
      content: bigJson,
    });

    const normalRead = store.getArtifact('art_dtoc_big_1', {
      runId: 'run_dtoc_persist_1',
      offsetChars: 0,
      maxChars: 120_000,
    });
    assert.equal(normalRead.ok, true);
    assert.equal(normalRead.returnedChars, 32_000);
    assert.equal(normalRead.hasMore, true);

    const restored = await resolveDtocRestoration({
      dtocState,
      args: { placeholderId: 'dtoc_srv_1', jsonPath: 'items[1150].tag' },
      fetchArtifactFn: (artId, opts) => store.getArtifactAsync(artId, opts),
      runId: 'run_dtoc_persist_1',
      currentRound: 3,
    });
    assert.equal(restored.ok, true);
    assert.ok(restored.content.includes('tag-1150'));

    store.updateRunState('run_dtoc_persist_1', 'completed', { dtocState: restored.dtocState });
    const dto2 = store.getRunDtocPlaceholders('run_dtoc_persist_1');
    assert.equal(dto2.dtocState.entries.dtoc_srv_1.status, 'restored');
    assert.equal(dto2.dtocState.stats.totalRestorations, 1);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('WorkspaceDO: persists dtoc_state_json, supports allowLargeSlice, and serves GET /api/edge/runs/:runId/dtoc-placeholders', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-do-dtoc-'));
  const sqliteDb = new DatabaseSync(path.join(tmpDir, 'do.sqlite'));
  const state = {
    storage: {
      ...makeMemoryStorage(),
      sql: makeMockSqlStorage(sqliteDb),
    },
    waitUntil: () => {},
  };
  const env = { WORKSPACE_AUTH_SECRET: 'dtoc-secret-xyz', EDGE_SHARED_SECRET: 'dtoc-secret-xyz' };

  try {
    const worker = new WorkspaceDO(state, env);
    const jobId = 'job_edge_dtoc_1';
    const runId = worker.ensureDurableRunForJob({ jobId, threadId: 't_dtoc_1', kind: 'chat', sandboxMode: 'cloud_vm' });

    const bigText = Array.from({ length: 600 }, (_, i) => `row-${i}: ${'Z'.repeat(60)}`).join('\n');
    await worker.saveRunArtifact({
      artifactId: 'art_do_dtoc_1',
      runId,
      toolName: 'vm_exec',
      content: bigText,
    });

    const capped = worker.getRunArtifact('art_do_dtoc_1', { runId, maxChars: 60_000 });
    assert.equal(capped.ok, true);
    assert.equal(capped.returnedChars, 20_000);

    const uncapped = worker.getRunArtifact('art_do_dtoc_1', { runId, maxChars: 60_000, allowLargeSlice: true });
    assert.equal(uncapped.ok, true);
    assert.equal(uncapped.returnedChars, bigText.length);

    const dtocState = normalizeDtocState({
      entries: {
        dtoc_do_1: {
          placeholderId: 'dtoc_do_1',
          artifactId: 'art_do_dtoc_1',
          toolName: 'vm_exec',
          format: 'text',
          bytes: bigText.length,
          placeholderBytes: 185,
          lineCount: 600,
          shapeSummary: 'text lines=600',
          status: 'placeholder',
        },
      },
    });
    worker.updateDurableRun(runId, 'running', { dtocState });

    const res = await worker.fetch(
      new Request(`https://edge.local/api/edge/runs/${runId}/dtoc-placeholders`, {
        method: 'GET',
        headers: { Authorization: 'Bearer dtoc-secret-xyz' },
      })
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.source, 'persisted');
    assert.equal(data.dtocState.entries.dtoc_do_1.artifactId, 'art_do_dtoc_1');
    assert.ok(data.manifestMarkdown.includes('<dtoc-placeholders'));
    assert.ok(data.manifestMarkdown.includes('</dtoc-placeholders>'));

    // Also verify buildLoopCheckpoint + compressToolOutputsToPlaceholders ESM compatibility
    const comp = await compressToolOutputsToPlaceholders(
      [
        { role: 'model', parts: [{ functionCall: { id: 'w1', name: 'vm_exec', args: { cmd: 'cat log' } } }] },
        { role: 'user', parts: [{ functionResponse: { id: 'w1', name: 'vm_exec', response: { result: { ok: true, output: bigText } } } }] },
      ],
      {
        runId,
        saveArtifactFn: (art) => worker.saveRunArtifact({ ...art, runId }),
      }
    );
    assert.equal(comp.offloadedCount, 1);
    const cp = buildLoopCheckpoint({ runId, loopContents: comp.contents, dtocState: comp.dtocState });
    const hyd = hydrateCheckpointLoopContents(cp);
    assert.equal(Object.keys(hyd.dtocState.entries).length, 1);
    assert.ok(renderDtocCompactionManifest(hyd.dtocState).includes('vm_exec'));
  } finally {
    sqliteDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('agent-loop-core: Knowledge Triage pins INVARIANT code_plan verbatim, structures EVIDENCE, and offloads EPHEMERAL dumps to DTOC pointers', async () => {
  const turns = [
    { role: 'user', parts: [{ text: 'Fix bug in src/router.ts and keep API backward compatible.' }] },
    // INVARIANT pair: code_plan
    {
      role: 'model',
      parts: [{ functionCall: { id: 'call_plan_1', name: 'code_plan', args: { goal: 'Fix null route', targetFiles: ['src/router.ts'] } } }],
    },
    {
      role: 'user',
      parts: [{ functionResponse: { id: 'call_plan_1', name: 'code_plan', response: { result: { ok: true, planId: 'plan_router_1', invariants: ['never remove /health'] } } } }],
    },
    // EPHEMERAL pair: large code_grep dump
    {
      role: 'model',
      parts: [{ functionCall: { id: 'call_grep_1', name: 'code_grep', args: { pattern: 'route' } } }],
    },
    {
      role: 'user',
      parts: [{
        functionResponse: {
          id: 'call_grep_1',
          name: 'code_grep',
          response: { result: { ok: true, matches: Array.from({ length: 24 }, (_, i) => `src/file_${i}.ts:${i + 1}: route()`) } },
        },
      }],
    },
    // EVIDENCE pair: failing code_exec test trace
    {
      role: 'model',
      parts: [{ functionCall: { id: 'call_exec_1', name: 'code_exec', args: { command: 'node --test' } } }],
    },
    {
      role: 'user',
      parts: [{
        functionResponse: {
          id: 'call_exec_1',
          name: 'code_exec',
          response: {
            result: {
              ok: false,
              exitCode: 1,
              stderr: 'AssertionError: route mismatch\n  at handleRoute (src/router.ts:45:7)\nFAIL tests/router.test.mjs',
            },
          },
        },
      }],
    },
  ];
  // Pad recent turns
  for (let i = 0; i < 6; i += 1) {
    turns.push({ role: i % 2 === 0 ? 'model' : 'user', parts: [{ text: `Recent step ${i}` }] });
  }

  assert.equal(classifyKnowledgeTriageTier(turns[2], 2).tier, 'INVARIANT');
  assert.equal(classifyKnowledgeTriageTier(turns[4], 4).tier, 'EPHEMERAL');
  assert.equal(classifyKnowledgeTriageTier(turns[6], 6).tier, 'EVIDENCE');

  // 1. Direct applyRollingCompaction preserves INVARIANT code_plan pair verbatim & extracts <evidence-records>
  const rolled = applyRollingCompaction({ contents: turns, keepRecentTurns: 4 });
  assert.equal(rolled.compacted, true);
  assert.ok(rolled.triageStats.pinnedInvariantCount >= 3);
  assert.ok(rolled.triageStats.decomposedEvidenceCount >= 1);
  assert.ok(JSON.stringify(rolled.contents).includes('plan_router_1'), 'code_plan INVARIANT must stay pinned verbatim');
  assert.ok(rolled.compactionSummary.includes('<evidence-records'), 'EVIDENCE failure must decompose into <evidence-records>');
  assert.ok(rolled.compactionSummary.includes('src/router.ts:45:7'));

  // 2. Full prepareCompactedLoopContext offloads folded EPHEMERAL code_grep to DTOC & persists artifact
  const storedArtifacts = new Map();
  const prep = await prepareCompactedLoopContext({
    contents: turns,
    runId: 'run_kt_loop_1',
    workspaceId: 'ws_kt_1',
    compactionMode: 'rolling',
    turnThreshold: 8,
    keepRecentTurns: 4,
    dtocCompactMinBytes: 180,
    saveArtifactFn: async art => {
      storedArtifacts.set(art.artifactId, art.content);
    },
  });
  assert.equal(prep.compacted, true);
  assert.ok(prep.dtocCompactedPlaceholdersCount >= 1);
  assert.ok(prep.dtocManifest.includes('code_grep'));
  assert.ok(prep.compactionSummary.includes('<evidence-records'));
  assert.ok(JSON.stringify(prep.contents).includes('plan_router_1'));

  const grepPid = Object.keys(prep.dtocState.entries).find(k => prep.dtocState.entries[k].toolName === 'code_grep');
  assert.ok(grepPid, 'code_grep EPHEMERAL payload must have DTOC placeholder entry');
  const restored = await resolveDtocRestoration({
    dtocState: prep.dtocState,
    args: { placeholderId: grepPid },
    fetchArtifactFn: async artId => ({ ok: true, content: storedArtifacts.get(artId) || '' }),
    runId: 'run_kt_loop_1',
    currentRound: 2,
  });
  assert.equal(restored.ok, true);
  assert.ok(restored.content.includes('src/file_23.ts:24'));
});
