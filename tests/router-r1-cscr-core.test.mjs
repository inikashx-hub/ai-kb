import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CSCR_DIM,
  STEP_ROLES,
  l2Normalize,
  cosineSimilarity,
  inspectLastTurnToolSignals,
  classifyRoundStepRole,
  encodeStepPromptContrastive,
  createCscrRouter,
} from '../web/lib/router-r1-cscr-core.mjs';
import { createPilotBanditRouter } from '../web/lib/pilot-bandit-router-core.mjs';
import {
  DEFAULT_FALLBACK_TEXT_MODELS,
  DEFAULT_PRIMARY_TEXT_MODEL,
  planProactiveModelCascade,
} from '../web/lib/gemini-cascade-core.mjs';
import { runManagedToolLoop } from '../web/lib/managed-agent-harness.mjs';

test('l2Normalize produces unit vector and cosineSimilarity stays bounded', () => {
  const unit = l2Normalize([3, 4, 0, 0]);
  const norm = Math.sqrt(unit.reduce((acc, v) => acc + v * v, 0));
  assert.ok(Math.abs(norm - 1) < 1e-4);
  assert.ok(Math.abs(cosineSimilarity(unit, unit) - 1) < 1e-4);

  const zeroNorm = l2Normalize([0, 0, 0, 0]);
  assert.equal(zeroNorm[0], 1);
});

test('classifyRoundStepRole accurately identifies multi-round Router-R1 step roles', () => {
  // 1. Coordinator or multi-tool initial planning -> PLANNING
  const planRole = classifyRoundStepRole({
    round: 0,
    activeContents: [{ role: 'user', parts: [{ text: 'Analyze and compare the 3 research papers' }] }],
    toolDeclarations: [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }],
    taskQuery: 'Analyze and compare the 3 research papers',
  });
  assert.equal(planRole.stepRole, STEP_ROLES.PLANNING);
  assert.equal(planRole.recommendedTier, 'frontier');
  assert.equal(planRole.allowDowngrade, false);

  // 2. Clean intermediate tool response -> TOOL_OUTPUT_PARSING
  const parseRole = classifyRoundStepRole({
    round: 1,
    activeContents: [
      { role: 'user', parts: [{ text: 'Find notes on Fides IFC' }] },
      { role: 'model', parts: [{ functionCall: { name: 'search_kb_hybrid', args: { query: 'Fides IFC' } } }] },
      {
        role: 'user',
        parts: [
          {
            functionResponse: {
              id: 'call_1',
              name: 'search_kb_hybrid',
              response: { result: { ok: true, hits: [{ title: 'Fides IFC', snippet: 'Dynamic lattice labels' }] } },
            },
          },
        ],
      },
    ],
    taskQuery: 'Find notes on Fides IFC',
  });
  assert.equal(parseRole.stepRole, STEP_ROLES.TOOL_OUTPUT_PARSING);
  assert.equal(parseRole.recommendedTier, 'flash_lite');
  assert.equal(parseRole.allowDowngrade, true);

  // 3. Schema / invalid argument error -> SCHEMA_REPAIR
  const schemaRole = classifyRoundStepRole({
    round: 2,
    activeContents: [
      { role: 'user', parts: [{ text: 'Write summary' }] },
      { role: 'model', parts: [{ functionCall: { name: 'kb_write_note', args: {} } }] },
      {
        role: 'user',
        parts: [
          {
            functionResponse: {
              id: 'call_2',
              name: 'kb_write_note',
              response: { result: { ok: false, error: 'Invalid argument: missing field "path" required by schema' } },
            },
          },
        ],
      },
    ],
    taskQuery: 'Write summary',
  });
  assert.equal(schemaRole.stepRole, STEP_ROLES.SCHEMA_REPAIR);
  assert.equal(schemaRole.recommendedTier, 'flash_lite');
  assert.equal(schemaRole.allowDowngrade, true);

  // 4. Deep execution failure / repeated errors -> ERROR_RECOVERY
  const recoveryRole = classifyRoundStepRole({
    round: 3,
    activeContents: [
      { role: 'user', parts: [{ text: 'Run test suite' }] },
      {
        role: 'user',
        parts: [
          { functionResponse: { id: 'c1', name: 'vm_exec', response: { result: { ok: false, exitCode: 1, error: 'Assertion failed' } } } },
        ],
      },
      {
        role: 'user',
        parts: [
          { functionResponse: { id: 'c2', name: 'vm_exec', response: { result: { ok: false, exitCode: 2, error: 'Segmentation fault in worker' } } } },
        ],
      },
    ],
    taskQuery: 'Fix runtime crash',
  });
  assert.equal(recoveryRole.stepRole, STEP_ROLES.ERROR_RECOVERY);
  assert.equal(recoveryRole.recommendedTier, 'frontier');
  assert.equal(recoveryRole.forceEscalate, true);

  // 5. Code synthesis intent on round 0 or vm_ tools -> CODE_SYNTHESIS
  const codeRole = classifyRoundStepRole({
    round: 0,
    activeContents: [{ role: 'user', parts: [{ text: 'Implement a TypeScript parser endpoint and compile unit tests' }] }],
    taskQuery: 'Implement a TypeScript parser endpoint and compile unit tests',
  });
  assert.equal(codeRole.stepRole, STEP_ROLES.CODE_SYNTHESIS);
  assert.equal(codeRole.recommendedTier, 'frontier');

  // 6. Final synthesis -> AGGREGATION_SYNTHESIS
  const synthRole = classifyRoundStepRole({
    round: 4,
    isFinalSynthesis: true,
    taskQuery: 'Summarize everything',
  });
  assert.equal(synthRole.stepRole, STEP_ROLES.AGGREGATION_SYNTHESIS);
  assert.equal(synthRole.recommendedTier, 'frontier');
  assert.equal(synthRole.forceEscalate, true);

  const diag = inspectLastTurnToolSignals(recoveryRole.diagnostics ? [] : []);
  assert.equal(diag.hasLastToolResponses, false);
});

