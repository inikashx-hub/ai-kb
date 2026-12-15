import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HASHROPE_MERSENNE_PRIME,
  HASHROPE_WEIGHT_RATIO,
  addMod61,
  appendRopeItem,
  commonPrefixLength,
  computeRopeStats,
  concatRopes,
  createRopeStore,
  exportRopeDelta,
  formatBytesCompact,
  fromArrayToRope,
  getRopeItemAt,
  hydrateRopeFromSnapshot,
  makeLeaf,
  prefixHash61,
  prependRopeItem,
  ropeToArray,
  ropesEqual,
  sliceHash61,
  sliceRope,
  splitRope,
} from '../web/lib/hashrope-core.mjs';
import {
  applyRollingCompaction,
  assembleTokenBudgetedMessages,
  buildLoopCheckpoint,
  hydrateCheckpointLoopContents,
  prepareCompactedLoopContext,
} from '../web/lib/agent-loop-core.mjs';
import { runManagedToolLoop } from '../web/lib/managed-agent-harness.mjs';
import {
  appendTurnPairToThread,
  branchFromUserNode,
  ensureThreadSchema,
  forkThreadFromNode,
  getThreadHashropeStats,
  retryFromModelNode,
  switchNodeBranch,
} from '../web/lib/project-core.mjs';
import { computeStudyChatHash } from '../web/lib/study-chats-core.mjs';

function assertWeightBalanced(store, rootHash, seen = new Set()) {
  if (!rootHash || seen.has(rootHash)) return;
  seen.add(rootHash);
  const node = store.get(rootHash);
  assert.ok(node, `Missing node ${rootHash}`);
  if (node.kind === 'leaf') {
    assert.equal(node.turnCount, 1);
    assert.equal(node.height, 1);
    return;
  }
  const left = store.get(node.leftHash);
  const right = store.get(node.rightHash);
  assert.ok(left && right, `Missing children for ${rootHash}`);
  assert.equal(node.turnCount, left.turnCount + right.turnCount);
  assert.ok(
    left.turnCount <= HASHROPE_WEIGHT_RATIO * right.turnCount &&
      right.turnCount <= HASHROPE_WEIGHT_RATIO * left.turnCount,
    `Weight balance violated at ${rootHash}: left=${left.turnCount}, right=${right.turnCount}`
  );
  assertWeightBalanced(store, node.leftHash, seen);
  assertWeightBalanced(store, node.rightHash, seen);
}

test('hashrope-core: Mersenne-prime 2^61-1 associativity & weight-balanced invariants hold under append/prepend/split/slice/concat', () => {
  assert.equal(HASHROPE_MERSENNE_PRIME, (1n << 61n) - 1n);
  const items = Array.from({ length: 64 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'model',
    parts: [{ text: `Turn #${i}: deterministic payload for ratio & seating analysis.` }],
  }));

  const store = createRopeStore();
  let appendRoot = '';
  for (const item of items) {
    appendRoot = appendRopeItem(store, appendRoot, item);
    assertWeightBalanced(store, appendRoot);
  }

  let prependRoot = '';
  for (let i = items.length - 1; i >= 0; i--) {
    prependRoot = prependRopeItem(store, prependRoot, items[i]);
    assertWeightBalanced(store, prependRoot);
  }

  const balancedRoot = fromArrayToRope(store, items);
  assertWeightBalanced(store, balancedRoot);

  // Exact sequence equality regardless of tree topology
  assert.equal(ropesEqual(store, appendRoot, store, balancedRoot), true);
  assert.equal(ropesEqual(store, prependRoot, store, balancedRoot), true);
  assert.equal(store.get(appendRoot).subtreeHash, store.get(balancedRoot).subtreeHash);
  assert.equal(store.get(prependRoot).subtreeHash, store.get(balancedRoot).subtreeHash);

  // Algebraic equivalence of split + concat at every cut point
  for (const cut of [0, 1, 7, 19, 32, 51, 63, 64]) {
    const { leftHash, rightHash } = splitRope(store, appendRoot, cut);
    if (leftHash) assertWeightBalanced(store, leftHash);
    if (rightHash) assertWeightBalanced(store, rightHash);
    const rejoined = concatRopes(store, leftHash, rightHash);
    assertWeightBalanced(store, rejoined);
    assert.equal(ropesEqual(store, rejoined, store, balancedRoot), true);
    assert.deepEqual(ropeToArray(store, rejoined), items);

    assert.equal(
      prefixHash61(store, balancedRoot, cut),
      leftHash ? BigInt(`0x${store.get(leftHash).subtreeHash}`) : 0n
    );
  }

  // O(log n) slice & indexed lookup equivalence
  const sliced = sliceRope(store, appendRoot, 11, 47);
  assertWeightBalanced(store, sliced);
  assert.deepEqual(ropeToArray(store, sliced), items.slice(11, 47));
  assert.equal(
    sliceHash61(store, appendRoot, 11, 47),
    BigInt(`0x${store.get(sliced).subtreeHash}`)
  );
  assert.deepEqual(getRopeItemAt(store, appendRoot, 29), items[29]);
  assert.equal(getRopeItemAt(store, appendRoot, 99), null);
});

