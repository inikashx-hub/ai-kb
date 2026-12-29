import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import express from 'express';

import {
  auditCiteGuardSentences,
  computeStedSimilarity,
  filterContextConformal,
  normalizeThinkingLevelForModel,
  validateJsonAgainstSimpleSchema,
} from '../src/research/studio/playground-core.js';
import {
  buildBidirectionalContextBlock,
  executeMcpWebToolCall,
} from '../src/research/studio/playground-mcp-web.js';
import {
  applyJsonPatchWithLog,
  cloneSnapshot,
  detectPatchConflicts,
  isAllowedPatchPath,
  replayPatchLog,
} from '../src/research/studio/playground-patch.js';
import {
  measureOutputAxes,
  stripDimSteerBlock,
} from '../src/research/studio/playground-dimsteer.js';
import {
  DEFAULT_DRIVE_BRIDGE_CONFIG,
  DEFAULT_PLAYGROUND_DRIVE_CONFIG,
  buildBridgeFilename,
  buildDriveBridgeSnapshotOps,
  checkDuplicateDraft,
  classifyDriveItem,
  computeNormalizedContentHash,
  detectDriveConflict,
  enqueueDraftEntry,
  mergeDriveMarkdownThreeWay,
  normalizeDriveBridgeConfig,
  parseDriveMarkdownToPlayground,
  removeQueueEntry,
  serializePlaygroundRunToMarkdown,
  updateQueueEntry,
  type DriveQueueEntry,
} from '../src/research/studio/playground-drive-bridge.js';
import {
  authorizeChunkWrite,
  completeExecutionVersion,
  computeCachePrefixKey,
  createRetireState,
  issueExecutionVersion,
} from '../src/research/studio/playground-retire.js';
import {
  detectMisconceptionTag,
  scrubAnswerLeak,
} from '../src/research/mcp/mcp-study-pedagogy.js';
import {
  DEFAULT_STUDY_MALLEABLE_CONTROLS,
  adaptExplainerBody,
  sanitizeMalleableControls,
  validateMalleableControls,
} from '../src/research/mcp/mcp-study-malleable.js';
import {
  matchesCurriculumPredicates,
  normalizeCurriculumPredicates,
  normalizeCurriculumStage,
} from '../src/research/data/search/curriculum.js';
import {
  buildKnowledgeTracingState,
  evaluateQueryKnowledgeTracing,
  scoreHitKnowledgeTracingBoost,
} from '../src/research/data/search/knowledge-tracing.js';
import { registerPlaygroundRoutes } from '../src/server/routes/playground.js';
import type { ServerRuntimeContext } from '../src/server/types.js';

const corpus = JSON.parse(fs.readFileSync('benchmarks/golden-corpus-phase19.json', 'utf8'));