test('encodeStepPromptContrastive projects into unit-length 12D contrastive space', () => {
  const zSchema = encodeStepPromptContrastive({
    stepRole: STEP_ROLES.SCHEMA_REPAIR,
    round: 2,
    quotaPressure: 0.2,
  });
  const zCode = encodeStepPromptContrastive({
    stepRole: STEP_ROLES.CODE_SYNTHESIS,
    round: 0,
    taskQuery: 'Implement TypeScript AST compiler',
    quotaPressure: 0.1,
  });

  assert.equal(zSchema.length, CSCR_DIM);
  assert.equal(zCode.length, CSCR_DIM);
  assert.ok(zSchema[3] > zCode[3], 'schema_repair dimension dominates schema prompt');
  assert.ok(zCode[1] > zSchema[1], 'code_synthesis dimension dominates code prompt');
});

test('createCscrRouter learns via InfoNCE prototype pull/push + k-NN and persists state', () => {
  let savedState = null;
  const router = createCscrRouter({
    persistFn: s => {
      savedState = s;
    },
  });

  const candidates = [DEFAULT_PRIMARY_TEXT_MODEL, ...DEFAULT_FALLBACK_TEXT_MODELS];

  // Clean tool-output parsing prefers flash-lite even at zero quota pressure
  const parseDecision = router.routeStep({
    primaryModel: DEFAULT_PRIMARY_TEXT_MODEL,
    fallbackModels: DEFAULT_FALLBACK_TEXT_MODELS,
    round: 1,
    activeContents: [
      { role: 'user', parts: [{ text: 'Search KB' }] },
      { role: 'model', parts: [{ functionCall: { name: 'search_kb_hybrid', args: {} } }] },
      { role: 'user', parts: [{ functionResponse: { name: 'search_kb_hybrid', response: { result: { hits: [] } } } }] },
    ],
    quotaPressure: 0,
  });
  assert.equal(parseDecision.stepRole, STEP_ROLES.TOOL_OUTPUT_PARSING);
  assert.ok(
    parseDecision.selectedModel.includes('flash-lite'),
    `Expected flash-lite for tool_output_parsing, got ${parseDecision.selectedModel}`
  );
  assert.equal(parseDecision.switchedFromPrimary, true);

  // Record strong contrastive outcomes & verify prototype pull + bounded experience memory
  for (let i = 0; i < 6; i++) {
    router.recordContrastiveOutcome({
      model: 'gemini-3.5-flash-lite',
      zPrompt: parseDecision.zPrompt,
      stepRole: STEP_ROLES.TOOL_OUTPUT_PARSING,
      ok: true,
      latencyMs: 650,
      qualityScore: 0.96,
    });
  }
  const tel = router.getTelemetry();
  assert.equal(tel.experienceCount, 6);
  assert.ok(savedState && savedState.experiences.length === 6);

  // Round-trip persistence matches live router and learned k-NN shift toward gemini-3.5-flash-lite
  const liveAfterTrain = router.routeStep({
    primaryModel: DEFAULT_PRIMARY_TEXT_MODEL,
    fallbackModels: DEFAULT_FALLBACK_TEXT_MODELS,
    round: 1,
    activeContents: [
      { role: 'user', parts: [{ text: 'Search KB' }] },
      { role: 'model', parts: [{ functionCall: { name: 'search_kb_hybrid', args: {} } }] },
      { role: 'user', parts: [{ functionResponse: { name: 'search_kb_hybrid', response: { result: { hits: [] } } } }] },
    ],
    quotaPressure: 0,
  });
  const restored = createCscrRouter({ initialState: savedState });
  const restoredParse = restored.routeStep({
    primaryModel: DEFAULT_PRIMARY_TEXT_MODEL,
    fallbackModels: DEFAULT_FALLBACK_TEXT_MODELS,
    round: 1,
    activeContents: [
      { role: 'user', parts: [{ text: 'Search KB' }] },
      { role: 'model', parts: [{ functionCall: { name: 'search_kb_hybrid', args: {} } }] },
      { role: 'user', parts: [{ functionResponse: { name: 'search_kb_hybrid', response: { result: { hits: [] } } } }] },
    ],
    quotaPressure: 0,
  });
  assert.equal(restoredParse.neighborCount, 5);
  assert.equal(liveAfterTrain.selectedModel, 'gemini-3.5-flash-lite');
  assert.equal(restoredParse.selectedModel, liveAfterTrain.selectedModel);

  // Frontier remains favored for complex planning
  const planDecision = restored.routeStep({
    primaryModel: DEFAULT_PRIMARY_TEXT_MODEL,
    fallbackModels: DEFAULT_FALLBACK_TEXT_MODELS,
    round: 0,
    toolDeclarations: candidates.map(m => ({ name: `tool_${m}` })),
    taskQuery: 'Architect and prove correctness of multi-stage agent policy engine',
    quotaPressure: 0,
  });
  assert.equal(planDecision.stepRole, STEP_ROLES.PLANNING);
  assert.equal(planDecision.selectedModel, DEFAULT_PRIMARY_TEXT_MODEL);

  restored.reset();
  assert.equal(restored.getTelemetry().totalRoutes, 0);
  assert.equal(restored.getTelemetry().experienceCount, 0);
});