test('hashrope-core: commonPrefixLength and content-addressed leaf deduplication work across branches', () => {
  const store = createRopeStore();
  const baseTurns = Array.from({ length: 12 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'model',
    parts: [{ text: `Shared KB passage [${i}]: ${'X'.repeat(300)}` }],
  }));

  const branchA = fromArrayToRope(store, baseTurns);
  const branchB = appendRopeItem(
    store,
    sliceRope(store, branchA, 0, 8),
    { role: 'user', parts: [{ text: 'Divergent follow-up question on branch B' }] }
  );
  assert.equal(commonPrefixLength(store, branchA, store, branchB), 8);

  // Cross-shape check (append-built vs balanced-built)
  let appendA = '';
  for (const t of baseTurns) appendA = appendRopeItem(store, appendA, t);
  assert.equal(commonPrefixLength(store, appendA, store, branchB), 8);

  // Repeated payload leaf deduplication
  const storeDup = createRopeStore();
  const repeatedDoc = { role: 'user', parts: [{ text: 'Repeated large context block '.repeat(60) }] };
  const h1 = makeLeaf(storeDup, repeatedDoc);
  const h2 = makeLeaf(storeDup, repeatedDoc);
  assert.equal(h1, h2);
  const metrics = storeDup.getMetrics();
  assert.equal(metrics.dedupHits, 1);
  assert.ok(metrics.dedupedBytes > 1500);
  assert.match(formatBytesCompact(metrics.dedupedBytes), /KB$/);
});