function createMockPlaygroundServer(opts: {
  requestTimeoutMs?: number;
  authOk?: boolean;
  quotaAllowed?: boolean;
  quotaStatus?: number;
  keys?: string[];
  clientFactory: (callInfo: { slotIndex: number; apiKey: string }) => {
    interactions: {
      create: (payload: Record<string, unknown>) => Promise<unknown> | AsyncIterable<unknown>;
    };
  };
}) {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  const keys = opts.keys ?? ['key-slot-0', 'key-slot-1'];
  const ctx: ServerRuntimeContext = {
    app,
    config: {
      rootDir: process.cwd(),
      port: 0,
      host: '127.0.0.1',
      deployPaths: { dataDir: '/tmp', sqlitePath: '/tmp/test.sqlite' },
      schedulerConfig: { enabled: false, pollIntervalMs: 60_000 },
      localDataDbPath: '/tmp/test-local.sqlite',
      allowedKbDirs: [],
      mentorProfilePath: '/tmp/mentor.json',
    },
    serverCooldownTracker: null,
    coordinator: null,
    tenantObjectStore: null,
    pgPool: null,
    tenantDb: null,
    localEdge: null,
    serverJobStore: null,
    serverRunStore: null,
    distributedEnvReport: null,
    serverEgressProxy: null,
    dockerSandboxAdapter: null,
    microVmWorkerAdapter: null,
    serverSandbox: null,
    browserSessionRuntime: null,
    codingManager: null,
    companionManager: null,
    orchestrator: null,
    mcpRegistry: null,
    mcpRegistriesByWorkspace: new Map(),
    connectedBrowserClientWs: new Set(),
    pendingBrowserClientRpcs: new Map(),
    lastBrowserPreviewCache: new Map(),
    getServerAiClient: async (info: { slotIndex?: number; apiKey?: string } = {}) =>
      opts.clientFactory({
        slotIndex: Number(info.slotIndex ?? 0),
        apiKey: String(info.apiKey ?? ''),
      }),
    getLiveAiClient: () => null,
    getGeminiApiKeys: () => keys,
    getOrderedKeyEntries: (k: string[]) => k.map((apiKey, idx) => ({ idx, apiKey })),
    embedClausesServer: async () => [],
    filterCandidatesServer: async () => [],
    runGenerateContentCascade: async () => ({}),
    getCooldownTrackerForWorkspace: () => ({
      markSuccess: () => undefined,
      markFailure: () => undefined,
    }),
    getPilotRouterForWorkspace: () => null,
    getCscrRouterForWorkspace: () => null,
    getThunkPoolForWorkspace: () => null,
    getMcpRegistryForWorkspaceAsync: async () => null,
    getMcpRegistryForWorkspace: () => null,
    resolveEffectiveGeminiKeysForWorkspace: async () => ({ keys, hasByok: false, byokKey: '' }),
    enforceTenantQuotaForRequest: async () =>
      opts.quotaAllowed === false
        ? {
            allowed: false,
            status: opts.quotaStatus ?? 429,
            message: 'Simulated workspace quota exceeded',
            code: 'QUOTA_EXCEEDED',
            keys: [],
          }
        : { allowed: true, keys },
    resolveExpressTenantAuth: async () =>
      opts.authOk === false
        ? { ok: false, status: 401, error: 'Unauthorized single-user session', workspaceId: '' }
        : { ok: true, workspaceId: 'ws-gate2-test', userId: 'u-1', role: 'owner' },
    verifyExpressSameOrigin: () => ({ ok: true }),
    authorizeExpressSandboxRequest: () => ({ ok: true }),
    authorizeExpressSandboxTenantRequest: async () => ({ ok: true, workspaceId: 'ws-gate2-test' }),
    resolveActiveDomainPackAsync: async () => null,
    resolveActiveDomainPack: () => null,
    resolveRequestDomainPackAsync: async () => null,
    resolveRequestDomainPack: () => null,
    resolveMergedWorkspaceTokens: async () => ({}),
    buildTutorSystemPrompt: () => '',
    parseChatRequestParams: () => ({}),
    runServerChatCascade: async () => ({}),
    resumeServerChatAfterApproval: async () => ({}),
    parseSynthesizeRequestParams: () => ({}),
    runServerSynthesizeCascade: async () => ({}),
    getServerRuntimeReadiness: () => ({ ok: true }),
    readQuotaTodaySnapshot: () => ({}),
    getActiveServerSandboxAdapter: () => null,
    resolveExpressRuntimeAdapter: () => null,
    cacheBrowserPreview: () => undefined,
    dispatchBrowserClientToolLocally: async () => ({}),
    dispatchBrowserClientToolOverWs: async () => ({}),
    getCredentialBroker: () => null,
    ensureCredentialBrokerStarted: async () => null,
    bootstrapDistributedServer: async () => undefined,
    setWsGateway: () => undefined,
    getWsGateway: () => null,
    getSkippedModels: () => [],
    getCooldownPairs: () => [],
    getDisabledKeySet: () => new Set<number>(),
  } as unknown as ServerRuntimeContext;

  registerPlaygroundRoutes(app, ctx, {
    requestTimeoutMs: opts.requestTimeoutMs ?? 250,
  });

  const server = http.createServer(app);
  return {
    start: () =>
      new Promise<string>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          if (addr && typeof addr === 'object') {
            resolve(`http://127.0.0.1:${addr.port}`);
          } else {
            resolve('http://127.0.0.1:0');
          }
        });
      }),
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

function parseSseEvents(rawSse: string): Array<{ event: string; data: Record<string, unknown> }> {
  const blocks = rawSse.split('\n\n').filter((b) => b.trim().length > 0);
  const events: Array<{ event: string; data: Record<string, unknown> }> = [];
  for (const blk of blocks) {
    const lines = blk.split('\n');
    let ev = 'message';
    let dataLine = '{}';
    for (const line of lines) {
      if (line.startsWith('event:')) ev = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLine = line.slice(5).trim();
    }
    try {
      events.push({ event: ev, data: JSON.parse(dataLine) as Record<string, unknown> });
    } catch {
      events.push({ event: ev, data: { raw: dataLine } });
    }
  }
  return events;
}

