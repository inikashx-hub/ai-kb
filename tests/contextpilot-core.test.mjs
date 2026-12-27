import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import {
  CONTEXTPILOT_VERSION,
  canonicalizeProjectSources,
  canonicalizeSystemPromptSections,
  canonicalizeToolDeclarations,
  computePrefixHash61,
  deduplicateConversationContextTurns,
  indexAndDeduplicateContextBlocks,
  normalizeContextPilotIndex,
  stabilizeCoordinatorGrounding,
  trackPrefixCacheTelemetry,
} from '../web/lib/contextpilot-core.mjs';
import {
  buildCoordinatorRetrievalGrounding,
  buildCoordinatorRetrievalGroundingWithIndex,
} from '../web/lib/project-core.mjs';
import {
  buildTutorSystemPromptCore,
  buildTutorSystemPromptLayoutCore,
} from '../web/lib/agent-runtime-core.mjs';
import {
  assembleTokenBudgetedMessages,
  buildLoopCheckpoint,
  hydrateCheckpointLoopContents,
} from '../web/lib/agent-loop-core.mjs';
import { runManagedToolLoop } from '../web/lib/managed-agent-harness.mjs';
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

test('contextpilot-core: Two-Zone system prompt preserves byte-identical static prefix hash across dynamic KG & memory updates', () => {
  const sourcesTurn1 = [
    { id: 'doc-b', title: 'Basel III Norms', citeKey: 'S2', category: 'GA', text: 'Capital adequacy ratio rules for Indian public sector banks and TIER-1 buffers.'.repeat(3) },
    { id: 'doc-a', title: 'RBI PSL Circular', citeKey: 'S1', category: 'GA', text: 'Priority sector lending targets 40% ANBC with 12% weaker sections sub-target.'.repeat(3) },
    { id: 'doc-a-dup', title: 'RBI PSL Circular', url: 'https://kb.test/rbi-psl', citeKey: 'S1', category: 'GA', text: 'Priority sector lending targets 40% ANBC with 12% weaker sections sub-target.'.repeat(3) },
  ];
  const sourcesTurn2Reordered = [sourcesTurn1[2], sourcesTurn1[1], sourcesTurn1[0]];

  const layoutTurn1 = buildTutorSystemPromptLayoutCore({
    instructions: 'Always cite exact circular percentages and verify weaker section targets.',
    sources: sourcesTurn1,
    projectMemory: '- Turn 1 memory: User confused weaker sections with small farmers.',
    knowledgeGraphContext: 'Entity: PSL -> 40% ANBC (Turn 1 lookup)',
    threadRole: 'worker',
    toolsEnabled: true,
  });

  const layoutTurn2 = buildTutorSystemPromptLayoutCore({
    instructions: 'Always cite exact circular percentages and verify weaker section targets.',
    sources: sourcesTurn2Reordered,
    projectMemory: '- Turn 1 memory: User confused weaker sections with small farmers.\n- Turn 2 memory: Reviewed Export Credit.',
    knowledgeGraphContext: 'Entity: Export Credit -> incremental 2% ANBC cap (Turn 2 lookup)',
    threadRole: 'worker',
    toolsEnabled: true,
    priorSourceOrder: layoutTurn1.sourceOrder,
  });

  // Static prefix (rules + instructions + canonicalized deduplicated sources) is byte-identical!
  assert.equal(layoutTurn1.staticPrefixHash, layoutTurn2.staticPrefixHash);
  assert.equal(layoutTurn1.prefixText, layoutTurn2.prefixText);
  assert.equal(layoutTurn1.deduplicatedSourceCount, 1);

  // Full prompt includes dynamic tail sections strictly AFTER Loaded Project Knowledge Sources
  const promptStr = buildTutorSystemPromptCore({
    instructions: 'Follow SBI PO rubric.',
    sources: sourcesTurn1,
    projectMemory: '- Dynamic memory bullet',
    knowledgeGraphContext: 'KG timeline item',
    threadRole: 'worker',
  });
  const srcPos = promptStr.indexOf('### Loaded Project Knowledge Sources');
  const memPos = promptStr.indexOf('### Shared Project Memory');
  const kgPos = promptStr.indexOf('### Unified Cross-Session Knowledge Graph');
  assert.ok(srcPos > 0);
  assert.ok(memPos > srcPos);
  assert.ok(kgPos > memPos);
});

