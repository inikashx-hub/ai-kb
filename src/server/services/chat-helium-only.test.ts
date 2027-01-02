import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createChatLoopService, type ChatLoopDeps } from './chat-loop.js';
import { createRunLeanCodingLoopAdapter } from './chat-loop-lean-adapter.js';
import { createSamplingHostFn } from '../routes/mcp-route-helpers.js';
import { createCooldownTracker } from '../../../server-keys.mjs';

function makeStubDeps(aiFactory: (slotIndex: number, apiKey: string) => any, tracker = createCooldownTracker()): ChatLoopDeps {
  return {
    getServerAiClient: async ({ slotIndex, apiKey }: { slotIndex: number; apiKey: string }) => aiFactory(slotIndex, apiKey),
    getOrderedKeyEntries: (keys: string[], workerOffset = 0, activeTracker = tracker) => {
      const disabled = activeTracker.getDisabledKeySet(keys);
      const start = ((activeTracker.getPreferredKeyIndex() || 0) + (workerOffset || 0)) % Math.max(1, keys.length);
      const out: Array<{ idx: number; apiKey: string }> = [];
      for (let i = 0; i < keys.length; i++) {
        const idx = (start + i) % keys.length;
        if (!disabled.has(idx)) out.push({ idx, apiKey: keys[idx] });
      }
      return out.length ? out : keys.map((apiKey, idx) => ({ idx, apiKey }));
    },
    getCooldownTrackerForWorkspace: () => tracker,
    getPilotRouterForWorkspace: () => null,
    getCscrRouterForWorkspace: () => null,
    getLocalEdge: () => ({
      getWorkspaceContext: () => null,
      recordQuotaUsage: () => {},
      getActiveDomainPackSync: () => ({ id: 'banking-study', name: 'Banking Study' }),
    }),
    getServerJobStore: () => null,
    getServerRunStore: () => null,
    getServerEgressProxy: () => null,
    getServerSandbox: () => null,
    getDockerSandboxAdapter: () => null,
    getBrowserSessionRuntime: () => null,
    getCodingManager: () => null,
    getConnectedBrowserClientWs: () => new Set(),
    getMcpRegistryForWorkspace: () => ({
      listEnabledForRole: () => [],
      getRoutingConfig: () => ({}),
      getRoutingContextAsync: async () => ({ queryVector: null, toolVectors: null, transitionEdges: [] }),
    }),
    getMcpRegistryForWorkspaceAsync: async () => ({
      listEnabledForRole: () => [],
      getRoutingConfig: () => ({}),
      getRoutingContextAsync: async () => ({ queryVector: null, toolVectors: null, transitionEdges: [] }),
    }),
    getThunkPoolForWorkspace: () => ({}),
    getPlanCacheForWorkspace: () => null,
    ensureCredentialBrokerStarted: async () => null,
    getCredentialBroker: () => null,
    embedClausesServer: async () => [],
    resolveActiveDomainPack: () => ({ id: 'banking-study', name: 'Banking Study' }),
    filterCandidatesServer: async () => null,
    buildTutorSystemPrompt: () => 'System instructions.',
    readQuotaTodaySnapshot: () => ({ key_count: 1, counts: {} }),
    resolveExpressRuntimeAdapter: () => null,
    dispatchBrowserClientToolOverWs: async () => ({ ok: false }),
    cacheBrowserPreview: () => {},
    toolApproval: {
      sanitizeExpressInboundToolText: async ({ text }: any) => ({ text: String(text || ''), tainted: false }),
      resolveExpressCapabilityArtifactText: async () => '',
      quarantineAndExtractExpressToolOutput: async ({ rawText }: any) => ({ text: String(rawText || ''), tainted: false }),
      enrichApprovalWithStructuralPolicy: async (approval: any) => approval,
      checkToolRequiresApproval: async () => ({ requiresApproval: false }),
    },
  };
}