test('planProactiveModelCascade integrates Router-R1 + CSCR with and without PILOT banditRouter', () => {
  const cscrRouter = createCscrRouter();
  const banditRouter = createPilotBanditRouter();

  const parseContents = [
    { role: 'user', parts: [{ text: 'Find topic details' }] },
    { role: 'model', parts: [{ functionCall: { name: 'search_kb_hybrid', args: { q: 'qbat' } } }] },
    { role: 'user', parts: [{ functionResponse: { name: 'search_kb_hybrid', response: { result: { ok: true, docs: 3 } } } }] },
  ];

  // Unified CSCR + PILOT on clean tool output parsing under nominal quota -> proactive flash-lite delegation
  const combined = planProactiveModelCascade({
    keys: ['k1', 'k2'],
    primaryModel: DEFAULT_PRIMARY_TEXT_MODEL,
    fallbackModels: DEFAULT_FALLBACK_TEXT_MODELS,
    banditRouter,
    cscrRouter,
    enableStepRoleRouting: true,
    round: 1,
    activeContents: parseContents,
    taskQuery: 'Find topic details',
    quotaSummary: { pct5hTotal: 0.05, pct24hTotal: 0.08, tier: 'nominal', allowAutonomous: true },
  });
  assert.equal(combined.stepRole, STEP_ROLES.TOOL_OUTPUT_PARSING);
  assert.ok(combined.selectedModel.includes('flash-lite'), `Expected flash-lite, got ${combined.selectedModel}`);
  assert.ok(combined.routingDecision?.decisionReason.startsWith('router_r1_cscr_'));

  // Pure CSCR (no banditRouter)
  const standalone = planProactiveModelCascade({
    keys: ['k1'],
    primaryModel: DEFAULT_PRIMARY_TEXT_MODEL,
    fallbackModels: DEFAULT_FALLBACK_TEXT_MODELS,
    cscrRouter,
    round: 1,
    activeContents: parseContents,
    taskQuery: 'Find topic details',
  });
  assert.ok(standalone.selectedModel.includes('flash-lite'));
  assert.equal(standalone.attempts[0].proactiveRouted, true);
  assert.equal(standalone.attempts[0].requestedPrimaryModel, DEFAULT_PRIMARY_TEXT_MODEL);
});

