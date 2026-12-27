import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SELF_HEALING_VERSION,
  createSelfHealingController,
  normalizeSelfHealingState,
} from '../web/lib/self-healing-core.mjs';
import {
  wrapExecuteCallBatchWithSelfHealing,
  wrapExecuteCallBatchWithSpeculativeCache,
  createSpeculativeToolCache,
} from '../web/lib/managed-agent-harness.mjs';
import {
  buildLoopCheckpoint,
  hydrateCheckpointLoopContents,
} from '../web/lib/agent-loop-core.mjs';

test('Self-Healing JS bridge: speculative cache + self-healing composition caches only verified healed results', async () => {
  const speculativeCache = createSpeculativeToolCache();
  const controller = createSelfHealingController({ backoffMs: [0, 0] });
  const events = [];
  let rawExecCalls = 0;

  const decls = [
    {
      name: 'ws_drive_search_files',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['limit', 'sortOrder'],
        properties: {
          limit: { type: 'integer' },
          sortOrder: { type: 'string', enum: ['ASC', 'DESC'] },
          q: { type: 'string' },
        },
      },
    },
  ];

  const baseExec = async ({ calls }) => {
    rawExecCalls += 1;
    const c = calls[0];
    if (typeof c.args.limit !== 'number' || c.args.sortOrder !== 'DESC') {
      return {
        paused: false,
        responseParts: [{
          functionResponse: {
            id: c.id,
            name: c.name,
            response: { result: { error: '422 invalid args: limit must be integer' } },
          },
        }],
      };
    }
    return {
      paused: false,
      responseParts: [{
        functionResponse: {
          id: c.id,
          name: c.name,
          response: { result: { ok: true, items: ['spec.pdf'] } },
        },
      }],
    };
  };

  // Exact production composition order: self-healing inside speculative cache
  const withSelfHealing = wrapExecuteCallBatchWithSelfHealing({
    executeCallBatch: baseExec,
    controller,
    toolDeclarations: decls,
    sleepFn: async () => {},
    onSelfHealingEvent: (evt) => events.push(evt),
  });
  const composed = wrapExecuteCallBatchWithSpeculativeCache({
    executeCallBatch: withSelfHealing,
    speculativeCache,
    workspaceId: 'ws-heal-int',
  });

  // 1. First invocation fails validation with snake_case + string int -> heals in-loop -> verified result returned
  const firstOut = await composed({
    round: 1,
    calls: [{ id: 'c1', name: 'ws_drive_search_files', args: { q: 'spec', limit: '5', sort_order: 'desc' } }],
  });
  assert.equal(rawExecCalls, 2);
  const firstRes = firstOut.responseParts[0].functionResponse.response.result;
  assert.equal(firstRes.ok, true);
  assert.equal(firstRes._selfHealing?.state, 'healed');
  assert.equal(firstRes._selfHealing?.version, SELF_HEALING_VERSION);
  assert.ok(events.some((e) => e.state === 'detect'));
  assert.ok(events.some((e) => e.state === 'repair'));
  assert.ok(events.some((e) => e.state === 'healed'));

  // 2. Transient timeout on read-only call heals with bounded backoff and then hits cache on repeat canonical call
  let flaked = false;
  const timeoutExec = wrapExecuteCallBatchWithSpeculativeCache({
    executeCallBatch: wrapExecuteCallBatchWithSelfHealing({
      executeCallBatch: async ({ calls }) => {
        const c = calls[0];
        if (!flaked) {
          flaked = true;
          return {
            paused: false,
            responseParts: [{
              functionResponse: {
                id: c.id,
                name: c.name,
                response: { result: { httpStatus: 503, error: '503 Service Unavailable' } },
              },
            }],
          };
        }
        return {
          paused: false,
          responseParts: [{
            functionResponse: {
              id: c.id,
              name: c.name,
              response: { result: { ok: true, items: ['canonical.pdf'] } },
            },
          }],
        };
      },
      controller,
      toolDeclarations: decls,
      sleepFn: async () => {},
    }),
    speculativeCache,
    workspaceId: 'ws-heal-int-2',
  });

  const retryOut = await timeoutExec({
    round: 2,
    calls: [{ id: 'c2', name: 'ws_drive_search_files', args: { q: 'canon', limit: 5, sortOrder: 'DESC' } }],
  });
  assert.equal(flaked, true);
  assert.equal(retryOut.responseParts[0].functionResponse.response.result.ok, true);
  assert.equal(retryOut.responseParts[0].functionResponse.response.result._selfHealing?.category, 'transient_timeout');

  // Repeat call hits speculative cache (no extra raw failure/heal cycle)
  const beforeCachedStats = controller.getStats();
  const cachedOut = await timeoutExec({
    round: 3,
    calls: [{ id: 'c3', name: 'ws_drive_search_files', args: { q: 'canon', limit: 5, sortOrder: 'DESC' } }],
  });
  assert.equal(cachedOut.responseParts[0].functionResponse.response.result.ok, true);
  assert.equal(cachedOut.responseParts[0].functionResponse.response.result.cacheHit, true);
  assert.equal(controller.getStats().detectedCount, beforeCachedStats.detectedCount);
});

