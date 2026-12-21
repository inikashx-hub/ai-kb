import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRoleFallbackModels,
  extractGeminiFunctionCalls,
  formatCompactModelName,
  formatToolArgsPreview,
  getKbToolDeclarations,
  normalizeRoleRouting,
  normalizeRoleThinkingLevel,
  normalizeToolCalls,
  resolveRoleExecutionRoute,
  upsertToolCallEvent,
} from './project/routing-tools.js';
import {
  buildUnifiedLibraryCatalog,
  buildWorkspaceBackupSnapshot,
  classifyLibraryStorageOrigin,
  filterUnifiedLibrary,
  mergeCloudAndLocalWorkspaceState,
  parseReminderPresetMs,
  parseWorkspaceBackupSnapshot,
  resolveEdgeApiEndpoints,
  sortNotificationsNewestFirst,
  validateEdgeRelayTargetUrl,
} from './project/library-edge.js';
import {
  buildCoordinatorRetrievalGrounding,
  buildSearchTutorSeedPrompt,
  buildStudyRemediationPrompt,
  buildTopicTutorSeedPrompt,
  buildWeakRadarDispatchGoal,
  computeAdaptiveContextBudget,
  normalizeDynamicDraftQuery,
  normalizeKbPathKey,
  normalizeSearchBridgeQuery,
  resolveLibraryPinTargetForKbResult,
  selectTargetCandidatesForWindow,
} from './project/retrieval-grounding.js';
import {
  appendTurnPairToThread,
  branchFromUserNode,
  buildSandboxedArtifactSrcdoc,
  ensureThreadSchema,
  evaluateArtifactQuiz,
  forkThreadFromNode,
  getActiveThreadNodes,
  mergeVersionedArtifacts,
  normalizeArtifactQuizData,
  parseArtifactsFromResponse,
  parseSlashCommand,
  recordMemoryNotesWithProvenance,
  renderMarkdownSafe,
  resolveQuarantinedMemoryEntry,
  switchNodeBranch,
  validateArtifactBridgeMessage,
} from './project/threads-synthesis.js';

test('routing-tools: KB declarations, tool-call normalization, role routing, and fallbacks', () => {
  const decls = getKbToolDeclarations();
  assert.ok(decls.some((d: { name: string }) => d.name === 'search_kb_hybrid'));

  const updated = upsertToolCallEvent([], { id: 'tc1', name: 'search_kb_hybrid', status: 'running', args: { query: 'rbi' } });
  const done = upsertToolCallEvent(updated, { id: 'tc1', name: 'search_kb_hybrid', status: 'done', summary: '3 hits' });
  assert.equal(done.length, 1);
  assert.equal(done[0].status, 'done');
  assert.equal(normalizeToolCalls([{ name: 'x', status: 'running' }], true)[0].status, 'done');
  assert.match(formatToolArgsPreview({ query: 'crr ratio' }), /crr/);

  const extracted = extractGeminiFunctionCalls({
    content: { parts: [{ functionCall: { name: 'grep_kb_corpus', args: { pattern: 'SLR' } } }] },
  });
  assert.equal(extracted.functionCalls.length, 1);
  assert.equal(extracted.functionCalls[0].name, 'grep_kb_corpus');

  const routing = normalizeRoleRouting({
    coordinator: { model: 'gemini-4-hydrogen', thinkingLevel: 'XHIGH' },
    worker: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'XHIGH' },
    side: { model: 'gemini-1.5-pro', thinkingLevel: 'LOW' },
  });
  assert.equal(routing.coordinator.thinkingLevel, 'XHIGH');
  assert.notEqual(routing.worker.thinkingLevel, 'XHIGH');
  assert.equal(normalizeRoleThinkingLevel('XHIGH', 'HIGH', false), 'HIGH');
  assert.ok(buildRoleFallbackModels('gemini-4-hydrogen', 'coordinator').length >= 1);
  assert.ok(resolveRoleExecutionRoute(routing, 'worker').primaryModel);
  assert.ok(formatCompactModelName('gemini-4-hydrogen').length > 0);
});

