import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DEFAULT_EXPLORATION_MODEL,
  buildTaskSignature,
  collectProviderApiKeys,
  createAcRouterFeedbackLog,
  detectProviderForModel,
  evaluatePartialTrajectoryEscalation,
  extractPartialTrajectorySignals,
  fromAnthropicResponse,
  fromOpenAiResponse,
  getAvailableEscalationTargets,
  invokeExternalProvider,
  toAnthropicMessagesPayload,
  toOpenAiChatPayload,
  validateExternalBaseUrl,
} from '../web/lib/provider-escalation-core.mjs';
import { runManagedToolLoop } from '../web/lib/managed-agent-harness.mjs';
import { createProviderEscalationRuntime } from '../dist/server/services/provider-escalation-runtime.js';

test('provider discovery, SSRF-safe baseUrl validation, and opt-in paid Gemini target', () => {
  assert.equal(detectProviderForModel('claude-sonnet-4-20250514'), 'anthropic');
  assert.equal(detectProviderForModel('gpt-4.1'), 'openai');
  assert.equal(detectProviderForModel('gemini-4-hydrogen'), 'gemini');

  assert.equal(validateExternalBaseUrl('http://127.0.0.1:8080', 'https://api.openai.com/v1'), 'https://api.openai.com/v1');
  assert.equal(validateExternalBaseUrl('https://169.254.169.254/latest', 'https://api.openai.com/v1'), 'https://api.openai.com/v1');
  assert.equal(validateExternalBaseUrl('https://10.0.0.5/v1', 'https://api.openai.com/v1'), 'https://api.openai.com/v1');
  assert.equal(validateExternalBaseUrl('https://gateway.example.com/v1/', 'https://api.openai.com/v1'), 'https://gateway.example.com/v1');

  const cfg = collectProviderApiKeys({
    GEMINI_API_KEY: 'gk-test',
    ANTHROPIC_API_KEY: 'ak-test',
    OPENAI_API_KEY: 'ok-test',
    ANTHROPIC_ESCALATION_MODEL: 'anthropic/claude-sonnet-4-20250514',
    OPENAI_ESCALATION_MODEL: 'openai/gpt-4.1',
  });
  assert.equal(cfg.hasGemini, true);
  assert.equal(cfg.anthropicModel, 'claude-sonnet-4-20250514');
  assert.equal(cfg.openaiModel, 'gpt-4.1');

  const defaultTargets = getAvailableEscalationTargets({
    env: { GEMINI_API_KEY: 'gk', ANTHROPIC_API_KEY: 'ak', OPENAI_API_KEY: 'ok' },
    currentModel: DEFAULT_EXPLORATION_MODEL,
  });
  assert.deepEqual(
    defaultTargets.map(t => t.provider),
    ['anthropic', 'openai']
  );

  const withPaidGemini = getAvailableEscalationTargets({
    env: { GEMINI_API_KEY: 'gk', GEMINI_ESCALATION_MODEL: 'gemini-4-carbon' },
    currentModel: DEFAULT_EXPLORATION_MODEL,
    allowPaidGeminiEscalation: true,
  });
  assert.equal(withPaidGemini.length, 1);
  assert.equal(withPaidGemini[0].provider, 'gemini');
  assert.equal(withPaidGemini[0].model, 'gemini-4-carbon');
});