test('contextpilot-core: canonicalizeToolDeclarations locks prefix indices and appends newly discovered tools at tail', () => {
  const initialTools = [
    { name: 'search_kb_hybrid', description: 'Search KB' },
    { name: 'vm_read_file', description: 'Read file' },
    { name: 'discover_mcp_tools', description: 'Discover MCP tools' },
  ];
  const pass1 = canonicalizeToolDeclarations(initialTools, []);
  assert.deepEqual(pass1.order, ['discover_mcp_tools', 'search_kb_hybrid', 'vm_read_file']);

  // Round 2 shuffles declaration input order AND injects two newly discovered MCP tools
  const shuffledWithDiscovery = [
    { name: 'mcp__github__search_code', description: 'GitHub search' },
    { name: 'discover_mcp_tools', description: 'Discover MCP tools' },
    { name: 'mcp__github__create_issue', description: 'GitHub create issue' },
    { name: 'vm_read_file', description: 'Read file' },
    { name: 'search_kb_hybrid', description: 'Search KB' },
  ];
  const pass2 = canonicalizeToolDeclarations(shuffledWithDiscovery, pass1.order);
  assert.equal(pass2.preservedCount, 3);
  assert.equal(pass2.appendedCount, 2);
  // First 3 slots MUST stay byte-for-byte in exact prefix positions
  assert.deepEqual(pass2.order.slice(0, 3), pass1.order);
  // Newly discovered tools sorted canonically at the tail
  assert.deepEqual(pass2.order.slice(3), ['mcp__github__create_issue', 'mcp__github__search_code']);
});

test('contextpilot-core & project-core: stabilizes coordinator retrieval grounding order and annotates duplicate/cached hits', () => {
  const hitA = {
    title: 'RBI PSL Circular',
    category: 'GA',
    topicKey: 'sbi-po/ga/rbi-psl',
    url: 'https://kb.test/psl-p1.md',
    matchedQuestions: ['What is the ANBC target?'],
  };
  const hitB = {
    title: 'Adjectives Traps',
    category: 'English',
    topicKey: 'sbi-po/english/adjectives',
    url: 'https://kb.test/adj.md',
    matchedQuestions: ['When to use elder vs older?'],
  };
  const hitC = {
    title: 'Basel III Buffers',
    category: 'GA',
    topicKey: 'sbi-po/ga/basel-iii',
    url: 'https://kb.test/basel.md',
    matchedQuestions: ['What is CCB %?'],
  };

  // Turn 1: preserves classic string format while seeding ContextPilot index
  const turn1 = buildCoordinatorRetrievalGroundingWithIndex({
    goal: 'Master PSL ANBC targets and adjectives',
    searchResults: [hitA, hitB],
  });
  assert.match(turn1.text, /Matching KB Evidence \(2 hits\):/);
  assert.equal(turn1.contextIndex.blocks.length, 2);

  // Turn 2: rank jitter flips hitB above hitA, plus adds hitC & a duplicate alias of hitA!
  const hitAAlias = { ...hitA, title: 'RBI PSL Duplicate Alias' };
  const turn2 = buildCoordinatorRetrievalGroundingWithIndex({
    goal: 'Master PSL ANBC targets and Basel III',
    searchResults: [hitB, hitC, hitA, hitAAlias],
    contextIndex: turn1.contextIndex,
  });

  // hitA and hitB remain in cached prefix slots ahead of hitC novel delta!
  const posHitA = turn2.text.indexOf('RBI PSL Circular');
  const posHitB = turn2.text.indexOf('Adjectives Traps');
  const posHitC = turn2.text.indexOf('Basel III Buffers');
  assert.ok(posHitA > 0 && posHitB > posHitA, 'Admission order hitA -> hitB must be preserved');
  assert.ok(posHitC > posHitB, 'Novel hitC must appear in Retrieval Deltas tail');
  assert.match(turn2.text, /cached prefix hits/);
  assert.match(turn2.text, /Retrieval Deltas/);
  assert.match(turn2.text, /\[Dedup: matches ctx_1\]/);
  assert.ok(turn2.stats.savedBytes > 0);
  assert.ok(turn2.stats.deduplicatedCount >= 3);

  // Classic string wrapper remains backward compatible
  const plainStr = buildCoordinatorRetrievalGrounding({ goal: 'PSL', searchResults: [hitA] });
  assert.equal(typeof plainStr, 'string');
  assert.match(plainStr, /\[Hit 1\] RBI PSL Circular/);
});