test('parseChatRequestParams & parseSynthesizeRequestParams force gemini-helium without fallback', () => {
  const service = createChatLoopService(makeStubDeps(() => null));

  const chatParsed = service.parseChatRequestParams({
    threadRole: 'side',
    primaryModel: 'gemini-3.5-flash-lite',
    fallbackModels: ['gemini-4-hydrogen', 'gemini-3.8-flash'],
    allowFallback: true,
    pinPrimaryModel: false,
    messages: [{ role: 'user', text: 'Explain repo rate cuts cleanly.' }],
  });
  assert.equal((chatParsed as any).error, undefined);
  assert.equal((chatParsed as any).requestedPrimaryModel, 'gemini-helium');
  assert.deepEqual((chatParsed as any).roleFallbackModels, []);
  assert.equal((chatParsed as any).pinPrimaryModel, true);
  assert.equal((chatParsed as any).allowFallback, false);

  const synthParsed = service.parseSynthesizeRequestParams({
    promptText: 'Synthesize SLR vs CRR summary',
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.6-flash'],
  });
  assert.equal((synthParsed as any).error, undefined);
  assert.equal((synthParsed as any).requestedPrimaryModel, 'gemini-helium');
  assert.deepEqual((synthParsed as any).roleFallbackModels, []);
  assert.equal((synthParsed as any).pinPrimaryModel, true);
  assert.equal((synthParsed as any).allowFallback, false);
});

test('summarizeExpressLoopHistory rotates across keys using gemini-helium only without fallback', async () => {
  const seenCalls: Array<{ slotIndex: number; apiKey: string; model: string }> = [];
  const deps = makeStubDeps((slotIndex, apiKey) => ({
    models: {
      generateContent: async (req: any) => {
        seenCalls.push({ slotIndex, apiKey, model: req.model });
        if (slotIndex === 0) {
          throw Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 });
        }
        return { text: 'Compacted summary via key 2' };
      },
    },
  }));
  const service = createChatLoopService(deps);
  const res = await service.summarizeExpressLoopHistory({
    prompt: 'Summarize recent Q&A',
    models: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
    keys: ['KEY_A', 'KEY_B'],
  });
  assert.equal(res?.summary, 'Compacted summary via key 2');
  assert.equal(res?.model, 'gemini-helium');
  assert.deepEqual(
    seenCalls.map(c => ({ apiKey: c.apiKey, model: c.model })),
    [
      { apiKey: 'KEY_A', model: 'gemini-helium' },
      { apiKey: 'KEY_B', model: 'gemini-helium' },
    ]
  );
});

test('runServerChatCascade rotates across all keys on 503/429 using gemini-helium only', async () => {
  const tracker = createCooldownTracker();
  const seenCalls: Array<{ slotIndex: number; apiKey: string; model: string }> = [];
  const deps = makeStubDeps(
    (slotIndex, apiKey) => ({
      models: {
        generateContentStream: async (req: any) => {
          seenCalls.push({ slotIndex, apiKey, model: req.model });
          if (slotIndex === 0) {
            throw Object.assign(new Error('UNAVAILABLE'), { status: 503 });
          }
          if (slotIndex === 1) {
            throw Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 });
          }
          async function* stream() {
            yield { text: 'Helium ok across keys!' };
          }
          return stream();
        },
      },
    }),
    tracker
  );
  const service = createChatLoopService(deps);
  const metas: any[] = [];
  const chunks: string[] = [];
  const parsed = service.parseChatRequestParams({
    primaryModel: 'gemini-3.5-flash-lite',
    fallbackModels: ['gemini-4-hydrogen', 'gemini-3.8-flash'],
    enableTools: false,
    messages: [{ role: 'user', text: 'What is MSF?' }],
  });
  const outcome = await service.runServerChatCascade({
    keys: ['KEY_1', 'KEY_2', 'KEY_3'],
    params: parsed,
    callbacks: {
      onMeta: m => metas.push(m),
      onChunk: c => chunks.push(c),
    },
    isAborted: () => false,
  });
  assert.equal(outcome.completed, true);
  assert.equal(outcome.meta?.model, 'gemini-helium');
  assert.equal(chunks.join(''), 'Helium ok across keys!');
  assert.deepEqual(
    seenCalls.map(c => ({ apiKey: c.apiKey, model: c.model })),
    [
      { apiKey: 'KEY_1', model: 'gemini-helium' },
      { apiKey: 'KEY_2', model: 'gemini-helium' },
      { apiKey: 'KEY_3', model: 'gemini-helium' },
    ]
  );
  assert.equal(tracker.getSkippedModels().has('gemini-helium'), false);
});