test('hashrope-core & agent-loop-core: dual-write checkpoint round-trip, JSON fallback, and rolling split compaction', async () => {
  const turns = Array.from({ length: 18 }, (_, i) => {
    if (i === 5) {
      return { role: 'model', parts: [{ functionCall: { name: 'search_kb', args: { query: 'ratios' } } }] };
    }
    if (i === 6) {
      return { role: 'user', parts: [{ functionResponse: { name: 'search_kb', response: { result: 'ok' } } }] };
    }
    return { role: i % 2 === 0 ? 'user' : 'model', parts: [{ text: `Round turn ${i}` }] };
  });

  const compacted = applyRollingCompaction({
    contents: turns,
    keepRecentTurns: 12,
  });
  assert.equal(compacted.compacted, true);
  assert.ok(compacted.ropeRootHash);
  assert.ok(compacted.hashropeStats.totalTurns < turns.length);
  // Ensure functionCall/functionResponse pair was kept intact
  const fnCallIdx = compacted.contents.findIndex(t => t.parts?.some(p => p.functionCall));
  if (fnCallIdx >= 0) {
    assert.ok(compacted.contents[fnCallIdx + 1]?.parts?.some(p => p.functionResponse));
  }

  const cp = buildLoopCheckpoint({
    jobId: 'job-hr-1',
    runId: 'run-hr-1',
    round: 5,
    model: 'gemini-4-hydrogen',
    loopContents: compacted.contents,
    ropeStore: compacted.ropeStore,
    ropeRootHash: compacted.ropeRootHash,
    hashropeStats: compacted.hashropeStats,
  });
  assert.ok(cp.ropeRootHash);
  assert.ok(cp.ropeNodesDelta && Object.keys(cp.ropeNodesDelta).length > 0);
  assert.equal(cp.hashropeStats.prefixHash, compacted.hashropeStats.prefixHash);

  // Hydrate strictly from ropeNodesDelta with loopContents removed (proving self-contained rope dual-write)
  const ropeOnlyCp = { ...cp, loopContents: [] };
  const hydratedFromRope = hydrateCheckpointLoopContents(ropeOnlyCp);
  assert.equal(hydratedFromRope.source, 'hashrope');
  assert.equal(hydratedFromRope.messages.length, compacted.contents.length);
  assert.equal(hydratedFromRope.messages[0].parts[0].text, turns[0].parts[0].text);

  // Transparent JSON fallback when legacy checkpoint lacks ropeRootHash
  const legacyCp = { loopContents: turns.slice(0, 4) };
  const hydratedFallback = hydrateCheckpointLoopContents(legacyCp);
  assert.equal(hydratedFallback.source, 'json_fallback');
  assert.equal(hydratedFallback.messages.length, 4);
  assert.ok(hydratedFallback.ropeRootHash);
  assert.equal(hydratedFallback.hashropeStats.mode, 'json_fallback');

  // prepareCompactedLoopContext + runManagedToolLoop emit Hashrope metadata
  const prep = await prepareCompactedLoopContext({ contents: turns, turnThreshold: 10, keepRecentTurns: 6 });
  assert.equal(prep.compacted, true);
  assert.ok(prep.ropeRootHash);

  const emittedCheckpoints = [];
  let roundCounter = 0;
  const loopRes = await runManagedToolLoop({
    keys: ['AIzaTestKey1'],
    primaryModel: 'gemini-4-hydrogen',
    contents: [{ role: 'user', parts: [{ text: 'Solve DI question' }] }],
    toolDeclarations: [{ name: 'calc', parameters: { type: 'OBJECT', properties: {} } }],
    generateRound: async () => {
      roundCounter += 1;
      if (roundCounter === 1) {
        return {
          functionCalls: [{ name: 'calc', args: { expr: '12*15' } }],
          content: { role: 'model', parts: [{ functionCall: { name: 'calc', args: { expr: '12*15' } } }] },
          text: '',
        };
      }
      return { functionCalls: [], text: 'Answer is 180.' };
    },
    executeCallBatch: async ({ calls }) => ({
      paused: false,
      responseParts: calls.map(c => ({ functionResponse: { name: c.name, response: { result: 180 } } })),
    }),
    onRoundCheckpoint: info => emittedCheckpoints.push(info),
  });
  assert.equal(loopRes.completed, true);
  assert.equal(loopRes.text, 'Answer is 180.');
  assert.equal(emittedCheckpoints.length, 1);
  assert.ok(emittedCheckpoints[0].ropeRootHash);
  assert.equal(emittedCheckpoints[0].hashropeStats.totalTurns, 3);
});