test('Gate-2 regressions: all 10 Phase 19 module contracts and baseline-breakers hold', () => {
  // 1. playground-core
  const cgValid = auditCiteGuardSentences(
    corpus.playgroundCore.citeGuardCases[0].responseText,
    corpus.playgroundCore.evidenceChunks
  );
  assert.equal(cgValid.action, 'accept');
  const cgBreaker = auditCiteGuardSentences(
    corpus.playgroundCore.citeGuardCases[2].responseText,
    corpus.playgroundCore.evidenceChunks
  );
  assert.notEqual(cgBreaker.action, 'accept');
  const badSchema = validateJsonAgainstSimpleSchema(
    corpus.playgroundCore.stedCases.sampleJson,
    corpus.playgroundCore.stedCases.malformedSchema
  );
  assert.equal(badSchema.schemaValid, false);
  const stedNull = computeStedSimilarity(
    corpus.playgroundCore.stedCases.nullVsStringLeft,
    corpus.playgroundCore.stedCases.nullVsStringRight
  );
  assert.ok(stedNull.score < 1);
  const conformal = filterContextConformal(
    corpus.playgroundCore.conformalQuery,
    corpus.playgroundCore.evidenceChunks,
    0.85
  );
  assert.ok(conformal.retained.length >= 1 && conformal.retained.length < corpus.playgroundCore.evidenceChunks.length);

  // 2. playground-mcp-web
  const gapRes = executeMcpWebToolCall(
    {
      action: 'patch_state',
      baseRevision: corpus.playgroundMcpWeb.truncatedHistoryCheck.baseRevision,
      ops: [{ op: 'replace', path: '/targetRecall', value: 0.8 }],
    },
    {
      revision: corpus.playgroundMcpWeb.truncatedHistoryCheck.currentRevision,
      snapshot: { targetRecall: 0.9 },
      history: [
        {
          id: 'h5',
          baseRevision: 4,
          revision: 5,
          actor: 'user',
          summary: 'edit',
          timestamp: '2026-12-28T00:00:00Z',
          ops: [{ op: 'replace', path: '/prompt', value: 'x' }],
          reverseOps: [{ op: 'replace', path: '/prompt', value: '' }],
        },
      ],
    }
  );
  assert.equal(gapRes.isError, true);
  const escapedBlock = buildBidirectionalContextBlock(
    corpus.playgroundMcpWeb.injectionContext as unknown as Parameters<typeof buildBidirectionalContextBlock>[0]
  );
  assert.equal((escapedBlock.match(/\[\/Bidirectional Context Loop\]/g) || []).length, 1);

  // 3. playground-patch (including Gate-2 corrupt replayPatchLog tolerance)
  const patchConflict = detectPatchConflicts(
    [{ op: 'replace', path: '/prompt', value: 'edited' }],
    1,
    4,
    []
  );
  assert.ok(patchConflict.length > 0);
  assert.equal(isAllowedPatchPath('/__proto__/polluted'), false);
  assert.equal(isAllowedPatchPath('/prompt'), true);
  const snap0 = cloneSnapshot({});
  const rolledBack = applyJsonPatchWithLog({
    snapshot: snap0,
    currentRevision: 0,
    baseRevision: 0,
    rawOps: [
      { op: 'replace', path: '/prompt', value: 'Should revert cleanly' },
      { op: 'replace', path: '/__proto__/bad', value: 'boom' },
    ],
    actor: 'agent',
    summary: 'Atomic check',
  });
  assert.equal(rolledBack.ok, false);
  assert.equal(rolledBack.nextSnapshot.prompt, snap0.prompt);
  const corruptReplay = replayPatchLog(
    snap0,
    [
      null as unknown as never,
      {
        id: 'bad',
        baseRevision: 0,
        revision: 1,
        timestamp: 't',
        actor: 'user',
        summary: 'corrupt',
        ops: undefined as unknown as never,
        reverseOps: [],
      },
      {
        id: 'good',
        baseRevision: 1,
        revision: 2,
        timestamp: 't',
        actor: 'user',
        summary: 'valid',
        ops: [{ op: 'replace', path: '/prompt', value: 'Recovered cleanly' }],
        reverseOps: [{ op: 'replace', path: '/prompt', value: snap0.prompt }],
      },
    ],
    2
  );
  assert.equal(corruptReplay.snapshot.prompt, 'Recovered cleanly');

  // 4. playground-dimsteer
  const strippedUnclosed = stripDimSteerBlock(corpus.playgroundDimsteer.unclosedPrompt);
  assert.ok(strippedUnclosed.includes('Solve Drill 5:'));
  const axesRes = measureOutputAxes(corpus.playgroundDimsteer.fakeCitationText, [
    { id: 'ga-1', title: 'GA', subject: 'GA', text: 'RBI policy rate note', tokensEst: 10 },
  ]);
  assert.ok(axesRes.citationStrictness < 50);

  // 5. playground-retire
  const pfxBase = computeCachePrefixKey({
    model: 'gemini-3.5-flash-lite',
    systemInstruction: 'sys',
    evidenceIds: ['c1'],
    evidenceVersions: ['v1'],
    evidenceContents: ['CRRF 10%'],
  });
  const pfxModel = computeCachePrefixKey({
    model: 'gemini-helium',
    systemInstruction: 'sys',
    evidenceIds: ['c1'],
    evidenceVersions: ['v1'],
    evidenceContents: ['CRRF 10%'],
  });
  const pfxVer = computeCachePrefixKey({
    model: 'gemini-3.5-flash-lite',
    systemInstruction: 'sys',
    evidenceIds: ['c1'],
    evidenceVersions: ['v2'],
    evidenceContents: ['CRRF 10%'],
  });
  const pfxBody = computeCachePrefixKey({
    model: 'gemini-3.5-flash-lite',
    systemInstruction: 'sys',
    evidenceIds: ['c1'],
    evidenceVersions: ['v1'],
    evidenceContents: ['CRRF 12%'],
  });
  assert.notEqual(pfxBase, pfxModel);
  assert.notEqual(pfxBase, pfxVer);
  assert.notEqual(pfxBase, pfxBody);
  const retire = createRetireState();
  const v1 = issueExecutionVersion(retire, 'A', pfxBase, 100);
  const v2 = issueExecutionVersion(retire, 'A', pfxBase, 200);
  assert.equal(authorizeChunkWrite(retire, 'A', v1.version.versionId, 10, 210).allowed, false);
  assert.equal(authorizeChunkWrite(retire, 'A', v2.version.versionId, 10, 210).allowed, true);
  assert.equal(completeExecutionVersion(retire, 'A', v1.version.versionId, 220), false);
  assert.equal(completeExecutionVersion(retire, 'A', v2.version.versionId, 220), true);

  // 6. mcp-study-pedagogy
  const scrubbed = scrubAnswerLeak(
    'Answer is (D) ₹248 because half-yearly CI beats SI.',
    corpus.mcpStudyPedagogy.drill1Question
  );
  assert.ok(!scrubbed.includes('248'));
  assert.ok(!scrubbed.includes('(D)'));
  const scrubbedRs80 = scrubAnswerLeak('Check whether your gap lands near ₹80.', {
    id: 'leak-rs80',
    prompt: 'Find gap',
    options: [
      { id: 'A', label: '₹80' },
      { id: 'B', label: '₹160' },
    ],
    correctOptionId: 'A',
    explanation: '',
    hints: [],
  });
  assert.ok(!scrubbedRs80.includes('80'));
  assert.notEqual(
    detectMisconceptionTag({
      prompt: '20% increase then cut',
      selectedOptionId: 'A',
      correctOptionId: 'B',
      options: [
        { id: 'A', label: '-20%' },
        { id: 'B', label: '-4%' },
      ],
    }),
    'additive_cancellation_fallacy'
  );
  assert.equal(
    detectMisconceptionTag({
      prompt: '20% increase then cut',
      selectedOptionId: 'A',
      correctOptionId: 'B',
      options: [
        { id: 'A', label: '0% net change' },
        { id: 'B', label: '-4%' },
      ],
    }),
    'additive_cancellation_fallacy'
  );

  // 7. mcp-study-malleable
  const parallelOut = adaptExplainerBody('Since AB || CD holds, ratio is 2:3.', {
    ...DEFAULT_STUDY_MALLEABLE_CONTROLS,
    depth: 'intuition',
  });
  assert.ok(parallelOut.includes('AB || CD'));
  assert.deepEqual(
    sanitizeMalleableControls({ analogyDomain: 'sports', depth: 'rigorous' }),
    {
      ...DEFAULT_STUDY_MALLEABLE_CONTROLS,
      analogyDomain: 'sports',
      depth: 'rigorous',
    }
  );
  assert.equal(validateMalleableControls({ analogyDomain: 'sports', depth: 'rigorous' }).ok, true);

  // 8. curriculum
  assert.equal(normalizeCurriculumStage('domain'), '');
  assert.equal(normalizeCurriculumStage('remaining'), '');
  assert.equal(normalizeCurriculumStage('mains'), 'mains');
  assert.equal(
    matchesCurriculumPredicates(
      { subject: 'Quant', title: 'SBI PO DI', exam: 'sbi-po', stage: 'mains' },
      normalizeCurriculumPredicates({ exams: ['sbi-po', 'ibps-po'], stages: ['mains'], syllabusNodes: [] })
    ),
    true
  );

  // 9. knowledge-tracing
  const ktState = buildKnowledgeTracingState({
    radarMarkdown: corpus.knowledgeTracing.weakRadarMarkdown,
    nowMs: Date.parse(corpus.todayIso),
  });
  const ktProfile = evaluateQueryKnowledgeTracing(ktState, 'time work pipes');
  assert.equal(
    scoreHitKnowledgeTracingBoost('Overtime Shift Hours Policy: overtime rules', ktProfile).factor,
    1
  );
  const ktPercent = evaluateQueryKnowledgeTracing(ktState, 'Percentages discount');
  assert.equal(typeof ktPercent.matched, 'boolean');
});