test('Self-Healing JS bridge: preserves human-confirmed HITL resume actions and roundtrips checkpoint state', async () => {
  const controller = createSelfHealingController({
    maxAttemptsPerCall: 2,
    maxAttemptsPerRun: 6,
    maxRepairTokenBudget: 900,
  });

  let callCount = 0;
  const wrapped = wrapExecuteCallBatchWithSelfHealing({
    executeCallBatch: async ({ calls }) => {
      callCount += 1;
      return {
        paused: false,
        responseParts: [{
          functionResponse: {
            id: calls[0].id,
            name: calls[0].name,
            response: { result: { error: '400 validation error' } },
          },
        }],
      };
    },
    controller,
    toolDeclarations: [{
      name: 'ws_gmail_send_message',
      parameters: { type: 'object', properties: { limit: { type: 'integer' } } },
    }],
    sleepFn: async () => {},
  });

  // Resumed first call with human forceDecision MUST NOT be retried or mutated
  const resumedOut = await wrapped({
    round: 1,
    isFirstResumed: true,
    forceDecision: { approved: true, actionId: 'act-1' },
    calls: [{ id: 'fc-hitl', name: 'ws_gmail_send_message', args: { limit: '3' } }],
  });
  assert.equal(callCount, 1);
  assert.equal(resumedOut.selfHealingStats.detectedCount, 0);

  // Trigger one normal failure + exhaustion to populate controller state
  controller.recordDetected({
    toolName: 'mcp__slack__post',
    callKey: 'k-drift',
    connectorId: 'mcp:slack',
    category: 'schema_drift',
    round: 2,
    compactError: 'Unknown field',
  });
  controller.recordExhausted({
    toolName: 'mcp__slack__post',
    callKey: 'k-drift',
    connectorId: 'mcp:slack',
    category: 'schema_drift',
    round: 2,
    reason: 'no_repairable_drift_changes',
  });

  const cp = buildLoopCheckpoint({
    contents: [{ role: 'user', parts: [{ text: 'hello' }] }],
    round: 2,
    selfHealingState: controller.exportState(),
  });
  assert.ok(cp.selfHealingState);
  assert.equal(cp.selfHealingState.stats.detectedCount, 1);
  assert.equal(cp.selfHealingState.driftCountsByConnector['mcp:slack'], 1);

  const hydrated = hydrateCheckpointLoopContents(cp);
  assert.ok(hydrated.selfHealingState);
  assert.equal(hydrated.selfHealingState.stats.detectedCount, 1);
  const renormalized = normalizeSelfHealingState(hydrated.selfHealingState);
  assert.equal(renormalized.driftCountsByConnector['mcp:slack'], 1);
});
