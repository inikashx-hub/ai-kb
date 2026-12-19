import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  APC_SLOT_BINDER_MODEL,
  createAgenticPlanCache,
  bindPlanTemplateSlotsWithCascade,
} from '../web/lib/agentic-plan-cache-core.mjs';
import { runManagedToolLoop } from '../web/lib/managed-agent-harness.mjs';
import { createAgentRunStore } from '../server-runs.mjs';

test('APC integration: runtime_kv_state persists plan templates across store restarts and respects HITL approval pauses', async (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-apc-int-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const dbPath = path.join(tmpRoot, 'runs.sqlite');
  const kvKey = 'agentic_plan_cache:ws-apc-test';

  // Boot 1: Extract & persist a plan template via SQLite runtime_kv_state
  const store1 = createAgentRunStore({ dbPath });
  await store1.init();

  const cache1 = createAgenticPlanCache({
    persistFn: (state) => store1.setRuntimeKv(kvKey, state),
  });

  const rec = cache1.recordFromRun({
    workspaceId: 'ws-apc-test',
    routineId: 'rtn-daily-digest',
    allowedConnectors: ['workspace', 'sandbox'],
    taskQuery: 'Fetch calendar events for 2026-12-16 and save digest to digest/2026-12-16.md',
    executedCalls: [
      {
        toolName: 'ws_calendar_list_events',
        args: { dateFrom: '2026-12-16', maxResults: 15 },
        result: { events: [{ summary: 'Standup' }] },
        ok: true,
      },
      {
        toolName: 'vm_write_file',
        args: { path: 'digest/2026-12-16.md', content: '# Standup' },
        result: { ok: true, written: true },
        ok: true,
      },
    ],
    finalSuccess: true,
    latencyMs: 2800,
  });
  assert.equal(rec.created, true);
  await store1.flushPendingWrites?.();
  store1.close?.();

  // Boot 2: Hydrate fresh cache from SQLite KV and run through runManagedToolLoop HITL pause
  const store2 = createAgentRunStore({ dbPath });
  await store2.init();
  const savedKv = await store2.getRuntimeKvAsync(kvKey);
  assert.ok(savedKv);

  const cache2 = createAgenticPlanCache();
  cache2.loadState(savedKv);
  assert.equal(cache2.listTemplates({ workspaceId: 'ws-apc-test' }).length, 1);

  // Verify connector-scope enforcement: workspace-only must not match template requiring sandbox
  const restrictedLookup = cache2.lookup({
    workspaceId: 'ws-apc-test',
    routineId: 'rtn-daily-digest',
    allowedConnectors: ['workspace'],
    taskQuery: 'Fetch calendar events for 2026-12-17 and save digest to digest/2026-12-17.md',
  });
  assert.equal(restrictedLookup.matched, false);

  let hitApprovalGate = false;
  let genRoundCalled = false;
  const pausedRun = await runManagedToolLoop({
    keys: ['key-test'],
    workspaceId: 'ws-apc-test',
    routineId: 'rtn-daily-digest',
    allowedConnectors: ['workspace', 'sandbox'],
    planCache: cache2,
    taskQuery: 'Fetch calendar events for 2026-12-17 and save digest to digest/2026-12-17.md',
    toolDeclarations: [
      { name: 'ws_calendar_list_events', description: 'Calendar events', parameters: {} },
      { name: 'vm_write_file', description: 'Write file', parameters: {} },
    ],
    bindPlanSlots: ({ template, taskQuery }) =>
      bindPlanTemplateSlotsWithCascade({
        template,
        taskQuery,
        keys: ['key-test'],
        callGeminiJson: async () => ({
          canBind: true,
          slots: {
            dateFrom: '2026-12-17',
            maxResults: 15,
            path: 'digest/2026-12-17.md',
            content: '# Updated Digest',
          },
        }),
      }),
    generateRound: async () => {
      genRoundCalled = true;
      return { functionCalls: [], text: 'should not plan' };
    },
    executeCallBatch: async ({ calls }) => {
      // Simulate HITL approval gate pausing on mutating vm_write_file step
      const mutIdx = calls.findIndex((c) => c.name === 'vm_write_file');
      if (mutIdx >= 0) {
        hitApprovalGate = true;
        return {
          paused: true,
          pausedForApproval: true,
          approval: {
            toolName: 'vm_write_file',
            args: calls[mutIdx].args,
          },
        };
      }
      return { paused: false, responseParts: [] };
    },
  });

  assert.equal(hitApprovalGate, true);
  assert.equal(genRoundCalled, false);
  assert.equal(pausedRun.pausedForApproval, true);
  assert.equal(pausedRun.meta?.apcHit, true);
  assert.equal(pausedRun.apcResult?.binderModel, APC_SLOT_BINDER_MODEL);

  store2.close?.();
});