test('Gate-2 P0/P1: Canonical playground-drive-bridge UI + legacy contracts & path/overwrite safety', () => {
  assert.deepEqual(normalizeDriveBridgeConfig(null), DEFAULT_DRIVE_BRIDGE_CONFIG);
  const uiCfg = normalizeDriveBridgeConfig({
    ...DEFAULT_PLAYGROUND_DRIVE_CONFIG,
    triggerMarker: 'append ai-kb\r\nmalicious: true',
    inboxFolderName: 'Inbox\nInjected',
  });
  assert.equal(uiCfg.triggerMarker.includes('\n'), false);
  assert.equal(uiCfg.inboxFolderName.includes('\n'), false);

  const evilName = buildBridgeFilename({
    title: 'Ok',
    applyMarker: true,
    config: { triggerMode: 'filename', triggerMarker: '../..\\evil\x00' },
  });
  assert.equal(evilName.includes('..'), false);
  assert.equal(evilName.includes('/'), false);
  assert.equal(evilName.includes('\\'), false);

  const md = serializePlaygroundRunToMarkdown({
    id: 'r1',
    title: 'Headline\r\ninjected: x',
    model: 'gemini-helium',
    systemInstruction: 'Be precise.',
    prompt: 'Explain SLR vs CRR.',
    output: 'CRR is held with RBI.',
    includeReplayFooter: true,
    replayMeta: { model: 'gemini-helium', prefixKey: 'pfx-1234' },
  });
  assert.equal(md.split('\n')[2]?.includes('injected: x'), true);
  assert.equal(md.startsWith('---\nid: r1\ntitle: Headline injected: x\n'), true);

  const hash = computeNormalizedContentHash(md);
  let uiQ: Array<Partial<DriveQueueEntry>> = enqueueDraftEntry([] as Array<Partial<DriveQueueEntry>>, {
    queueId: 'q_ui_1',
    targetFileName: '../../escaped-draft.md',
    markdownBody: md,
    contentHash: hash,
    status: 'pending',
    createdAt: '2026-12-28T00:00:00Z',
  });
  assert.equal(uiQ[0].targetFileName, 'escaped-draft.md');
  const dupUi = checkDuplicateDraft({
    contentHash: hash,
    queueEntries: uiQ as DriveQueueEntry[],
    driveItems: [],
  });
  assert.deepEqual(dupUi, { isDuplicate: true, matchedId: 'q_ui_1', matchedName: 'escaped-draft.md' });
  uiQ = updateQueueEntry(uiQ, 'q_ui_1', { status: 'written', writtenFileId: 'drive-99' });
  assert.equal(uiQ[0].writtenFileId, 'drive-99');
  uiQ = removeQueueEntry(uiQ, 'q_ui_1');
  assert.equal(uiQ.length, 0);

  const revConflict = detectDriveConflict({
    linkedDoc: { headRevisionId: 'rev-1', contentHash: 'h-1', modifiedTime: '2026-12-28T00:00:00Z' },
    remoteHeadRevisionId: 'rev-2',
    remoteContentHash: 'h-1',
  });
  assert.equal(revConflict.hasConflict, true);
  assert.equal(revConflict.reason, 'remote_revision_changed');

  const noConflict = detectDriveConflict({
    linkedDoc: { headRevisionId: 'rev-1', contentHash: 'h-1', modifiedTime: '2026-12-28T00:00:00Z' },
    remoteHeadRevisionId: 'rev-1',
    remoteContentHash: 'h-1',
  });
  assert.equal(noConflict.hasConflict, false);

  const secMerge = mergeDriveMarkdownThreeWay({
    base: { systemInstruction: 'Sys', prompt: 'P0', output: 'Out0' },
    local: { systemInstruction: 'Sys', prompt: 'P-local', output: 'Out0' },
    remote: { systemInstruction: 'Sys', prompt: 'P-remote', output: 'Out-remote' },
  });
  assert.equal(secMerge.hasConflicts, true);
  assert.deepEqual(secMerge.conflictFields, ['prompt']);
  assert.equal(secMerge.sections.find((s) => s.field === 'output')?.diffLines[0]?.type !== undefined, true);

  const classified = classifyDriveItem(
    { id: 'f1', name: '2026-12-28-note [append ai-kb].md', mimeType: 'text/markdown', ownedByMe: true },
    DEFAULT_PLAYGROUND_DRIVE_CONFIG
  );
  assert.equal(classified.markerState, 'triggered');
  assert.equal(classified.canEdit, true);

  const badReplayParsed = parseDriveMarkdownToPlayground(
    '---\ntitle: Test\n---\n\n## System Instruction\nS1\n\n## Prompt\nP1\n\n## Output\nO1\n\n<!-- ai-kb-replay:{bad-json -->'
  );
  assert.equal(badReplayParsed.replayMeta, null);
  assert.equal(badReplayParsed.systemInstruction, 'S1');
  assert.equal(badReplayParsed.output, 'O1');
  const branchOps = buildDriveBridgeSnapshotOps({
    branchId: 'B',
    allowEmpty: false,
    parsed: badReplayParsed,
  });
  assert.deepEqual(branchOps, [
    { op: 'replace', path: '/systemInstruction', value: 'S1' },
    { op: 'replace', path: '/prompt', value: 'P1' },
    { op: 'replace', path: '/branchB/outputText', value: 'O1' },
  ]);
});