test('Anthropic and OpenAI payload/response adapters convert multi-turn tool trajectories', () => {
  const contents = [
    { role: 'user', parts: [{ text: 'Fix the failing test in calc.mjs' }] },
    { role: 'model', parts: [{ functionCall: { name: 'code_read_file', args: { path: 'calc.mjs' } } }] },
    {
      role: 'user',
      parts: [{ functionResponse: { name: 'code_read_file', response: { result: { ok: true, content: 'export const x = 1;' } } } }],
    },
    { role: 'user', parts: [{ text: 'Keep the patch minimal.' }] },
  ];
  const toolDeclarations = [
    {
      name: 'code_edit_file',
      description: 'Edit a file',
      parameters: {
        type: 'OBJECT',
        properties: { path: { type: 'STRING' }, newText: { type: 'STRING' } },
        required: ['path', 'newText'],
      },
    },
  ];

  // Anthropic merges consecutive user turns and lowercases schema types
  const antPayload = toAnthropicMessagesPayload({
    model: 'claude-sonnet-4-20250514',
    contents,
    systemInstruction: 'Be concise.',
    toolDeclarations,
  });
  assert.equal(antPayload.system, 'Be concise.');
  assert.equal(antPayload.messages.length, 3);
  assert.equal(antPayload.messages[1].role, 'assistant');
  assert.equal(antPayload.messages[2].role, 'user');
  const toolUseId = antPayload.messages[1].content[0].id;
  assert.equal(antPayload.messages[2].content[0].tool_use_id, toolUseId);
  assert.equal(antPayload.tools[0].input_schema.type, 'object');
  assert.equal(antPayload.tools[0].input_schema.properties.path.type, 'string');

  const antParsed = fromAnthropicResponse({
    content: [
      { type: 'text', text: 'Applying fix' },
      { type: 'tool_use', id: 'tu_9', name: 'code_edit_file', input: { path: 'calc.mjs', newText: 'export const x = 2;' } },
    ],
    usage: { input_tokens: 120, output_tokens: 45 },
  });
  assert.equal(antParsed.text, 'Applying fix');
  assert.equal(antParsed.functionCalls.length, 1);
  assert.equal(antParsed.functionCalls[0].id, 'tu_9');
  assert.equal(antParsed.usageMetadata.totalTokenCount, 165);

  // OpenAI maps tool_calls -> role: 'tool' with matching tool_call_id
  const oaPayload = toOpenAiChatPayload({
    model: 'gpt-4.1',
    contents,
    systemInstruction: 'Be concise.',
    toolDeclarations,
  });
  assert.equal(oaPayload.messages[0].role, 'system');
  const assistantMsg = oaPayload.messages.find(m => m.role === 'assistant');
  const toolMsg = oaPayload.messages.find(m => m.role === 'tool');
  assert.ok(assistantMsg && toolMsg);
  assert.equal(assistantMsg.tool_calls[0].id, toolMsg.tool_call_id);
  assert.equal(oaPayload.tools[0].function.parameters.type, 'object');

  const oaParsed = fromOpenAiResponse({
    choices: [
      {
        message: {
          content: 'Checking diff',
          tool_calls: [
            { id: 'call_42', type: 'function', function: { name: 'code_edit_file', arguments: '{"path":"a.js","newText":"ok"}' } },
          ],
        },
      },
    ],
    usage: { prompt_tokens: 200, completion_tokens: 50, total_tokens: 250 },
  });
  assert.equal(oaParsed.text, 'Checking diff');
  assert.equal(oaParsed.functionCalls[0].args.path, 'a.js');
  assert.equal(oaParsed.usageMetadata.totalTokenCount, 250);
});