test('runServerChatCascade (toolsEnabled: true) rotates across keys on 503 without falling back to other models or key 0', async () => {
  const tracker = createCooldownTracker();
  const seenCalls: Array<{ op: string; slotIndex: number; apiKey: string; model: string }> = [];
  const deps = makeStubDeps(
    (slotIndex, apiKey) => ({
      models: {
        generateContent: async (req: any) => {
          seenCalls.push({ op: 'generateContent', slotIndex, apiKey, model: req.model });
          if (slotIndex === 0) {
            throw Object.assign(new Error('UNAVAILABLE'), { status: 503 });
          }
          return { text: '', candidates: [{ content: { parts: [] } }] };
        },
        generateContentStream: async (req: any) => {
          seenCalls.push({ op: 'generateContentStream', slotIndex, apiKey, model: req.model });
          async function* stream() {
            yield { text: 'Tools Helium answer on KEY_2!' };
          }
          return stream();
        },
      },
    }),
    tracker
  );
  const service = createChatLoopService(deps);
  const chunks: string[] = [];
  const parsed = service.parseChatRequestParams({
    primaryModel: 'gemini-3.5-flash-lite',
    fallbackModels: ['gemini-4-hydrogen', 'gemini-3.8-flash'],
    enableTools: true,
    messages: [{ role: 'user', text: 'Summarize Basel III LCR.' }],
  });
  const outcome = await service.runServerChatCascade({
    keys: ['KEY_1', 'KEY_2'],
    params: parsed,
    callbacks: {
      onChunk: c => chunks.push(c),
    },
    isAborted: () => false,
  });
  assert.equal(outcome.completed, true);
  assert.equal(outcome.meta?.model, 'gemini-helium');
  assert.equal(chunks.join(''), 'Tools Helium answer on KEY_2!');
  assert.deepEqual(
    seenCalls.map(c => ({ op: c.op, apiKey: c.apiKey, model: c.model })),
    [
      { op: 'generateContent', apiKey: 'KEY_1', model: 'gemini-helium' },
      { op: 'generateContent', apiKey: 'KEY_2', model: 'gemini-helium' },
      { op: 'generateContentStream', apiKey: 'KEY_2', model: 'gemini-helium' },
    ]
  );
});

test('runServerSynthesizeCascade rotates across keys using gemini-helium only without fallback', async () => {
  const seenCalls: Array<{ slotIndex: number; apiKey: string; model: string }> = [];
  const deps = makeStubDeps((slotIndex, apiKey) => ({
    models: {
      generateContentStream: async (req: any) => {
        seenCalls.push({ slotIndex, apiKey, model: req.model });
        if (slotIndex === 0) {
          throw Object.assign(new Error('PERMISSION_DENIED'), { status: 403 });
        }
        async function* stream() {
          yield { text: 'Synthesized brief on Helium!' };
        }
        return stream();
      },
    },
  }));
  const service = createChatLoopService(deps);
  const chunks: string[] = [];
  const parsed = service.parseSynthesizeRequestParams({
    promptText: 'Monetary policy summary',
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.5-flash-lite'],
  });
  const outcome = await service.runServerSynthesizeCascade({
    keys: ['KEY_BAD', 'KEY_GOOD'],
    params: parsed,
    callbacks: {
      onChunk: c => chunks.push(c),
    },
    isAborted: () => false,
  });
  assert.equal(outcome.completed, true);
  assert.equal(outcome.meta?.model, 'gemini-helium');
  assert.equal(chunks.join(''), 'Synthesized brief on Helium!');
  assert.deepEqual(
    seenCalls.map(c => ({ apiKey: c.apiKey, model: c.model })),
    [
      { apiKey: 'KEY_BAD', model: 'gemini-helium' },
      { apiKey: 'KEY_GOOD', model: 'gemini-helium' },
    ]
  );
});