test('project-core & study-chats-core: branching study chats share Hashrope prefixes and detect middle-turn edits', () => {
  let th = ensureThreadSchema({ id: 'coord-1', title: 'Coordinator', role: 'coordinator', nodes: [] });
  assert.equal(getThreadHashropeStats(th).mode, 'empty');

  th = appendTurnPairToThread(th, {
    userText: 'Explain SBI PO Mains DI mixture trap',
    modelText: 'Step 1: ' + 'middle invariant detail '.repeat(20) + 'End summary.',
    isStreaming: false,
  }).thread;
  th = appendTurnPairToThread(th, {
    userText: 'Give a 3-line shortcut',
    modelText: 'Multiply replacement ratios cleanly.',
    isStreaming: false,
  }).thread;

  const statsRoot = getThreadHashropeStats(th);
  assert.equal(statsRoot.mode, 'dual_write');
  assert.equal(statsRoot.totalTurns, 4);
  assert.ok(th.ropeRootHash);

  // Fork at the first model turn (first 2 turns of 4)
  const firstModelId = th.nodes[1].id;
  const forked = forkThreadFromNode(th, firstModelId, 'Shortcut Branch', '2026-12-15');
  assert.equal(forked.ropeParentRootHash, th.ropeRootHash);
  const forkStats = getThreadHashropeStats(forked, [th, forked]);
  assert.equal(forkStats.sharedPrefixTurns, 2);
  assert.ok(forkStats.sharedNodes >= 3);
  assert.ok(forkStats.dedupedBytes > 0);

  // Hydrate fork cleanly from ropeNodes even if legacy nodes array is absent
  const rehydratedFork = ensureThreadSchema({
    ...forked,
    nodes: [],
    activeRootId: '',
  });
  assert.equal(rehydratedFork.nodes.length, 2);
  assert.equal(rehydratedFork.nodes[0].text, 'Explain SBI PO Mains DI mixture trap');

  // Branch & retry & switchNodeBranch keep Hashrope synchronized
  const branched = branchFromUserNode(th, th.nodes[2].id, 'Alternative follow-up', {
    modelText: 'Alternative answer',
    isStreaming: false,
  }).thread;
  assert.notEqual(branched.ropeRootHash, th.ropeRootHash);
  const retried = retryFromModelNode(branched, branched.nodes[branched.nodes.length - 1].id, {
    modelText: 'Retried answer',
    isStreaming: false,
  }).thread;
  assert.notEqual(retried.ropeRootHash, branched.ropeRootHash);
  const switched = switchNodeBranch(retried, retried.nodes[retried.nodes.length - 1].id, -1);
  assert.equal(switched.hashropeStats.subtreeHash, branched.hashropeStats.subtreeHash);
  assert.equal(
    ropesEqual(
      createRopeStore(switched.ropeNodes),
      switched.ropeRootHash,
      createRopeStore(branched.ropeNodes),
      branched.ropeRootHash
    ),
    true
  );

  // Legacy thread fallback detection
  const legacyThread = ensureThreadSchema({
    id: 'legacy-th',
    role: 'worker',
    nodes: [
      { id: 'lu1', parentId: null, role: 'user', text: 'Legacy prompt', activeChildId: 'lm1' },
      { id: 'lm1', parentId: 'lu1', role: 'model', text: 'Legacy response', activeChildId: '' },
    ],
  });
  const legacyStats = getThreadHashropeStats(legacyThread);
  assert.equal(legacyStats.mode, 'json_fallback');
  assert.equal(legacyStats.totalTurns, 2);

  // computeStudyChatHash detects middle-of-turn edits beyond head/tail 80 chars
  const longA = 'A'.repeat(120) + 'MIDDLE_ALPHA' + 'Z'.repeat(120);
  const longB = 'A'.repeat(120) + 'MIDDLE_BRAVO' + 'Z'.repeat(120);
  const tA = {
    id: 't-hash',
    title: 'Middle Edit Test',
    nodes: [{ id: 'u1', parentId: null, role: 'user', text: longA, activeChildId: '' }],
  };
  const tB = {
    id: 't-hash',
    title: 'Middle Edit Test',
    nodes: [{ id: 'u1', parentId: null, role: 'user', text: longB, activeChildId: '' }],
  };
  assert.notEqual(computeStudyChatHash(tA), computeStudyChatHash(tB));
});

test('agent-loop-core: assembleTokenBudgetedMessages emits deterministic Hashrope prefix tracking across budget trims', () => {
  const shortTurns = [
    { role: 'user', parts: [{ text: 'First objective turn' }] },
    { role: 'model', parts: [{ text: 'Initial plan response' }] },
    { role: 'user', parts: [{ text: 'Latest follow-up prompt' }] },
  ];
  const fitA = assembleTokenBudgetedMessages(shortTurns, { maxTokens: 16_000 });
  const fitB = assembleTokenBudgetedMessages(shortTurns, { maxTokens: 16_000 });
  assert.ok(fitA.ropeRootHash);
  assert.equal(fitA.ropeRootHash, fitB.ropeRootHash);
  assert.equal(fitA.stats.prefixHash, fitA.hashropeStats.prefixHash);
  assert.equal(fitA.stats.sharedPrefixTurns, 3);
  assert.deepEqual(ropeToArray(fitA.ropeStore, fitA.ropeRootHash), fitA.contents);

  // Force budget trimming on middle turns while keeping turn 0 anchor
  const longTurns = Array.from({ length: 18 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'model',
    parts: [{ text: `Turn ${i}: ` + 'budget padding token payload '.repeat(120) }],
  }));
  longTurns.push({ role: 'user', parts: [{ text: 'Final budgeted question' }] });

  const trimmed = assembleTokenBudgetedMessages(longTurns, { maxTokens: 4096 });
  assert.ok(trimmed.droppedMessages.length > 0);
  assert.ok(trimmed.ropeRootHash);
  assert.equal(trimmed.stats.prefixHash, trimmed.hashropeStats.prefixHash);
  assert.ok(trimmed.stats.sharedPrefixTurns >= 1);
  assert.deepEqual(ropeToArray(trimmed.ropeStore, trimmed.ropeRootHash), trimmed.contents);
});