test('contextpilot-core & agent-loop-core: deduplicates repeated KB tool turns and preserves ContextPilot index across checkpoints', () => {
  const bigSearchResult = {
    ok: true,
    results: Array.from({ length: 4 }, (_, i) => ({
      title: `Circular Part ${i + 1}`,
      topicKey: `sbi-po/ga/c-${i + 1}`,
      snippet: 'Priority sector lending ANBC norms require 40% total and 18% agriculture. '.repeat(3),
    })),
  };

  const turns = [
    { role: 'user', parts: [{ text: 'Search PSL circular norms and verify percentages.' }] },
    { role: 'model', parts: [{ functionCall: { id: 'c1', name: 'search_kb_hybrid', args: { query: 'PSL norms' } } }] },
    { role: 'user', parts: [{ functionResponse: { id: 'c1', name: 'search_kb_hybrid', response: { result: bigSearchResult } } }] },
    { role: 'model', parts: [{ text: 'Initial lookup complete. Checking again for confirmation.' }] },
    { role: 'user', parts: [{ text: 'Re-run search_kb_hybrid with same query.' }] },
    { role: 'model', parts: [{ functionCall: { id: 'c2', name: 'search_kb_hybrid', args: { query: 'PSL norms' } } }] },
    { role: 'user', parts: [{ functionResponse: { id: 'c2', name: 'search_kb_hybrid', response: { result: bigSearchResult } } }] },
  ];

  const budgeted = assembleTokenBudgetedMessages(turns, { maxTokens: 32000 });
  assert.ok(budgeted.stats.contextPilotDeduplicatedBlocks >= 1);
  assert.ok(budgeted.stats.contextPilotSavedBytes > 300);
  assert.ok(budgeted.stats.contextPilotPrefixHash);
  assert.equal(budgeted.contextIndex.version, CONTEXTPILOT_VERSION);

  // First response stays intact in prefix; second response becomes compact back-reference annotation
  const firstResp = budgeted.contents[2].parts[0].functionResponse.response.result;
  const secondResp = budgeted.contents[6].parts[0].functionResponse.response.result;
  assert.equal(Array.isArray(firstResp.results), true);
  assert.equal(secondResp.contextPilotDeduplicated, true);
  assert.match(secondResp.note, /ContextPilot: Reused ctx_1/);

  // Checkpoint + hydrate round-trip preserves contextIndex
  const cp = buildLoopCheckpoint({
    jobId: 'job-cp-1',
    runId: 'run-cp-1',
    loopContents: budgeted.contents,
    contextIndex: budgeted.contextIndex,
    round: 3,
  });
  const hydrated = hydrateCheckpointLoopContents(cp);
  assert.equal(hydrated.contextIndex.blocks.length, budgeted.contextIndex.blocks.length);
  assert.equal(hydrated.contextIndex.stats.savedBytes, budgeted.contextIndex.stats.savedBytes);
});