test('Gate-2 P0/P1/P2: Server /api/playground/* rejects auth/429/503/bad-JSON, stops stalled timeouts, and blocks concurrent RETIRE race', async () => {
  // 1. Auth rejected
  {
    const srv = createMockPlaygroundServer({
      authOk: false,
      clientFactory: () => ({ interactions: { create: async () => ({ output_text: 'ok' }) } }),
    });
    const base = await srv.start();
    try {
      const r1 = await fetch(`${base}/api/playground/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'Hello' }),
      });
      assert.equal(r1.status, 401);
    } finally {
      await srv.close();
    }
  }

  // 2. Missing GEMINI_API_KEY -> explicit 503
  {
    const srv = createMockPlaygroundServer({
      keys: [],
      clientFactory: () => ({ interactions: { create: async () => ({ output_text: 'ok' }) } }),
    });
    const base = await srv.start();
    try {
      const r = await fetch(`${base}/api/playground/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'Hello' }),
      });
      assert.equal(r.status, 503);
      const j = (await r.json()) as Record<string, unknown>;
      assert.equal(j.code, 'MISSING_GEMINI_API_KEY');
    } finally {
      await srv.close();
    }
  }

  // 3. /evaluate malformed JSON -> immediate HTTP 502 without retrying second key
  {
    let createCalls = 0;
    const srv = createMockPlaygroundServer({
      keys: ['k1', 'k2'],
      clientFactory: () => ({
        interactions: {
          create: async () => {
            createCalls += 1;
            return { output_text: '{not valid json' };
          },
        },
      }),
    });
    const base = await srv.start();
    try {
      const r = await fetch(`${base}/api/playground/evaluate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'P', responseText: 'R' }),
      });
      assert.equal(r.status, 502);
      assert.equal(createCalls, 1);
    } finally {
      await srv.close();
    }
  }

  // 4. Upstream HTTP 429 propagation + Timeout 504 on /run and /run-stream
  {
    const srv = createMockPlaygroundServer({
      requestTimeoutMs: 60,
      keys: ['k1'],
      clientFactory: () => ({
        interactions: {
          create: async (payload) => {
            if (String(payload.input).includes('TRIGGER_429')) {
              const err = new Error('Resource exhausted') as Error & { status: number };
              err.status = 429;
              throw err;
            }
            return await new Promise(() => undefined);
          },
        },
      }),
    });
    const base = await srv.start();
    try {
      const r429 = await fetch(`${base}/api/playground/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'TRIGGER_429' }),
      });
      assert.equal(r429.status, 429);

      const t0 = Date.now();
      const rTimeout = await fetch(`${base}/api/playground/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'HANG_FOREVER' }),
      });
      assert.equal(rTimeout.status, 504);
      assert.ok(Date.now() - t0 < 1500);

      const rSseTimeout = await fetch(`${base}/api/playground/run-stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'HANG_FOREVER', branchId: 'A', versionId: 1 }),
      });
      assert.equal(rSseTimeout.status, 200);
      const events = parseSseEvents(await rSseTimeout.text());
      assert.equal(events.some((e) => e.event === 'error' && e.data.status === 504), true);
    } finally {
      await srv.close();
    }
  }

  // 5. RETIRE concurrency/ordering race: slow v1 MUST still be rejected after fast v2 completes
  {
    let releaseV1: () => void = () => undefined;
    let markV1Started: () => void = () => undefined;
    const v1Started = new Promise<void>((resolve) => {
      markV1Started = resolve;
    });
    const srv = createMockPlaygroundServer({
      requestTimeoutMs: 2000,
      keys: ['k1'],
      clientFactory: () => ({
        interactions: {
          create: async (payload) => {
            const inp = String(payload.input || '');
            if (inp.includes('RUN_V1')) {
              markV1Started();
              await new Promise<void>((resolve) => {
                releaseV1 = resolve;
              });
              return { id: 'int-v1', output_text: 'STALE V1 OUTPUT' };
            }
            return { id: 'int-v2', output_text: 'FRESH V2 OUTPUT' };
          },
        },
      }),
    });
    const base = await srv.start();
    try {
      const pV1 = fetch(`${base}/api/playground/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'RUN_V1', branchId: 'A', versionId: 1 }),
      });
      await v1Started;

      const rV2 = await fetch(`${base}/api/playground/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'RUN_V2', branchId: 'A', versionId: 2 }),
      });
      assert.equal(rV2.status, 200);
      const v2Body = (await rV2.json()) as Record<string, unknown>;
      assert.equal(v2Body.text, 'FRESH V2 OUTPUT');

      releaseV1();
      const rV1 = await pV1;
      assert.equal(rV1.status, 409);
      const v1Body = (await rV1.json()) as Record<string, unknown>;
      assert.equal(v1Body.revoked, true);

      const rFresh = await fetch(`${base}/api/playground/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'RUN_FRESH', branchId: 'A', versionId: 1 }),
      });
      assert.equal(rFresh.status, 200);
    } finally {
      await srv.close();
    }
  }

  // 5b. SSE /run-stream RETIRE concurrency race: slow v1 stream MUST emit revoked even after fast v2 stream completes
  {
    let releaseSseV1: () => void = () => undefined;
    let markSseV1Started: () => void = () => undefined;
    const sseV1Started = new Promise<void>((resolve) => {
      markSseV1Started = resolve;
    });
    const srv = createMockPlaygroundServer({
      requestTimeoutMs: 2000,
      keys: ['k1'],
      clientFactory: () => ({
        interactions: {
          create: (payload) => {
            const inp = String(payload.input || '');
            return (async function* () {
              yield { event_type: 'interaction.created', interaction: { id: inp.includes('SSE_V1') ? 's1' : 's2' } };
              if (inp.includes('SSE_V1')) {
                markSseV1Started();
                await new Promise<void>((resolve) => {
                  releaseSseV1 = resolve;
                });
              }
              yield { event_type: 'step.delta', delta: { type: 'text', text: inp.includes('SSE_V1') ? 'STALE' : 'FRESH' } };
              yield { event_type: 'interaction.completed', interaction: { id: 's-done' } };
            })();
          },
        },
      }),
    });
    const base = await srv.start();
    try {
      const pSseV1 = fetch(`${base}/api/playground/run-stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'SSE_V1', branchId: 'A', versionId: 1 }),
      });
      await sseV1Started;

      const rSseV2 = await fetch(`${base}/api/playground/run-stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'SSE_V2', branchId: 'A', versionId: 2 }),
      });
      const e2 = parseSseEvents(await rSseV2.text());
      assert.equal(e2.some((e) => e.event === 'complete' && e.data.text === 'FRESH'), true);

      releaseSseV1();
      const rSseV1 = await pSseV1;
      const e1 = parseSseEvents(await rSseV1.text());
      assert.equal(e1.some((e) => e.event === 'revoked' && e.data.reason === 'superseded_on_server' && e.data.activeVersionId === 2), true);
      assert.equal(e1.some((e) => e.event === 'complete'), false);
    } finally {
      await srv.close();
    }
  }

  // 6. Prefix key sensitivity on /run-stream + client abort handling
  {
    const srv = createMockPlaygroundServer({
      requestTimeoutMs: 2000,
      keys: ['k1'],
      clientFactory: () => ({
        interactions: {
          create: (payload) => {
            if (payload.stream) {
              return (async function* () {
                yield { event_type: 'interaction.created', interaction: { id: 'i-stream' } };
                if (String(payload.input).includes('SLOW_ABORT')) {
                  await new Promise((r) => setTimeout(r, 800));
                }
                yield { event_type: 'step.delta', delta: { type: 'text', text: 'Done.' } };
                yield { event_type: 'interaction.completed', interaction: { id: 'i-stream' } };
              })();
            }
            return Promise.resolve({ output_text: 'ok' });
          },
        },
      }),
    });
    const base = await srv.start();
    try {
      const s1 = await fetch(`${base}/api/playground/run-stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Q1',
          model: 'gemini-3.5-flash-lite',
          evidence: [{ id: 'ev1', title: 'T', subject: 'GA', text: 'SLR 18%', sourceVersion: 'v1' }],
        }),
      });
      const e1 = parseSseEvents(await s1.text());
      const s2 = await fetch(`${base}/api/playground/run-stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Q1',
          model: 'gemini-3.5-flash-lite',
          evidence: [{ id: 'ev1', title: 'T', subject: 'GA', text: 'SLR 18%', sourceVersion: 'v2' }],
        }),
      });
      const e2 = parseSseEvents(await s2.text());
      const p1 = e1.find((e) => e.event === 'version')?.data.prefixKey;
      const p2 = e2.find((e) => e.event === 'version')?.data.prefixKey;
      assert.ok(typeof p1 === 'string' && typeof p2 === 'string');
      assert.notEqual(p1, p2);

      const tAbort = Date.now();
      const abortCtrl = new AbortController();
      setTimeout(() => abortCtrl.abort(), 30);
      await assert.rejects(async () => {
        const resp = await fetch(`${base}/api/playground/run-stream`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ prompt: 'SLOW_ABORT', branchId: 'B', versionId: 1 }),
          signal: abortCtrl.signal,
        });
        await resp.text();
      });
      assert.ok(Date.now() - tAbort < 350);
    } finally {
      await srv.close();
    }
  }

  // 7. /agent-patch thinking_level normalization + __proto__ block + /mcp-web/sync sanitization
  {
    const seenThinking: string[] = [];
    const srv = createMockPlaygroundServer({
      requestTimeoutMs: 2000,
      keys: ['k1'],
      clientFactory: () => ({
        interactions: {
          create: async (payload) => {
            const gen = (payload.generation_config || {}) as Record<string, unknown>;
            seenThinking.push(String(gen.thinking_level || ''));
            if (seenThinking.length === 1) {
              return {
                steps: [
                  {
                    type: 'function_call',
                    id: 'c1',
                    name: 'patch_playground_state',
                    arguments: {
                      baseRevision: 0,
                      rationale: 'Test guard',
                      ops: [{ op: 'replace', path: '/__proto__/polluted', value: 'bad' }],
                    },
                  },
                ],
              };
            }
            return { output_text: 'Rejected unsafe path safely.' };
          },
        },
      }),
    });
    const base = await srv.start();
    try {
      const patchRes = await fetch(`${base}/api/playground/agent-patch`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'gemini-4-hydrogen',
          instruction: 'Try bad patch',
          revision: 0,
          snapshot: cloneSnapshot({}),
        }),
      });
      assert.equal(patchRes.status, 200);
      const patchJson = (await patchRes.json()) as {
        ops: unknown[];
        conflicts: unknown[];
        toolCalls: Array<{ ok: boolean; detail: string }>;
      };
      assert.equal(seenThinking[0], normalizeThinkingLevelForModel('gemini-4-hydrogen', 'low'));
      assert.equal(patchJson.ops.length, 0);
      assert.equal(patchJson.toolCalls[0]?.ok, false);
      assert.match(patchJson.toolCalls[0]?.detail || '', /disallowed|unsafe/i);

      const syncRes = await fetch(`${base}/api/playground/mcp-web/sync`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          revision: 1,
          snapshot: cloneSnapshot({}),
          patchHistory: [null, { bad: true }],
          steering: { dominantFocus: 'xss_focus', humanSignals: -5, focusLabel: '<b>x</b>' },
        }),
      });
      assert.equal(syncRes.status, 200);
      const mcpInfo = await fetch(`${base}/api/playground/mcp-web`);
      const mcpJson = (await mcpInfo.json()) as { steering?: { dominantFocus?: string; humanSignals?: number } };
      assert.equal(mcpJson.steering?.dominantFocus, 'prompt_craft');
      assert.equal(mcpJson.steering?.humanSignals, 0);
    } finally {
      await srv.close();
    }
  }
});
