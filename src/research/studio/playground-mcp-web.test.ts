import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MCP_WEB_SINGLE_TOOL_NAME,
  buildBidirectionalContextBlock,
  buildMcpWebBridgeSnippet,
  buildMcpWebSingleToolSchema,
  computeDuetSteeringSummary,
  createDuetContextLoop,
  dismissDuetModule,
  executeMcpWebToolCall,
  handleMcpWebJsonRpc,
  mapDimSteerAxisToDuetKind,
  recordDuetSignal,
  registerMcpDuetModule,
  sanitizeBidirectionalContext,
  sanitizeDuetContextLoop,
  sanitizeKnowledgePacks,
  synthesizeDuetModules,
} from './playground-mcp-web.js';

test('tools/list exposes strictly one unified MCP-Web tool schema', () => {
  const res = handleMcpWebJsonRpc(
    { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    { revision: 2, snapshot: { prompt: 'Test' } }
  );
  const result = res.result as { tools: Array<{ name: string }> };
  assert.equal(result.tools.length, 1);
  assert.equal(result.tools[0].name, MCP_WEB_SINGLE_TOOL_NAME);
  assert.equal(buildMcpWebSingleToolSchema().name, MCP_WEB_SINGLE_TOOL_NAME);
});

test('tools/call exposes knowledgePacks in read_state and validates patch_state via playground-patch', () => {
  const readRes = executeMcpWebToolCall(
    { action: 'read_state' },
    {
      revision: 5,
      snapshot: { prompt: 'Hello', targetRecall: 0.9 },
      knowledgePacks: [{ id: 'distilled-all', title: 'Core Traps', attached: true, tokensEst: 62 }],
      recentEdits: [{ revision: 5, actor: 'user', summary: 'Edited prompt', paths: ['/prompt'] }],
      activeStreams: 1,
      pendingDriveQueue: 2,
    }
  );
  assert.equal(readRes.isError, false);
  const parsedRead = JSON.parse(readRes.content[0].text) as {
    revision: number;
    pendingDriveQueue: number;
    knowledgePacks: Array<{ id: string; attached?: boolean }>;
    recentEdits: Array<{ summary: string }>;
  };
  assert.equal(parsedRead.revision, 5);
  assert.equal(parsedRead.pendingDriveQueue, 2);
  assert.equal(parsedRead.knowledgePacks.length, 1);
  assert.equal(parsedRead.knowledgePacks[0].id, 'distilled-all');
  assert.equal(parsedRead.recentEdits[0].summary, 'Edited prompt');

  const badPatch = executeMcpWebToolCall(
    { action: 'patch_state', ops: [{ op: 'replace', path: '/targetRecall', value: 0.7 }] },
    { revision: 5, snapshot: {} }
  );
  assert.equal(badPatch.isError, true);

  const forbiddenPathPatch = executeMcpWebToolCall(
    {
      action: 'patch_state',
      baseRevision: 5,
      ops: [{ op: 'replace', path: '/__proto__/polluted', value: true }],
    },
    { revision: 5, snapshot: {} }
  );
  assert.equal(forbiddenPathPatch.isError, true);

  const invalidModelPatch = executeMcpWebToolCall(
    {
      action: 'patch_state',
      baseRevision: 5,
      ops: [{ op: 'replace', path: '/branchA/model', value: 'unsupported-model' }],
    },
    { revision: 5, snapshot: {} }
  );
  assert.equal(invalidModelPatch.isError, true);

  const stalePatch = executeMcpWebToolCall(
    {
      action: 'patch_state',
      baseRevision: 3,
      ops: [{ op: 'replace', path: '/targetRecall', value: 0.75 }],
    },
    { revision: 5, snapshot: {} }
  );
  assert.equal(stalePatch.isError, true);
  assert.equal(stalePatch.conflicts?.length, 1);

  const goodPatch = executeMcpWebToolCall(
    {
      action: 'patch_state',
      baseRevision: 5,
      ops: [
        { op: 'test', path: '/targetRecall', value: 0.9 },
        { op: 'replace', path: '/targetRecall', value: 0.75 },
      ],
      summary: 'Tighten recall',
    },
    { revision: 5, snapshot: { targetRecall: 0.9 } }
  );
  assert.equal(goodPatch.isError, false);
  assert.equal(goodPatch.nextRevision, 6);
  assert.equal(goodPatch.nextSnapshot?.targetRecall, 0.75);
  assert.equal(goodPatch.normalizedRequest?.ops?.[1].value, 0.75);

  const modRes = executeMcpWebToolCall(
    {
      action: 'emit_duet_module',
      module: { title: 'Test Lean Recall', ctaLabel: 'Apply', actionType: 'set_tab', targetTab: 'cache' },
    },
    { revision: 5, snapshot: {} }
  );
  assert.equal(modRes.isError, false);
  assert.equal(modRes.normalizedRequest?.module?.source, 'mcp_agent');
});

test('handleMcpWebJsonRpc handles initialize, unknown tool, and unknown method cleanly', () => {
  const initRes = handleMcpWebJsonRpc(
    { jsonrpc: '2.0', id: 'init-1', method: 'initialize' },
    { revision: 0, snapshot: {} }
  );
  assert.equal((initRes.result as { serverInfo: { name: string } }).serverInfo.name, 'ai-kb-playground-mcp-web');

  const badTool = handleMcpWebJsonRpc(
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'other_tool', arguments: {} } },
    { revision: 0, snapshot: {} }
  );
  assert.equal(badTool.error?.code, -32602);

  const badMethod = handleMcpWebJsonRpc(
    { jsonrpc: '2.0', id: 3, method: 'unknown/method' },
    { revision: 0, snapshot: {} }
  );
  assert.equal(badMethod.error?.code, -32601);
});