test('lean coding loop adapter rotates across keys on 503/429 using gemini-helium only', async () => {
  const tracker = createCooldownTracker();
  const deps = makeStubDeps(() => null, tracker);
  const seen: Array<{ apiKey: string; model: unknown; hasMoreModels: boolean }> = [];
  const chunks: string[] = [];
  const metas: any[] = [];
  const runAdapter = createRunLeanCodingLoopAdapter({
    deps,
    keys: ['LEAN_K1', 'LEAN_K2'],
    callbacks: {
      onChunk: c => chunks.push(c),
      onMeta: m => metas.push(m),
    },
    isAborted: () => false,
    src: {},
    requestedPrimaryModel: 'gemini-4-hydrogen',
    primaryModel: 'gemini-3.5-flash-lite',
    requestedLevel: 'HIGH',
    roleFallbackModels: ['gemini-3.8-flash'],
    initialContents: [{ role: 'user', parts: [{ text: 'Check repo status' }] }],
    workerOffset: 0,
    maxRounds: 2,
    wsCooldownTracker: tracker,
    userIntentText: 'Check repo status',
    sharedStepBudget: { limit: 10, consume: () => ({ allowed: true }), snapshot: () => ({}) },
    planModeActive: false,
    toolDecls: [],
    toolCtx: {},
    loopSystemInstruction: 'System',
    baseLoopParams: {
      generateRound: async ({ step, hasMoreModels }) => {
        seen.push({ apiKey: String(step.apiKey), model: step.model, hasMoreModels });
        if (step.apiKey === 'LEAN_K1') {
          throw Object.assign(new Error('UNAVAILABLE'), { status: 503 });
        }
        return { text: 'Lean completed on Helium!', functionCalls: [] };
      },
      executeCallBatch: async () => ({ responseParts: [] }),
    },
    loopVars: {
      lastMeta: {},
      latestCompactionState: null,
      latestCacheMetrics: null,
      latestCompactionSummary: '',
      latestFocusState: null,
      latestDtocState: null,
      latestContextIndex: null,
      latestSelfHealingState: null,
      pausedResult: null,
    },
  });
  const res = await runAdapter();
  assert.equal(res.completed, true);
  assert.equal(chunks.join(''), 'Lean completed on Helium!');
  assert.equal(res.meta.model, 'gemini-helium');
  assert.deepEqual(seen, [
    { apiKey: 'LEAN_K1', model: 'gemini-helium', hasMoreModels: false },
    { apiKey: 'LEAN_K2', model: 'gemini-helium', hasMoreModels: false },
  ]);
});

test('createSamplingHostFn pins MCP sampling in chat to gemini-helium with zero fallback models', async () => {
  const capturedOpts: any[] = [];
  const hostFn = createSamplingHostFn(
    'default',
    {
      enforceTenantQuotaForRequest: async () => ({ allowed: true, keys: ['K1', 'K2'] }),
      runGenerateContentCascade: async (opts: any) => {
        capturedOpts.push(opts);
        return { ok: true, text: 'Sampled response', model: 'gemini-helium' };
      },
    } as any,
    {} as any
  );
  const out = await hostFn({ isolated: { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] } });
  assert.equal(out.ok, true);
  assert.equal(capturedOpts.length, 1);
  assert.equal(capturedOpts[0].primaryModel, 'gemini-helium');
  assert.deepEqual(capturedOpts[0].fallbackModels, []);
});

test('chat HTML selects in web/template.html and index.html lock all chat roles to gemini-helium', () => {
  const chatRoles = ['coordinator', 'worker', 'side', 'quant', 'reasoning', 'english', 'synthesizer', 'critic', 'coder'];
  for (const rel of ['web/template.html', 'index.html']) {
    const html = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    for (const role of chatRoles) {
      const m = html.match(new RegExp(`<select id="tutorRouteModel_${role}"[\\s\\S]*?<\\/select>`));
      assert.ok(m, `${rel} missing tutorRouteModel_${role}`);
      assert.equal(m[0].includes('disabled'), true, `${rel} tutorRouteModel_${role} should be disabled`);
      assert.equal(m[0].includes('value="gemini-helium"'), true);
      assert.equal(m[0].includes('gemini-4-hydrogen'), false, `${rel} tutorRouteModel_${role} must not expose fallback models`);
      assert.equal(m[0].includes('gemini-3.5-flash-lite'), false, `${rel} tutorRouteModel_${role} must not expose fallback models`);
    }
    assert.equal(html.includes('All chat traffic routes to Gemini Helium only'), true);
  }
});