test('managed-agent-harness: stabilizes tool prefixes, tracks Gemini usageMetadata cached tokens, and deduplicates repeated KB results', async () => {
  const seenToolOrders = [];
  const seenTurnPayloads = [];
  const checkpoints = [];
  let roundCounter = 0;

  const bigKbPayload = {
    ok: true,
    results: [{ title: 'RBI Master Circular', snippet: 'CRR and SLR requirements updated for scheduled commercial banks. '.repeat(6) }],
  };

  const res = await runManagedToolLoop({
    keys: ['AIzaFakeKey123456'],
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: [],
    contents: [{ role: 'user', parts: [{ text: 'Search KB, discover extra MCP tool, search again, then answer.' }] }],
    systemInstruction: 'You are a tutor.\n### Project Instructions\nAlways cite [S1].',
    toolDeclarations: [
      { name: 'search_kb_hybrid', description: 'Search KB', parameters: { type: 'OBJECT', properties: { query: { type: 'STRING' } } } },
      { name: 'discover_mcp_tools', description: 'Discover MCP tools', parameters: { type: 'OBJECT', properties: { query: { type: 'STRING' } } } },
    ],
    resolveToolDeclarations: async ({ round }) => {
      if (round >= 1) {
        return [
          { name: 'discover_mcp_tools', description: 'Discover MCP tools', parameters: { type: 'OBJECT', properties: { query: { type: 'STRING' } } } },
          { name: 'mcp__notion__search', description: 'Notion search', parameters: { type: 'OBJECT', properties: { q: { type: 'STRING' } } } },
          { name: 'search_kb_hybrid', description: 'Search KB', parameters: { type: 'OBJECT', properties: { query: { type: 'STRING' } } } },
        ];
      }
      return undefined;
    },
    compactionByteThreshold: 500_000,
    enableFocusTools: false,
    onRoundCheckpoint: cp => checkpoints.push(cp),
    generateRound: async ({ toolDeclarations, contents, round }) => {
      seenToolOrders.push(toolDeclarations.map(d => d.name));
      seenTurnPayloads.push(contents);
      roundCounter += 1;

      if (roundCounter === 1) {
        return {
          functionCalls: [{ id: 'tc1', name: 'search_kb_hybrid', args: { query: 'CRR' } }],
          text: '',
          content: { role: 'model', parts: [{ functionCall: { id: 'tc1', name: 'search_kb_hybrid', args: { query: 'CRR' } } }] },
          usageMetadata: { promptTokenCount: 1200, cachedContentTokenCount: 0 },
        };
      }
      if (roundCounter === 2) {
        return {
          functionCalls: [{ id: 'tc2', name: 'search_kb_hybrid', args: { query: 'SLR' } }],
          text: '',
          content: { role: 'model', parts: [{ functionCall: { id: 'tc2', name: 'search_kb_hybrid', args: { query: 'SLR' } } }] },
          usageMetadata: { promptTokenCount: 1600, cachedContentTokenCount: 1100 },
        };
      }
      return {
        functionCalls: [],
        text: 'Both CRR and SLR rules verified via ContextPilot-cached prefix.',
        usageMetadata: { promptTokenCount: 1800, cachedContentTokenCount: 1450 },
      };
    },
    executeCallBatch: async ({ calls }) => ({
      paused: false,
      responseParts: calls.map(fc => ({
        functionResponse: {
          ...(fc.id ? { id: fc.id } : {}),
          name: fc.name,
          response: { result: bigKbPayload },
        },
      })),
    }),
  });

  assert.equal(res.completed, true);
  assert.match(res.text, /ContextPilot-cached prefix/);

  // Round 1 tools stay in slots 0..1 (canonical sorted order) when Round 2+ shuffles input & injects mcp__notion__search
  assert.deepEqual(seenToolOrders[0].slice(0, 2), ['discover_mcp_tools', 'search_kb_hybrid']);
  assert.deepEqual(seenToolOrders[1].slice(0, 3), ['discover_mcp_tools', 'search_kb_hybrid', 'mcp__notion__search']);

  // Round 3 contents had duplicate tc2 KB payload deduplicated
  const round3Serialized = JSON.stringify(seenTurnPayloads[2]);
  assert.match(round3Serialized, /ContextPilot: Reused ctx_/);

  // Prefix-cache telemetry accumulated Gemini cachedContentTokenCount accurately
  assert.equal(res.contextPilotStats.totalLookups, 3);
  assert.ok(res.contextPilotStats.prefixHits >= 1);
  assert.equal(res.contextPilotStats.promptTokensTotal, 4600);
  assert.equal(res.contextPilotStats.cachedTokensTotal, 2550);
  assert.ok(res.contextPilotStats.kvCacheHitRatio > 0.5);
  assert.ok(res.contextPilotStats.savedBytes > 250);
  assert.ok(checkpoints.length >= 2);
  assert.ok(checkpoints[checkpoints.length - 1].contextIndex?.stats?.promptTokensTotal > 0);
});