test('DuetUI bidirectional loop tracks steering focus, adapts on dismiss, and surfaces MCP modules', () => {
  let loop = createDuetContextLoop();
  loop = recordDuetSignal(loop, { kind: 'recall_tune', actor: 'human', detail: 'Recall -> 92%' });
  loop = recordDuetSignal(loop, { kind: 'prefix_edit', actor: 'human', detail: 'Edited system prefix' });
  loop = recordDuetSignal(loop, { kind: 'agent_accept', actor: 'agent', detail: 'Accepted patch' });

  const summary = computeDuetSteeringSummary(loop);
  assert.equal(summary.humanSignals, 2);
  assert.equal(summary.agentSignals, 1);
  assert.equal(summary.acceptedCount, 1);
  assert.equal(summary.dominantFocus, 'grounding');

  const initialMods = synthesizeDuetModules({
    snapshot: {
      targetRecall: 0.92,
      useCacheWeaver: true,
      structuredOutput: false,
      branchA: { thinkingLevel: 'medium', outputText: 'Answer text' },
      branchB: { thinkingLevel: 'medium', outputText: '' },
    },
    pendingDriveQueue: 0,
    loop,
  });
  assert.equal(initialMods.some((m) => m.id === 'duet_lean_recall'), true);
  assert.equal(initialMods.some((m) => m.id === 'duet_compare_think'), true);

  loop = dismissDuetModule(loop, 'duet_lean_recall');
  const afterDismiss = synthesizeDuetModules({
    snapshot: {
      targetRecall: 0.92,
      useCacheWeaver: true,
      structuredOutput: false,
      branchA: { thinkingLevel: 'medium', outputText: 'Answer text' },
      branchB: { thinkingLevel: 'medium', outputText: '' },
    },
    pendingDriveQueue: 0,
    loop,
  });
  assert.equal(afterDismiss.some((m) => m.id === 'duet_lean_recall'), false);

  loop = registerMcpDuetModule(loop, {
    id: 'mcp_custom_1',
    title: 'MCP Suggested Module',
    ctaLabel: 'Run',
    actionType: 'set_tab',
    targetTab: 'drive',
  });
  const withMcp = synthesizeDuetModules({
    snapshot: { targetRecall: 0.8 },
    loop,
  });
  assert.equal(withMcp[0].id, 'mcp_custom_1');
  assert.equal(withMcp[0].source, 'mcp_agent');

  const snippet = buildMcpWebBridgeSnippet('http://localhost:3000/api/playground/mcp-web');
  assert.equal(snippet.includes(MCP_WEB_SINGLE_TOOL_NAME), true);
});