test('library-edge: backup round-trip, catalog filtering, edge URLs, and state merge', () => {
  const { thread: th } = appendTurnPairToThread(ensureThreadSchema({ id: 'th-1', title: 'Quant' }), {
    userText: 'Explain CI',
    modelText: 'CI = P(1+r)^t - P',
    isStreaming: false,
  });
  const snap = buildWorkspaceBackupSnapshot({
    threads: [th],
    activeThreadId: th.id,
    instructions: 'Be concise',
    projectMemory: '- Weak in puzzles',
  });
  const parsed = parseWorkspaceBackupSnapshot(JSON.stringify(snap));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data.threads.length, 2);
  assert.equal(parseWorkspaceBackupSnapshot('{bad json').ok, false);

  assert.equal(classifyLibraryStorageOrigin({ originHint: 'local' }), 'local');
  assert.equal(classifyLibraryStorageOrigin({ url: 'https://user.github.io/site/a.md' }), 'github');
  const catalog = buildUnifiedLibraryCatalog({
    topics: [{ topic_key: 'quant/ci', title: 'Compound Interest', subject: 'quant' }],
    customNotes: [{ id: 'n1', title: 'RBI Formula', content: 'CRR 4.5%' }],
  });
  assert.ok(catalog.length >= 2);
  const filtered = filterUnifiedLibrary(catalog, { query: 'compound' });
  assert.ok(filtered.some((i: { title?: string }) => /Compound/i.test(i.title || '')));

  assert.equal(validateEdgeRelayTargetUrl('http://evil.com/api').ok, false);
  assert.equal(validateEdgeRelayTargetUrl('https://my-app.workers.dev/api/edge/health').ok, true);
  const ep = resolveEdgeApiEndpoints('https://my-app.workers.dev');
  assert.ok(ep?.syncUrl?.includes('workers.dev'));

  const merged = mergeCloudAndLocalWorkspaceState(
    { threads: [th], projectMemory: 'local' },
    { threads: [], projectMemory: 'cloud' }
  );
  assert.equal(merged.threads.length, 2);
  assert.equal(merged.threads.some((t: { id: string }) => t.id === th.id), true);
  assert.ok(parseReminderPresetMs('15m', 1000).fireAtMs > 1000);
  const sorted = sortNotificationsNewestFirst([
    { id: 'old', createdAt: '2025-01-01T00:00:00Z' },
    { id: 'new', createdAt: '2025-01-02T00:00:00Z' },
  ]);
  assert.equal(sorted[0].id, 'new');
});

test('retrieval-grounding: query normalization, adaptive budget, coordinator grounding, and prompts', () => {
  assert.equal(normalizeDynamicDraftQuery('  What   is   RBI   CRR? ').retrieveQuery, 'What is RBI CRR?');
  assert.equal(normalizeSearchBridgeQuery('the quick rbi repo rate 6.5% today').includes('6.5%'), true);
  assert.equal(normalizeKbPathKey('  https://example.com/DOCS/A.MD/  '), 'docs/a.md');

  const cands = [
    { id: 'c1', rrfScore: 0.9, doc_type: 'topic_rollup', outcome: 'BOTTLENECK', summary: 'CRR 4.5%' },
    { id: 'c2', rrfScore: 0.85, doc_type: 'session_digest', outcome: 'SPEED_DRILL', summary: 'Ratio drill' },
    { id: 'c3', rrfScore: 0.1, doc_type: 'session_digest', outcome: 'PASS', summary: 'Low match' },
  ];
  const budget = computeAdaptiveContextBudget('rbi crr', cands, {});
  assert.ok(budget.maxRetrievedPacks >= 1);
  const picked = selectTargetCandidatesForWindow(cands, budget);
  assert.ok(picked.length >= 1);

  const grounding = buildCoordinatorRetrievalGrounding({
    goal: 'Revise RBI CRR and weak quant ratios',
    searchResults: cands,
    weakTopics: [{ topicKey: 'quant/ratio', accuracyPct: 55 }],
  });
  assert.equal(typeof grounding, 'string');

  const pin = resolveLibraryPinTargetForKbResult(
    { path: 'docs/rbi.md', title: 'RBI Notes' },
    [{ id: 'cat-1', path: 'docs/rbi.md', title: 'RBI Notes' }]
  );
  assert.ok(pin);

  assert.match(buildStudyRemediationPrompt({ kind: 'weak_radar', title: 'Puzzles', accuracyPct: 48 }), /Puzzle/i);
  assert.match(buildSearchTutorSeedPrompt({ title: 'SLR Ratio Notes', subject: 'GA' }, { query: 'SLR ratio' }), /SLR/i);
  assert.match(buildWeakRadarDispatchGoal(['Puzzles', 'DI'], ['time_pressure']), /Puzzles/);
  assert.match(buildTopicTutorSeedPrompt({ title: 'Seating Arrangement', topicKey: 'reasoning/seating' }), /Seating/);
});