test('invokeExternalProvider sends proper headers and propagates HTTP errors without silent mocks', async () => {
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(
      JSON.stringify({
        content: [{ type: 'text', text: 'Resolved via Anthropic' }],
        usage: { input_tokens: 10, output_tokens: 20 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const ok = await invokeExternalProvider({
    provider: 'anthropic',
    model: 'claude-sonnet-4-20250514',
    apiKey: 'ak-secret',
    contents: [{ role: 'user', parts: [{ text: 'hello' }] }],
    fetchFn: mockFetch,
  });
  assert.equal(ok.text, 'Resolved via Anthropic');
  assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages');
  assert.equal(calls[0].init.headers['x-api-key'], 'ak-secret');
  assert.equal(calls[0].init.headers['anthropic-version'], '2023-06-01');

  await assert.rejects(
    () =>
      invokeExternalProvider({
        provider: 'openai',
        model: 'gpt-4.1',
        apiKey: 'ok-secret',
        contents: [{ role: 'user', parts: [{ text: 'hello' }] }],
        fetchFn: async () => new Response('rate limit exceeded', { status: 429 }),
      }),
    err => err.status === 429 && /openai/i.test(err.message)
  );
});

test('SWE-Router holds turns 0-1 on gemini-4-hydrogen and escalates only on partial-trajectory signals', () => {
  const targets = [
    { provider: 'anthropic', model: 'claude-sonnet-4-20250514', tier: 'frontier', priority: 1 },
    { provider: 'openai', model: 'gpt-4.1', tier: 'frontier', priority: 2 },
  ];

  // Failing trajectory on round 0 and round 1 MUST stay in explore phase
  const editFailContents = [
    { role: 'user', parts: [{ text: 'Refactor auth middleware' }] },
    { role: 'model', parts: [{ functionCall: { name: 'code_edit_file', args: { path: 'src/auth.ts' } } }] },
    { role: 'user', parts: [{ functionResponse: { name: 'code_edit_file', response: { result: { ok: false, error: 'Target not found' } } } }] },
    { role: 'model', parts: [{ functionCall: { name: 'code_edit_file', args: { path: 'src/auth.ts' } } }] },
    { role: 'user', parts: [{ functionResponse: { name: 'code_edit_file', response: { result: { ok: false, error: 'Syntax gate failed' } } } }] },
  ];

  for (const r of [0, 1]) {
    const res = evaluatePartialTrajectoryEscalation({
      round: r,
      minExplorationTurns: 2,
      activeContents: editFailContents,
      availableTargets: targets,
      taskQuery: 'Refactor auth middleware',
    });
    assert.equal(res.phase, 'explore');
    assert.equal(res.shouldEscalate, false);
  }

  // Round 2 with repeated edit failures -> escalate!
  const editEsc = evaluatePartialTrajectoryEscalation({
    round: 2,
    minExplorationTurns: 2,
    activeContents: editFailContents,
    availableTargets: targets,
    taskQuery: 'Refactor auth middleware',
  });
  assert.equal(editEsc.phase, 'escalate');
  assert.equal(editEsc.shouldEscalate, true);
  assert.equal(editEsc.target.provider, 'anthropic');
  assert.ok(editEsc.reasons.some(r => r.startsWith('repeated_edit_failures:')));

  // Growing stack trace -> escalate!
  const stackGrowContents = [
    { role: 'user', parts: [{ text: 'Fix crash' }] },
    {
      role: 'user',
      parts: [
        {
          functionResponse: {
            name: 'code_exec',
            response: {
              result: {
                exitCode: 1,
                stderr: 'TypeError: boom\n  at a (a.js:1:1)\n  at b (b.js:2:2)',
              },
            },
          },
        },
      ],
    },
    {
      role: 'user',
      parts: [
        {
          functionResponse: {
            name: 'code_exec',
            response: {
              result: {
                exitCode: 1,
                stderr: 'TypeError: boom\n  at a (a.js:1:1)\n  at b (b.js:2:2)\n  at c (c.js:3:3)\n  at d (d.js:4:4)\n  at e (e.js:5:5)',
              },
            },
          },
        },
      ],
    },
  ];
  const stackSig = extractPartialTrajectorySignals({ activeContents: stackGrowContents, round: 2 });
  assert.equal(stackSig.growingStackTrace, true);
  assert.equal(stackSig.failingTests, true);

  // > 3 files touched (via direct edits + multi-file patch) -> escalate!
  const multiFileContents = [
    { role: 'model', parts: [{ functionCall: { name: 'code_edit_file', args: { path: 'a.ts' } } }] },
    { role: 'model', parts: [{ functionCall: { name: 'code_write_file', args: { path: 'b.ts' } } }] },
    {
      role: 'model',
      parts: [
        {
          functionCall: {
            name: 'code_apply_patch',
            args: { patch: '*** Begin Patch\n*** Update File: c.ts\n*** Update File: d.ts\n*** End Patch' },
          },
        },
      ],
    },
  ];
  const multiRes = evaluatePartialTrajectoryEscalation({
    round: 2,
    activeContents: multiFileContents,
    availableTargets: targets,
  });
  assert.equal(multiRes.shouldEscalate, true);
  assert.equal(multiRes.signals.filesTouchedCount, 4);
  assert.ok(multiRes.reasons.includes('files_touched:4>3'));

  // Clean trajectory on round 3 -> stay on gemini-4-hydrogen
  const cleanContents = [
    { role: 'user', parts: [{ text: 'Rename helper' }] },
    { role: 'model', parts: [{ functionCall: { name: 'code_edit_file', args: { path: 'src/helper.ts' } } }] },
    { role: 'user', parts: [{ functionResponse: { name: 'code_edit_file', response: { result: { ok: true } } } }] },
    { role: 'model', parts: [{ functionCall: { name: 'code_exec', args: { command: 'npm test' } } }] },
    { role: 'user', parts: [{ functionResponse: { name: 'code_exec', response: { result: { exitCode: 0, stdout: 'pass 10' } } } }] },
  ];
  const cleanRes = evaluatePartialTrajectoryEscalation({
    round: 3,
    activeContents: cleanContents,
    availableTargets: targets,
  });
  assert.equal(cleanRes.phase, 'continue');
  assert.equal(cleanRes.shouldEscalate, false);
});

test('ACRouter feedback log persists JSON and adapts escalation ranking without neural training', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-acrouter-'));
  try {
    const rt1 = createProviderEscalationRuntime({
      env: { ANTHROPIC_API_KEY: 'ak-1', OPENAI_API_KEY: 'ok-1' },
      dataDir: tmpDir,
    });
    const sig = buildTaskSignature({
      taskQuery: 'Fix flaky oauth token refresh race condition',
      signals: { repeatedEditFailures: true, failingTests: true, filesTouchedCount: 4, growingStackTrace: false },
      domainPackId: 'coding',
    });

    // Cold-start favors priority 1 (anthropic)
    const cold = rt1.getFeedbackLog().rankTargets({
      signature: sig.signature,
      bucket: sig.bucket,
      candidates: rt1.getAvailableTargets('gemini-4-hydrogen'),
    });
    assert.equal(cold[0].provider, 'anthropic');

    // Feed real Context -> Action -> Feedback: OpenAI succeeds, Anthropic fails repeatedly
    for (let i = 0; i < 3; i++) {
      rt1.recordOutcome({
        signature: sig.signature,
        bucket: sig.bucket,
        provider: 'anthropic',
        model: 'claude-sonnet-4-20250514',
        pass: false,
        inputTokens: 8000,
        outputTokens: 1200,
        escalated: true,
      });
      rt1.recordOutcome({
        signature: sig.signature,
        bucket: sig.bucket,
        provider: 'openai',
        model: 'gpt-4.1',
        pass: true,
        inputTokens: 5000,
        outputTokens: 900,
        escalated: true,
      });
    }

    assert.equal(fs.existsSync(path.join(tmpDir, 'acrouter-feedback.json')), true);

    // Reload from persisted JSON in a fresh runtime instance
    const rt2 = createProviderEscalationRuntime({
      env: { ANTHROPIC_API_KEY: 'ak-1', OPENAI_API_KEY: 'ok-1' },
      dataDir: tmpDir,
    });
    const warm = rt2.getFeedbackLog().rankTargets({
      signature: sig.signature,
      bucket: sig.bucket,
      candidates: rt2.getAvailableTargets('gemini-4-hydrogen'),
    });
    assert.equal(warm[0].provider, 'openai');
    assert.ok(warm[0].passRate > warm[1].passRate);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('runManagedToolLoop explores 2 turns on gemini-4-hydrogen, escalates to Anthropic, and falls back on error', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-esc-loop-'));
  try {
    const rt = createProviderEscalationRuntime({
      env: { ANTHROPIC_API_KEY: 'ak-1', OPENAI_API_KEY: 'ok-1' },
      dataDir: tmpDir,
    });
    const seenSteps = [];
    const escalatedEvents = [];
    const fallbackEvents = [];

    // Scenario A: turns 0 & 1 fail edit on gemini-4-hydrogen, turn 2 escalates to anthropic and finishes
    const res = await runManagedToolLoop({
      keys: ['k1'],
      primaryModel: 'gemini-4-hydrogen',
      fallbackModels: ['gemini-3.5-flash-lite'],
      contents: [{ role: 'user', parts: [{ text: 'Fix failing parser test' }] }],
      toolDeclarations: [{ name: 'code_edit_file', parameters: { type: 'OBJECT', properties: {} } }],
      taskQuery: 'Fix failing parser test',
      domainPackId: 'coding',
      maxRounds: 6,
      enablePlanCache: false,
      enableSelfHealing: false,
      enableSpeculativeCache: false,
      escalationAdapter: rt.createLoopAdapter({
        explorationModel: 'gemini-4-hydrogen',
        minExplorationTurns: 2,
        domainPackId: 'coding',
        taskQuery: 'Fix failing parser test',
      }),
      onModelEscalated: evt => escalatedEvents.push(evt),
      generateRound: async ({ step, round }) => {
        seenSteps.push({ round, provider: step.provider || 'gemini', model: step.model });
        if (round < 2) {
          return {
            text: '',
            functionCalls: [{ id: `fc_${round}`, name: 'code_edit_file', args: { path: 'parser.ts' } }],
            content: { role: 'model', parts: [{ functionCall: { id: `fc_${round}`, name: 'code_edit_file', args: { path: 'parser.ts' } } }] },
            usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 25, totalTokenCount: 125 },
          };
        }
        return {
          text: 'Fixed via escalated model.',
          functionCalls: [],
          content: { role: 'model', parts: [{ text: 'Fixed via escalated model.' }] },
          usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 80, totalTokenCount: 380 },
        };
      },
      executeCallBatch: async ({ calls }) => ({
        paused: false,
        responseParts: calls.map(c => ({
          functionResponse: {
            id: c.id,
            name: c.name,
            response: { result: { ok: false, error: 'Match failed' } },
          },
        })),
      }),
    });

    assert.equal(res.completed, true);
    assert.equal(res.text, 'Fixed via escalated model.');
    assert.equal(seenSteps[0].model, 'gemini-4-hydrogen');
    assert.equal(seenSteps[1].model, 'gemini-4-hydrogen');
    assert.equal(seenSteps[2].provider, 'anthropic');
    assert.equal(escalatedEvents.length, 1);

    const entries = rt.getFeedbackLog().getEntries();
    assert.equal(entries.length, 1);
    assert.equal(entries[0].provider, 'anthropic');
    assert.equal(entries[0].pass, true);
    assert.equal(entries[0].escalated, true);
    assert.equal(entries[0].totalTokens, 630);

    // Scenario B: external escalation fails -> logs pass: false and falls back cleanly to Gemini
    const rt2 = createProviderEscalationRuntime({
      env: { ANTHROPIC_API_KEY: 'ak-1' },
      dataDir: tmpDir,
      feedbackFileName: 'acrouter-fallback.json',
    });
    let failOnce = true;
    const resB = await runManagedToolLoop({
      keys: ['k1'],
      primaryModel: 'gemini-4-hydrogen',
      fallbackModels: ['gemini-3.5-flash-lite'],
      contents: [{ role: 'user', parts: [{ text: 'Fix failing parser test' }] }],
      toolDeclarations: [{ name: 'code_edit_file', parameters: { type: 'OBJECT', properties: {} } }],
      taskQuery: 'Fix failing parser test',
      domainPackId: 'coding',
      maxRounds: 6,
      enablePlanCache: false,
      enableSelfHealing: false,
      enableSpeculativeCache: false,
      escalationAdapter: rt2.createLoopAdapter({
        explorationModel: 'gemini-4-hydrogen',
        minExplorationTurns: 2,
        domainPackId: 'coding',
        taskQuery: 'Fix failing parser test',
      }),
      onModelFallback: evt => fallbackEvents.push(evt),
      generateRound: async ({ step, round }) => {
        if (round < 2) {
          return {
            text: '',
            functionCalls: [{ id: `fb_${round}`, name: 'code_edit_file', args: { path: 'parser.ts' } }],
            content: { role: 'model', parts: [{ functionCall: { id: `fb_${round}`, name: 'code_edit_file', args: { path: 'parser.ts' } } }] },
            usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 10, totalTokenCount: 60 },
          };
        }
        if (step.provider === 'anthropic' && failOnce) {
          failOnce = false;
          throw Object.assign(new Error('anthropic 503 overloaded'), { status: 503 });
        }
        return {
          text: 'Recovered on Gemini fallback.',
          functionCalls: [],
          content: { role: 'model', parts: [{ text: 'Recovered on Gemini fallback.' }] },
          usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 20, totalTokenCount: 100 },
        };
      },
      executeCallBatch: async ({ calls }) => ({
        paused: false,
        responseParts: calls.map(c => ({
          functionResponse: {
            id: c.id,
            name: c.name,
            response: { result: { ok: false, error: 'Match failed' } },
          },
        })),
      }),
    });

    assert.equal(resB.completed, true);
    assert.equal(resB.text, 'Recovered on Gemini fallback.');
    assert.ok(fallbackEvents.some(e => e.reason.startsWith('escalation_fallback:')));
    const fbEntries = rt2.getFeedbackLog().getEntries();
    assert.equal(fbEntries.some(e => e.provider === 'anthropic' && e.pass === false), true);
    assert.equal(fbEntries.some(e => e.provider === 'gemini' && e.pass === true), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