test('bidirectional context formatting, knowledge pack sanitization, and DimSteer signal mapping', () => {
  const emptyBlock = buildBidirectionalContextBlock(
    sanitizeBidirectionalContext({
      revision: 0,
      steering: { humanSignals: 0, agentSignals: 0, acceptedCount: 0, dominantFocus: 'prompt_craft', focusLabel: 'Prompt Craft', lastSignalDetail: '' },
      recentEdits: [],
      recentSignals: [],
    })
  );
  assert.equal(emptyBlock, '');

  const sanitized = sanitizeBidirectionalContext({
    revision: 4,
    steering: {
      humanSignals: 2,
      agentSignals: 0,
      acceptedCount: 1,
      dominantFocus: 'grounding',
      focusLabel: 'Grounding & Recall',
      lastSignalDetail: 'Attached evidence distilled-all',
    },
    recentEdits: [{ revision: 4, actor: 'user', summary: 'Attached evidence "distilled-all"', paths: ['/evidenceIds/-'] }],
    recentSignals: [{ kind: 'recall_tune', actor: 'human', detail: 'Citation Strictness -> 85' }],
  });
  const block = buildBidirectionalContextBlock(sanitized);
  assert.equal(block.includes('[Bidirectional Context Loop — Latest Direct User Edits]'), true);
  assert.equal(block.includes('Rev 4 (user): Attached evidence "distilled-all" [/evidenceIds/-]'), true);
  assert.equal(block.includes('[human] recall_tune: Citation Strictness -> 85'), true);

  const packs = sanitizeKnowledgePacks([{ id: 'p1', title: 'Pack One', attached: true, tokensEst: 120 }, { nope: true }]);
  assert.equal(packs.length, 1);
  assert.equal(packs[0].id, 'p1');
  assert.equal(packs[0].attached, true);

  assert.equal(mapDimSteerAxisToDuetKind('citationStrictness'), 'recall_tune');
  assert.equal(mapDimSteerAxisToDuetKind('conciseness'), 'prompt_edit');
  assert.equal(mapDimSteerAxisToDuetKind('formality'), 'prompt_edit');
});

test('read_state supports token-saving output truncation and packQuery filtering', () => {
  const longText = 'X'.repeat(900);
  const compactRead = executeMcpWebToolCall(
    { action: 'read_state', packQuery: 'sbi' },
    {
      revision: 8,
      snapshot: { branchA: { model: 'gemini-helium', outputText: longText } },
      knowledgePacks: [
        { id: 'sbi-po-oral-02', title: 'SBI PO Oral Drill', subject: 'Banking', tokensEst: 180, attached: true },
        { id: 'distilled-all', title: 'Core Rules', subject: 'Grammar', tokensEst: 62, attached: false },
      ],
    }
  );
  assert.equal(compactRead.isError, false);
  const compactPayload = JSON.parse(compactRead.content[0].text) as {
    knowledgePacksSummary: { total: number; returned: number; attachedCount: number; attachedTokensEst: number };
    knowledgePacks: Array<{ id: string }>;
    snapshot: { branchA: { outputText: string } };
  };
  assert.equal(compactPayload.knowledgePacksSummary.total, 2);
  assert.equal(compactPayload.knowledgePacksSummary.returned, 1);
  assert.equal(compactPayload.knowledgePacksSummary.attachedCount, 1);
  assert.equal(compactPayload.knowledgePacksSummary.attachedTokensEst, 180);
  assert.equal(compactPayload.knowledgePacks[0].id, 'sbi-po-oral-02');
  assert.equal(compactPayload.snapshot.branchA.outputText.includes('pass includeOutputs: true'), true);

  const fullRead = executeMcpWebToolCall(
    { action: 'read_state', includeOutputs: true },
    {
      revision: 8,
      snapshot: { branchA: { model: 'gemini-helium', outputText: longText } },
    }
  );
  const fullPayload = JSON.parse(fullRead.content[0].text) as {
    snapshot: { branchA: { outputText: string } };
  };
  assert.equal(fullPayload.snapshot.branchA.outputText.length, 900);
});

