import test from "node:assert/strict";
import nodeTest from "node:test";
import { createWorkerToolLoopBatchHandler } from "../workers/worker-workspace/lib/tool-loop-batch.mjs";

function makeBaseDeps(overrides = {}) {
  let seq = 0;
  const toolRecords = [];
  const deps = {
    makeUid: (prefix) => `${prefix}_${++seq}`,
    jobId: "job-1",
    runId: "run-1",
    kind: "chat",
    threadId: "thread-1",
    targetNodeId: null,
    primaryModel: "gemini-2.5-flash",
    fallbackModels: [],
    requestedLevel: "low",
    workerOffset: 0,
    systemInstruction: "",
    loopContents: [],
    compactionSummary: "",
    recapGraph: null,
    focusState: null,
    dtocState: null,
    contextIndex: null,
    racState: null,
    partialText: "",
    toolCalls: [],
    traceSteps: [],
    addedSources: [],
    round: 1,
    maxRounds: 4,
    sliceRounds: 2,
    sandboxMode: "auto",
    sandboxAutoRun: false,
    sandboxHasOpenTab: false,
    preferredRuntime: "python",
    isAutonomous: false,
    signal: undefined,
    remainingCalls: [],
    pendingCall: null,
    completedResponseParts: [],
    topicScope: "",
    filterEnabled: false,
    enableTools: true,
    allowedConnectors: [],
    taintedReasons: [],
    capabilityVars: {},
    activePack: null,
    activeRunId: "run-1",
    effectiveSliceRounds: 2,
    normalizedSandboxMode: "auto",
    threadRole: "tutor",
    repeatDetector: null,
    initialMessages: [],
    workerIntentText: "",
    scopedTools: { scope: ["study-actions"] },
    mcpBundle: { toolMeta: new Map(), connectors: [] },
    usedMcpTools: new Set(),
    kbToolSet: new Set(),
    allToolDeclarations: [],
    records: toolRecords,
    traceSeq: { checkpoint: () => ({ toArray: () => [] }) },
    sources: [],
    turnTaintedReasons: [],
    toolCtx: { progentPolicy: { version: 1, allowedTools: ["search_kb_hybrid"], deniedTools: [] } },
    racCommitExecutedStep: () => {},
    upsertToolRecord: (rec) => toolRecords.push(rec),
    runSingleKbCall: async () => ({ ok: true }),
    runSingleMcpCall: async () => ({ ok: true }),
    runSingleWorkspaceOrWebCall: async () => ({ ok: true }),
    loopState: { latestCompactionSummary: "", latestDtocState: null, lastMeta: null },
    loopGuardState: {},
    ...overrides,
  };
  return { deps, toolRecords };
}

nodeTest("createWorkerToolLoopBatchHandler: empty batch returns initialParts without pausing", async () => {
  const { deps } = makeBaseDeps();
  const handleCallsBatch = createWorkerToolLoopBatchHandler.call(
    { getDurableRun: () => null },
    deps
  );
  const initialParts = [{ functionResponse: { name: "seed", response: { result: { ok: true } } } }];
  const res = await handleCallsBatch([], 1, initialParts);
  test.equal(res.paused, false);
  test.deepEqual(res.responseParts, initialParts);
});

nodeTest("createWorkerToolLoopBatchHandler: blocks tool outside routine allowedConnectors scope", async () => {
  const { deps, toolRecords } = makeBaseDeps({
    scopedTools: { scope: ["kb"] },
    mcpBundle: {
      toolLookup: new Map([["mcp__external__delete_all", { connector: { id: "external" } }]]),
      connectors: [],
    },
  });
  const handleCallsBatch = createWorkerToolLoopBatchHandler.call(
    { getDurableRun: () => null },
    deps
  );
  const res = await handleCallsBatch(
    [{ id: "fc-1", name: "mcp__external__delete_all", args: {} }],
    1
  );
  test.equal(res.paused, false);
  test.equal(res.responseParts.length, 1);
  test.match(res.responseParts[0].functionResponse.response.result.error, /allowedConnectors scope/i);
  test.equal(toolRecords.length, 1);
  test.equal(toolRecords[0].status, "error");
  test.equal(toolRecords[0].layerLabel, "Scope Guard");
});

nodeTest("createWorkerToolLoopBatchHandler: narrow_run_policy rejects widening and allows narrowing", async () => {
  const { deps, toolRecords } = makeBaseDeps({
    toolCtx: {
      progentPolicy: {
        version: 1,
        revision: 1,
        allowedTools: ["search_kb_hybrid", "read_pack_section"],
      },
    },
  });
  const handleCallsBatch = createWorkerToolLoopBatchHandler.call(
    { getDurableRun: () => null },
    deps
  );
  const widenRes = await handleCallsBatch(
    [
      {
        id: "fc-2",
        name: "narrow_run_policy",
        args: { allowedTools: ["search_kb_hybrid", "write_workspace_file"], reason: "try to widen" },
      },
    ],
    1
  );
  test.equal(widenRes.paused, false);
  test.equal(widenRes.responseParts.length, 1);
  test.equal(widenRes.responseParts[0].functionResponse.response.result.ok, false);
  test.equal(widenRes.responseParts[0].functionResponse.response.result.widenedAttempted, true);
  test.equal(toolRecords[0].layerLabel, "Progent Guard · Widening Rejected");

  const narrowRes = await handleCallsBatch(
    [
      {
        id: "fc-3",
        name: "narrow_run_policy",
        args: { allowedTools: ["search_kb_hybrid"], reason: "tighten scope" },
      },
    ],
    2
  );
  test.equal(narrowRes.paused, false);
  test.equal(narrowRes.responseParts[0].functionResponse.response.result.ok, true);
  test.equal(narrowRes.responseParts[0].functionResponse.response.result.revision, 2);
  test.deepEqual(deps.toolCtx.progentPolicy.allowedTools, ["search_kb_hybrid"]);
  test.equal(toolRecords[1].layerLabel, "Progent Guard · Narrowed");
});