test('server-runs & WorkspaceDO: persists context_pilot_json across runs and exposes inspection helpers/endpoints', async () => {
  const store = createAgentRunStore();
  const sampleIdx = normalizeContextPilotIndex({
    systemPrefixHash: 'ab12cd34ef',
    toolPrefixHash: '11223344aa',
    toolOrder: ['search_kb_hybrid', 'vm_read_file'],
    sourceOrder: ['doc-a'],
    blocks: [{ cid: 'ctx_1', key: 'sbi-po/ga/psl', kind: 'kb_hit', digest61: '9988aabb', bytes: 420, hitCount: 3 }],
    stats: { totalLookups: 4, prefixHits: 3, deduplicatedBlocks: 2, savedBytes: 840, promptTokensTotal: 4000, cachedTokensTotal: 3000 },
  });

  const created = store.createRun({
    runId: 'run-ctxpilot-1',
    workspaceId: 'ws-alpha',
    kind: 'chat',
    contextIndex: sampleIdx,
  });
  assert.equal(created.contextIndex.systemPrefixHash, 'ab12cd34ef');
  assert.equal(created.contextIndex.stats.kvCacheHitRatio, 0.75);

  const fetched = await store.getRunContextPilotAsync('run-ctxpilot-1');
  assert.equal(fetched.ok, true);
  assert.equal(fetched.source, 'persisted');
  assert.equal(fetched.stats.prefixHits, 3);
  assert.equal(fetched.stats.kvCacheHitRatio, 0.75);
  store.close();

  // WorkspaceDO end-to-end check: schema migration, updateDurableRun, SSE usageMetadata, and HTTP endpoint
  const sqliteDb = new DatabaseSync(':memory:');
  const state = {
    storage: {
      ...makeMemoryStorage(),
      sql: makeMockSqlStorage(sqliteDb),
    },
    blockConcurrencyWhile: async fn => fn(),
  };
  const doInstance = new WorkspaceDO(state, {
    GEMINI_API_KEY: 'AIzaFakeEdgeKey',
    __FETCH_GEMINI: async () => new Response(
      [
        `data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'Cached answer.' }] } }] })}`,
        `data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [] } }], usageMetadata: { promptTokenCount: 2000, cachedContentTokenCount: 1500 } })}`,
        'data: [DONE]',
      ].join('\n\n'),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    ),
  });

  const stepOut = await doInstance.executeWorkerGeminiModelStep({
    env: doInstance.env,
    step: { model: 'gemini-4-hydrogen', apiKey: 'AIzaFakeEdgeKey', isFallback: false },
    effectiveLevel: 'HIGH',
    contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
    primaryModel: 'gemini-4-hydrogen',
  });
  assert.equal(stepOut.text, 'Cached answer.');
  assert.equal(stepOut.usageMetadata.cachedContentTokenCount, 1500);

  const tracked = trackPrefixCacheTelemetry(sampleIdx, {
    systemPrefixHash: 'ab12cd34ef',
    toolPrefixHash: '11223344aa',
    usageMetadata: stepOut.usageMetadata,
    round: 5,
  });

  const runId = doInstance.ensureDurableRunForJob({
    jobId: 'job-edge-ctxpilot-1',
    threadId: 'thread-1',
    contextIndex: tracked.contextIndex,
  });
  const httpRes = await doInstance.fetch(new Request(`https://worker.test/api/edge/runs/${runId}/context-pilot`, { method: 'GET' }));
  assert.equal(httpRes.status, 200);
  const body = await httpRes.json();
  assert.equal(body.ok, true);
  assert.equal(body.source, 'persisted');
  assert.equal(body.stats.promptTokensTotal, 6000);
  assert.equal(body.stats.cachedTokensTotal, 4500);
  assert.equal(body.stats.kvCacheHitRatio, 0.75);

  sqliteDb.close();
});