test('emit_duet_module validates patchOps strictly and JSON-RPC supports ping/notifications', () => {
  const emptyPatchMod = executeMcpWebToolCall(
    {
      action: 'emit_duet_module',
      module: { title: 'Broken Patch', ctaLabel: 'Apply', actionType: 'patch', patchOps: [] },
    },
    { revision: 1, snapshot: {} }
  );
  assert.equal(emptyPatchMod.isError, true);

  const unsafePatchMod = executeMcpWebToolCall(
    {
      action: 'emit_duet_module',
      module: {
        title: 'Unsafe Patch',
        ctaLabel: 'Apply',
        actionType: 'patch',
        patchOps: [{ op: 'replace', path: '/__proto__/polluted', value: 1 }],
      },
    },
    { revision: 1, snapshot: {} }
  );
  assert.equal(unsafePatchMod.isError, true);

  const validPatchMod = executeMcpWebToolCall(
    {
      action: 'emit_duet_module',
      module: {
        title: 'Tighten Recall',
        ctaLabel: 'Set 78%',
        actionType: 'patch',
        patchOps: [{ op: 'replace', path: '/targetRecall', value: 0.78 }],
      },
    },
    { revision: 1, snapshot: {} }
  );
  assert.equal(validPatchMod.isError, false);
  assert.equal(validPatchMod.normalizedRequest?.module?.patchOps?.length, 1);

  const pingRes = handleMcpWebJsonRpc({ jsonrpc: '2.0', id: 9, method: 'ping' }, { revision: 0, snapshot: {} });
  assert.equal(pingRes.error, undefined);
  assert.deepEqual(pingRes.result, {});

  const notifRes = handleMcpWebJsonRpc(
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { revision: 0, snapshot: {} }
  );
  assert.equal(notifRes.error, undefined);
});

test('sanitizeDuetContextLoop preserves valid persisted DuetUI state and strips corrupted entries', () => {
  const restored = sanitizeDuetContextLoop({
    signals: [
      { id: 's1', kind: 'branch_run', actor: 'human', detail: 'Started Branch A v1', timestamp: '2026-12-21T00:00:00Z' },
      { id: 's2', kind: 'invalid_kind', actor: 'human', detail: 'Ignore me' },
    ],
    dismissedModuleIds: ['duet_lean_recall'],
    acceptedCount: 3,
    customModules: [
      {
        id: 'm_good',
        title: 'Good Module',
        focus: 'grounding',
        rationale: 'Lower recall',
        ctaLabel: 'Apply',
        actionType: 'patch',
        patchOps: [{ op: 'replace', path: '/targetRecall', value: 0.8 }],
      },
      {
        id: 'm_bad',
        title: 'Bad Patch Module',
        actionType: 'patch',
        patchOps: [{ op: 'replace', path: '/__proto__/x', value: true }],
      },
    ],
  });

  assert.equal(restored.signals.length, 1);
  assert.equal(restored.signals[0].kind, 'branch_run');
  assert.deepEqual(restored.dismissedModuleIds, ['duet_lean_recall']);
  assert.equal(restored.acceptedCount, 3);
  assert.equal(restored.customModules.length, 1);
  assert.equal(restored.customModules[0].id, 'm_good');
});