test('runManagedToolLoop switches model tiers dynamically across multi-round subtask roles', async () => {
  const banditRouter = createPilotBanditRouter();
  const cscrRouter = createCscrRouter();
  const modelsSeen = [];
  const routedEvents = [];

  const result = await runManagedToolLoop({
    keys: ['test-key-1'],
    primaryModel: DEFAULT_PRIMARY_TEXT_MODEL,
    fallbackModels: DEFAULT_FALLBACK_TEXT_MODELS,
    banditRouter,
    cscrRouter,
    enableStepRoleRouting: true,
    taskQuery: 'Architect and verify multi-hop knowledge retrieval across 4 documents',
    toolDeclarations: [{ name: 't1' }, { name: 't2' }, { name: 't3' }, { name: 't4' }],
    quotaSummary: { pct5hTotal: 0.05, pct24hTotal: 0.05, tier: 'nominal', allowAutonomous: true },
    contents: [{ role: 'user', parts: [{ text: 'Architect and verify multi-hop retrieval' }] }],
    maxRounds: 6,
    onModelRouted: evt => routedEvents.push(evt),
    generateRound: async ({ round, step }) => {
      modelsSeen.push({ round, model: step.model });
      if (round === 0) {
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'search_kb_hybrid', args: { q: 'docs' } } }] },
          functionCalls: [{ name: 'search_kb_hybrid', args: { q: 'docs' } }],
          text: '',
        };
      }
      if (round === 1) {
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'kb_write_note', args: {} } }] },
          functionCalls: [{ name: 'kb_write_note', args: {} }],
          text: '',
        };
      }
      if (round === 2) {
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'vm_exec', args: { cmd: 'npm test' } } }] },
          functionCalls: [{ name: 'vm_exec', args: { cmd: 'npm test' } }],
          text: '',
        };
      }
      return {
        content: { role: 'model', parts: [{ text: '' }] },
        functionCalls: [],
        text: '',
      };
    },
    executeCallBatch: async ({ calls }) => {
      const name = calls[0].name;
      if (name === 'search_kb_hybrid') {
        return {
          paused: false,
          responseParts: [
            { functionResponse: { id: 'c0', name, response: { result: { ok: true, hits: ['docA', 'docB'] } } } },
          ],
          traceSteps: [{ round: 0, status: 'done' }],
        };
      }
      if (name === 'kb_write_note') {
        return {
          paused: false,
          responseParts: [
            { functionResponse: { id: 'c1', name, response: { result: { ok: false, error: 'Schema validation failed: missing field "path"' } } } },
          ],
          traceSteps: [{ round: 1, status: 'error' }],
        };
      }
      return {
        paused: false,
        responseParts: [
          { functionResponse: { id: 'c2', name: 'vm_exec', response: { result: { ok: false, exitCode: 1, error: 'Database connection crashed' } } } },
        ],
        traceSteps: [{ round: 2, status: 'error' }],
      };
    },
    streamFinalAnswer: async ({ step }) => {
      modelsSeen.push({ round: 'final', model: step.model });
      return 'Final multi-round synthesis complete.';
    },
  });

  assert.equal(result.completed, true);
  assert.equal(result.text, 'Final multi-round synthesis complete.');
  assert.equal(modelsSeen.length, 5);

  // Round 0 (planning) -> gemini-4-hydrogen
  assert.equal(modelsSeen[0].model, 'gemini-4-hydrogen');
  // Round 1 (tool_output_parsing) -> flash-lite
  assert.ok(modelsSeen[1].model.includes('flash-lite'), `Round 1 expected flash-lite, got ${modelsSeen[1].model}`);
  // Round 2 (schema_repair) -> flash-lite
  assert.ok(modelsSeen[2].model.includes('flash-lite'), `Round 2 expected flash-lite, got ${modelsSeen[2].model}`);
  // Round 3 (error_recovery after deep/repeated error) -> escalated back to gemini-4-hydrogen
  assert.equal(modelsSeen[3].model, 'gemini-4-hydrogen');
  // Final synthesis -> gemini-4-hydrogen
  assert.equal(modelsSeen[4].model, 'gemini-4-hydrogen');

  assert.ok(routedEvents.some(e => e.stepRole === STEP_ROLES.TOOL_OUTPUT_PARSING));
  assert.ok(routedEvents.some(e => e.stepRole === STEP_ROLES.ERROR_RECOVERY || e.stepRole === STEP_ROLES.AGGREGATION_SYNTHESIS));
  assert.equal(cscrRouter.getTelemetry().experienceCount, 5);
  assert.equal(banditRouter.getTelemetry().totalDecisions, 5);
});

test('runManagedToolLoop preserves legacy locked primaryModel behavior when routers are omitted', async () => {
  const modelsSeen = [];
  const res = await runManagedToolLoop({
    keys: ['legacy-key'],
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: DEFAULT_FALLBACK_TEXT_MODELS,
    contents: [{ role: 'user', parts: [{ text: 'Hello' }] }],
    maxRounds: 3,
    generateRound: async ({ round, step }) => {
      modelsSeen.push(step.model);
      if (round === 0) {
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'search_kb_hybrid', args: { q: 'hi' } } }] },
          functionCalls: [{ name: 'search_kb_hybrid', args: { q: 'hi' } }],
          text: '',
        };
      }
      return { functionCalls: [], text: 'Legacy reply' };
    },
    executeCallBatch: async () => ({
      paused: false,
      responseParts: [{ functionResponse: { id: 'c0', name: 'search_kb_hybrid', response: { result: { ok: true } } } }],
    }),
  });

  assert.equal(res.completed, true);
  assert.deepEqual(modelsSeen, ['gemini-4-hydrogen', 'gemini-4-hydrogen']);
});