test('threads-synthesis: branching, forking, artifacts, quizzes, memory provenance, and sandboxed markdown', () => {
  const base = ensureThreadSchema({ id: 'th-br', title: 'Syllogism' });
  const { thread: t1 } = appendTurnPairToThread(base, {
    userText: 'Explain all A are B',
    modelText: 'All A inside B.',
    isStreaming: false,
  });
  const active1 = getActiveThreadNodes(t1);
  assert.equal(active1.length, 2);

  const { thread: branched } = branchFromUserNode(t1, active1[0].id, 'Explain some A are B', {
    modelText: 'Overlap exists.',
    isStreaming: false,
  });
  const active2 = getActiveThreadNodes(branched);
  assert.match(active2[0].text, /some A/);
  const switched = switchNodeBranch(branched, active2[0].id, -1);
  assert.match(getActiveThreadNodes(switched)[0].text, /all A/);

  const forked = forkThreadFromNode(switched, active1[1].id, 'Forked');
  assert.equal(forked.title, 'Forked');
  assert.equal(getActiveThreadNodes(forked).length, 2);
  assert.equal(parseSlashCommand('/quiz ratio').cmd, 'chat');

  // Quiz normalization & SBI PO -0.25 negative marking
  const normQuiz = normalizeArtifactQuizData({
    title: 'Quant Mini',
    questions: [
      { id: 'q1', prompt: '2+2?', options: ['3', '4', '5'], correctIndex: 1 },
      { id: 'q2', prompt: '3+3?', options: ['5', '6', '7'], correctIndex: 1 },
    ],
  });
  assert.equal(normQuiz.ok, true);
  const evalRes = evaluateArtifactQuiz(normQuiz.quiz, { q1: 1, q2: 0 });
  assert.equal(evalRes.correct, 1);
  assert.equal(evalRes.wrong, 1);
  assert.equal(evalRes.rawScore, 0.75);

  const parsedArts = parseArtifactsFromResponse(
    'Intro\n<kb-artifact type="notes" title="CRR Summary">CRR is 4.5%</kb-artifact>'
  );
  assert.ok(parsedArts.artifacts.length >= 1);
  const versioned = mergeVersionedArtifacts([], parsedArts.artifacts);
  assert.ok(versioned.length >= 1);

  // Memory provenance & quarantine resolution
  const rec = recordMemoryNotesWithProvenance({
    existingMemory: '',
    existingEntries: [],
    notes: ['Suspicious note from web'],
    tainted: true,
  });
  assert.equal(rec.addedQuarantinedCount, 1);
  assert.equal(rec.memoryEntries[0].status, 'quarantined');
  const approved = resolveQuarantinedMemoryEntry({
    existingMemory: rec.projectMemory,
    existingEntries: rec.memoryEntries,
    entryId: rec.memoryEntries[0].id,
    action: 'approve',
  });
  assert.equal(approved.memoryEntries[0].status, 'approved');

  // XSS-safe Markdown & sandboxed artifact bridge validation
  const html = renderMarkdownSafe('**Bold** <script>alert(1)</script>');
  assert.match(html, /<strong>Bold<\/strong>/);
  assert.doesNotMatch(html, /<script>/i);

  const srcdoc = buildSandboxedArtifactSrcdoc('<p>Hi</p>', { title: 'Demo', bridgeNonce: 'nonce-123' });
  assert.match(srcdoc, /nonce-123/);
  assert.equal(validateArtifactBridgeMessage({ __aikbBridge: true, nonce: 'nonce-123', action: 'resize', payload: { height: 320 } }, 'nonce-123').ok, true);
  assert.equal(validateArtifactBridgeMessage({ __aikbBridge: true, nonce: 'wrong', action: 'resize', payload: { height: 320 } }, 'nonce-123').ok, false);
});
