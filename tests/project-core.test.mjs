import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  cleanMentorProfileInstructions,
  assembleProjectContext,
  normalizeDynamicDraftQuery,
  computeAdaptiveContextBudget,
  selectTargetCandidatesForWindow,
  createDynamicRetrievalController,
  parseArtifactsFromResponse,
  parseMemoryNotesFromResponse,
  mergeProjectMemory,
  recordMemoryNotesWithProvenance,
  resolveQuarantinedMemoryEntry,
  extractTrackTags,
  parseTrackTagFields,
  renderMarkdownSafe,
  buildSeedArtifacts,
  buildGroundedPromptExport,
  getArtifactDownloadInfo,
  ensureThreadSchema,
  ensureCoordinatorThread,
  getActiveThreadNodes,
  appendTurnPairToThread,
  branchFromUserNode,
  retryFromModelNode,
  switchNodeBranch,
  forkThreadFromNode,
  organizeThreadOverview,
  parseSlashCommand,
  parseMultiTaskInput,
  summarizeBatchProgress,
  buildSynthesisContext,
  buildSynthesisVerificationQuery,
  buildWorkspaceBackupSnapshot,
  parseWorkspaceBackupSnapshot,
  parseWaitRequestFromResponse,
  buildWorkerSteerDirective,
  KB_TOOL_NAMES,
  getKbToolDeclarations,
  normalizeToolCalls,
  upsertToolCallEvent,
  mergeToolSources,
  formatToolTraceSummary,
  formatToolArgsPreview,
  extractGeminiFunctionCalls,
  buildToolInstructionsSection,
  ROLE_ROUTING_ROLES,
  ROUTABLE_TEXT_MODELS,
  DEFAULT_ROLE_ROUTING,
  ROLE_ROUTING_PRESETS,
  normalizeRoleRouting,
  resolveRoleExecutionRoute,
  buildRoleFallbackModels,
  formatRoleRoutingSummary,
  isValidJobId,
  normalizeEdgeRelayUrl,
  isThreadBackgroundActive,
  applyBackgroundJobToThread,
  LIBRARY_FILTER_GROUPS,
  LIBRARY_ORIGIN_META,
  classifyLibraryStorageOrigin,
  normalizeCustomLibraryNote,
  buildUnifiedLibraryCatalog,
  filterUnifiedLibrary,
  formatLibraryOriginStats,
  isWorkersDevOrigin,
  resolveEdgeApiEndpoints,
  mergeCloudAndLocalWorkspaceState,
  parseReminderPresetMs,
  sortNotificationsNewestFirst,
  formatNotificationTimeLabel,
  resolveSplitPaneThread,
  ARTIFACT_SANDBOX_CSP,
  normalizeArtifactKey,
  normalizeArtifactQuizData,
  resolveArtifactQuizSources,
  evaluateArtifactQuiz,
  mergeVersionedArtifacts,
  groupArtifactsByVersion,
  buildSandboxedArtifactSrcdoc,
  validateArtifactBridgeMessage,
  pickWorkerToReduce,
  removeWorkersFromList,
  clearResolvedWorkers,
  removeCustomArtifactById,
  removeSavedTrackEntry,
  normalizeSearchBridgeQuery,
  buildStudyRemediationPrompt,
  buildCoordinatorRetrievalGrounding,
  formatProjectSourceSignalTags,
  formatProjectSourcePromptHeader,
  normalizeKbPathKey,
  resolveLibraryPinTargetForKbResult,
  buildSearchTutorSeedPrompt,
  resolveSideMessageSources,
  buildWeakRadarDispatchGoal,
  buildTopicTutorSeedPrompt,
  enrichWorkerTasksWithCoordinatorGrounding,
} from "../web/lib/project-core.mjs";
import { resolveThinkingLevelForModel } from "../web/lib/browser-keys.mjs";
import { resolveThinkingLevelForModel as resolveServerThinkingLevel } from "../server-keys.mjs";
import { executeServerKbTool } from "../server-kb-tools.mjs";
import {
  isValidBackgroundJobId,
  normalizeBackgroundJobId,
  createBackgroundJobStore,
} from "../server-jobs.mjs";

test("cleanMentorProfileInstructions strips stray leading markdown line and falls back cleanly", () => {
  const raw = fs.readFileSync(path.resolve("mentor-profile.md"), "utf8");
  const cleaned = cleanMentorProfileInstructions(raw);
  assert.doesNotMatch(cleaned, /^markdown\b/i);
  assert.match(cleaned, /SBI PO/i);
  assert.match(cleanMentorProfileInstructions(""), /SBI PO 2027/);
});

test("assembleProjectContext prioritizes pinned docs, deduplicates, and respects character budget", () => {
  const res = assembleProjectContext(
    [
      { id: "a", title: "Retrieved Part", text: "X".repeat(2500), score: 0.9, pinned: false },
      { id: "b", title: "Pinned L1 Mastery", text: "Y".repeat(2000), score: 0.1, pinned: true },
      { id: "a", title: "Duplicate Part", text: "Z".repeat(500), score: 0.5, pinned: false },
      { id: "c", title: "Overflow Part", text: "W".repeat(1200), score: 0.2, pinned: false },
    ],
    { maxChars: 3500 }
  );

  assert.equal(res.includedSources[0].id, "b");
  assert.equal(res.includedSources[0].citeKey, "S1");
  assert.equal(res.includedSources[1].id, "a");
  assert.equal(res.includedSources[1].citeKey, "S2");
  assert.equal(res.includedSources[1].truncated, true);
  assert.ok(res.totalChars <= 3520);
  assert.equal(res.droppedCount, 1);
});

test("parseArtifactsFromResponse & parseMemoryNotesFromResponse extract artifacts and shared memory notes cleanly", () => {
  const reply = `Here is the breakdown [S1].

<kb-artifact title="Adjectives Trap Matrix" type="table">
| Trap | Fix |
|---|---|
| Senior than | Senior to |
</kb-artifact>

<kb-memory>
- Student confuses 'less' vs 'fewer' on lump-sum money/time amounts.
- Latin -ior comparatives always take 'to'.
</kb-memory>

Watch out for comparisons.

[TRACK | Subject: English | Topic: Adjectives | Platform: Tutor | Error: Conceptual | Action: Always pair Latinates with 'to']`;

  const parsed = parseArtifactsFromResponse(reply, "turn1");
  assert.equal(parsed.artifacts.length, 1);
  assert.equal(parsed.artifacts[0].id, "turn1-1");
  assert.equal(parsed.artifacts[0].title, "Adjectives Trap Matrix");
  assert.equal(parsed.artifacts[0].type, "table");

  const memParsed = parseMemoryNotesFromResponse(parsed.cleanText);
  assert.equal(memParsed.notes.length, 2);
  assert.doesNotMatch(memParsed.cleanText, /kb-memory/);

  const merged = mergeProjectMemory("- Latin -ior comparatives always take 'to'.", memParsed.notes, 500);
  assert.equal(merged.split("\n").length, 2);

  const tracks = extractTrackTags(reply);
  assert.equal(tracks.length, 1);
  assert.equal(parseTrackTagFields(tracks[0]).topic, "Adjectives");
});

test("renderMarkdownSafe escapes XSS, renders tables, citations, artifacts, and [TRACK] blocks", () => {
  const md = `## Summary [S1]

<script>alert('xss')</script>

| Rule | Shortcut |
|---|---|
| Ratio | **Check** $11:5$ |

[[ARTIFACT:a-1|Trap Sheet|table]]

[TRACK | Subject: Maths | Topic: Ratio | Platform: Tutor | Error: Reading | Action: Read totals first]`;

  const html = renderMarkdownSafe(
    md,
    [{ citeKey: "S1", title: "Ratio Mastery" }],
    [{ id: "a-1", title: "Trap Sheet", type: "table" }]
  );

  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /class="cite-chip" data-cite="S1" title="Ratio Mastery"/);
  assert.match(html, /<table class="md-table">/);
  assert.match(html, /<strong>Check<\/strong>/);
  assert.match(html, /class="artifact-inline-card" data-artifact-id="a-1"/);
  assert.match(html, /class="md-track-line"/);
});

test("buildSeedArtifacts creates unspoiled brief sheet and L1 mastery cheat-sheet", () => {
  const briefMd = fs.readFileSync(path.resolve("core/Daily Practice Brief.md"), "utf8");
  const masteryMd = fs.readFileSync(path.resolve("core/topic-mastery/sbi-po/english/adjectives.md"), "utf8");
  const seeds = buildSeedArtifacts({
    masteryDocs: [{ topic_key: "sbi-po/english/adjectives", topic_label: "Adjectives", markdown: masteryMd }],
    dailyBriefMd: briefMd,
  });

  assert.equal(seeds.length, 2);
  assert.doesNotMatch(seeds[1].content, /Correct Answer/i);

  const promptExport = buildGroundedPromptExport({
    instructions: "Teach SBI PO depth",
    projectMemory: "- Weak on Ratio mixtures",
    sources: [{ citeKey: "S1", title: "Adjectives", text: "Preferable takes to" }],
    question: "Why is 'more preferable' wrong?",
  });
  assert.match(promptExport, /SHARED PROJECT MEMORY/);
  assert.match(promptExport, /\[S1\] Adjectives/);

  const dl = getArtifactDownloadInfo({ title: "Adjectives Visual", type: "html", content: "<div>Hello</div>" });
  assert.equal(dl.filename, "adjectives-visual.html");
  assert.match(dl.content, /<!DOCTYPE html>/);
});

test("thread schema migrates legacy flat messages and supports turn branching, retry, and fork", () => {
  const legacy = ensureThreadSchema({
    id: "t1",
    title: "Legacy Chat",
    messages: [
      { id: "u1", role: "user", text: "First Q" },
      { id: "m1", role: "model", text: "First A" },
    ],
  });

  let active = getActiveThreadNodes(legacy);
  assert.equal(active.length, 2);
  assert.equal(active[0].branchCount, 1);

  // Edit user turn -> creates branch 2/2 at root
  const edited = branchFromUserNode(legacy, "u1", "Edited Q", { modelText: "Edited A", isStreaming: false });
  active = getActiveThreadNodes(edited.thread);
  assert.equal(active[0].text, "Edited Q");
  assert.equal(active[0].branchIndex, 1);
  assert.equal(active[0].branchCount, 2);

  // Switch back to branch 1/2
  let curThread = switchNodeBranch(edited.thread, active[0].id, -1);
  active = getActiveThreadNodes(curThread);
  assert.equal(active[0].text, "First Q");
  assert.equal(active[0].branchIndex, 0);

  // Retry model node m1 -> creates branch 2/2 under u1
  const retried = retryFromModelNode(curThread, "m1", { modelText: "Retried A", isStreaming: false });
  curThread = retried.thread;
  active = getActiveThreadNodes(curThread);
  assert.equal(active[1].text, "Retried A");
  assert.equal(active[1].branchCount, 2);
  assert.equal(active[1].branchIndex, 1);

  // Fork up to user node u1
  const forked = forkThreadFromNode(curThread, "u1", "Quant Fork");
  assert.equal(forked.role, "worker");
  assert.equal(forked.parentId, "t1");
  assert.equal(getActiveThreadNodes(forked).length, 1);
});

test("ensureCoordinatorThread, organizeThreadOverview, slash commands, and batch task splitting", () => {
  const threads = ensureCoordinatorThread([
    { id: "w1", title: "Adjectives", role: "worker", status: "ready_review" },
    { id: "w2", title: "Ratio", role: "worker", status: "waiting" },
    { id: "w3", title: "GA Revision", role: "worker", status: "resolved" },
  ]);
  const runtimeRunning = new Set(["w2"]);
  const overview = organizeThreadOverview(threads, runtimeRunning);
  assert.equal(overview.coordinator.role, "coordinator");
  assert.equal(overview.workerCount, 3);
  assert.equal(overview.groups[0].status, "running");
  assert.equal(overview.groups[0].threads[0].id, "w2");
  assert.equal(overview.groups[1].status, "ready_review");
  assert.equal(overview.groups[2].status, "resolved");

  assert.deepEqual(parseSlashCommand("/btw What does senior take?"), { cmd: "btw", arg: "What does senior take?" });
  assert.deepEqual(parseSlashCommand("/fork Ratio check"), { cmd: "fork", arg: "Ratio check" });
  assert.deepEqual(parseSlashCommand("/dispatch Adjectives and Ratio"), { cmd: "dispatch", arg: "Adjectives and Ratio" });
  assert.deepEqual(parseSlashCommand("/resolve"), { cmd: "resolve", arg: "" });

  const tasks = parseMultiTaskInput("1. Adjectives: Build trap comparison table\n2. Ratio shortcuts drill\n3. Banking GA quiz");
  assert.equal(tasks.length, 3);
  assert.equal(tasks[0].title, "Adjectives");
  assert.equal(tasks[0].preferArtifact, true);

  // Live streaming node must keep isStreaming=true until explicitly normalized on reload
  const live = appendTurnPairToThread(ensureThreadSchema({ id: "w-live", role: "worker", nodes: [] }), {
    userText: "Explain compound adjectives",
    modelText: "Retrieving study sources & generating...",
    isStreaming: true,
  });
  const liveActive = getActiveThreadNodes(live.thread);
  assert.equal(liveActive[1].isStreaming, true);
  assert.equal(ensureThreadSchema(live.thread, { normalizeInterrupted: true }).nodes[1].isStreaming, false);
});

test("summarizeBatchProgress, /synthesize command, and buildSynthesisContext pack worker outputs and 5-layer KB signals", () => {
  assert.deepEqual(parseSlashCommand("/synthesize focus on traps"), { cmd: "synthesize", arg: "focus on traps" });
  assert.deepEqual(parseSlashCommand("/synth"), { cmd: "synthesize", arg: "" });

  const w1 = ensureThreadSchema({
    id: "w-adj",
    title: "Adjectives Traps",
    role: "worker",
    status: "ready_review",
    batchId: "batch-1",
    topicScope: "sbi-po/english/adjectives",
    messages: [
      { id: "u1", role: "user", text: "List top adjective traps" },
      {
        id: "m1",
        role: "model",
        text: "Key traps [S1].\n<kb-artifact title=\"Adj Matrix\" type=\"table\">| A | B |\n|---|---|\n| 1 | 2 |</kb-artifact>\n<kb-memory>\n- Preferable takes to.\n</kb-memory>\n[TRACK | Subject: English | Topic: Adjectives | Platform: Tutor | Error: Conceptual | Action: Drill -ior comparatives]",
      },
    ],
  });
  const w2 = ensureThreadSchema({
    id: "w-ratio",
    title: "Ratio Drills",
    role: "worker",
    status: "waiting",
    batchId: "batch-1",
    topicScope: "sbi-po/maths/ratio",
    messages: [
      { id: "u2", role: "user", text: "Give 3 ratio shortcuts" },
      { id: "m2", role: "model", isError: true, text: "API key missing." },
    ],
  });
  const threads = ensureCoordinatorThread([w1, w2]);

  const runningProgress = summarizeBatchProgress(threads, new Set(["w-adj"]), "batch-1");
  assert.equal(runningProgress.total, 2);
  assert.equal(runningProgress.running, 1);
  assert.equal(runningProgress.allSettled, false);

  const settledProgress = summarizeBatchProgress(threads, new Set(), "batch-1");
  assert.equal(settledProgress.readyReview, 1);
  assert.equal(settledProgress.waiting, 1);
  assert.equal(settledProgress.allSettled, true);

  const synth = buildSynthesisContext({
    threads,
    batchId: "batch-1",
    goal: "Master English adjectives and Ratio speed",
    journey: {
      top_topics: [["sbi-po/maths/ratio", 4]],
      mistakes: [{ subject: "Maths", topic: "Ratio", error: "Reading", action: "Check total vs remainder" }],
    },
    semanticClusters: [{ label: "Adjectives & Modifiers", topics: ["sbi-po/english/adjectives"], takeaway: "Latinate comparatives" }],
    masteryDocs: [{ topic_key: "sbi-po/english/adjectives", topic_label: "Adjectives", markdown: "<!-- hidden -->Rule: senior to" }],
    projectMemory: "- Existing note",
    instructions: "Teach SBI PO depth",
  });

  assert.equal(synth.workerCount, 2);
  assert.deepEqual(synth.workerIds, ["w-adj", "w-ratio"]);
  assert.equal(synth.memoryNotes.length, 1);
  assert.equal(synth.trackTags.length, 1);
  assert.equal(synth.artifactRefs.length, 1);
  assert.match(synth.promptText, /WEAK AREAS & MISTAKE RADAR/);
  assert.match(synth.promptText, /SEMANTIC CLUSTER LINKS/);
  assert.match(synth.promptText, /MATCHED L1 TOPIC MASTERY ANCHORS/);
  assert.match(synth.promptText, /Adj Matrix/);
  assert.doesNotMatch(synth.promptText, /<!-- hidden -->/);
  assert.match(synth.fallbackPrompt, /SHARED PROJECT MEMORY/);
});

test("buildWorkspaceBackupSnapshot and parseWorkspaceBackupSnapshot round-trip and validate cleanly", () => {
  const threads = ensureCoordinatorThread([
    { id: "w-1", title: "Ratio", role: "worker", status: "ready_review", batchId: "b1", messages: [{ id: "u1", role: "user", text: "Hi" }] },
  ]);
  const snap = buildWorkspaceBackupSnapshot({
    threads,
    activeThreadId: "w-1",
    instructions: "Custom mentor instructions",
    projectMemory: "- Watch out for denominator shifts",
    pinnedIds: ["pin-daily-brief", "pin-daily-brief"],
    customArtifacts: [{ id: "a1", title: "Trap Sheet", type: "table", content: "| A | B |\n|---|---|\n| 1 | 2 |" }],
    btwEphemeral: true,
    exportedAt: "2026-12-10T00:00:00.000Z",
  });

  const parsed = parseWorkspaceBackupSnapshot(JSON.stringify(snap));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data.activeThreadId, "w-1");
  assert.equal(parsed.data.btwEphemeral, true);
  assert.deepEqual(parsed.data.pinnedIds, ["pin-daily-brief"]);
  assert.equal(parsed.data.threads.length, 2);
  assert.equal(parsed.data.customArtifacts.length, 1);

  assert.equal(parseWorkspaceBackupSnapshot("{bad json").ok, false);
  assert.equal(parseWorkspaceBackupSnapshot(JSON.stringify({ hello: "world" })).ok, false);
});

test("parseWaitRequestFromResponse, /steer command, buildWorkerSteerDirective, and waiting clarification handling", () => {
  assert.deepEqual(parseSlashCommand("/steer Focus on Prelims 15s tricks"), {
    cmd: "steer",
    arg: "Focus on Prelims 15s tricks",
  });

  const replyWithWait = `I loaded the Adjectives Mastery notes [S1]. Before I build the quiz:

<kb-wait question="Which difficulty and format do you prefer?" options="Mains Trap Matrix | 5 Prelims MCQ Drills | Concept Summary" detail="Tailors examples to SBI PO stage.">
Choice needed
</kb-wait>`;

  const parsed = parseWaitRequestFromResponse(replyWithWait);
  assert.equal(parsed.pendingWait, false);
  assert.equal(parsed.waitRequest.question, "Which difficulty and format do you prefer?");
  assert.deepEqual(parsed.waitRequest.options, ["Mains Trap Matrix", "5 Prelims MCQ Drills", "Concept Summary"]);
  assert.equal(parsed.waitRequest.detail, "Tailors examples to SBI PO stage.");
  assert.doesNotMatch(parsed.cleanText, /<kb-wait/);

  // Partial streaming wait tag must be stripped cleanly while pendingWait is true
  const partial = parseWaitRequestFromResponse("Starting analysis...\n<kb-wait question=\"Paused");
  assert.equal(partial.pendingWait, true);
  assert.equal(partial.waitRequest, null);
  assert.equal(partial.cleanText, "Starting analysis...");

  // Self-closing <kb-wait ... />
  const selfClosing = parseWaitRequestFromResponse('Ready.\n<kb-wait question="Need focus?" options="Quant;Reasoning" />');
  assert.equal(selfClosing.waitRequest.question, "Need focus?");
  assert.deepEqual(selfClosing.waitRequest.options, ["Quant", "Reasoning"]);

  const waitingWorker = ensureThreadSchema({
    id: "w-wait",
    title: "Adjectives Quiz",
    role: "worker",
    status: "waiting",
    clarification: parsed.waitRequest,
    messages: [
      { id: "u1", role: "user", text: "Quiz me on adjectives" },
      { id: "m1", role: "model", text: replyWithWait },
    ],
  });
  assert.equal(waitingWorker.clarification.question, "Which difficulty and format do you prefer?");

  const steerWaitingPrompt = buildWorkerSteerDirective({
    workerThread: waitingWorker,
    directiveText: "5 Prelims MCQ Drills",
  });
  assert.match(steerWaitingPrompt, /Clarification answer/);
  assert.match(steerWaitingPrompt, /5 Prelims MCQ Drills/);

  const readyWorker = ensureThreadSchema({ ...waitingWorker, status: "ready_review" });
  const steerReadyPrompt = buildWorkerSteerDirective({
    workerThread: readyWorker,
    directiveText: "Add 2 tricky 'later vs latter' items",
  });
  assert.match(steerReadyPrompt, /Steering refinement/);
  assert.match(steerReadyPrompt, /later vs latter/);

  const synth = buildSynthesisContext({ threads: ensureCoordinatorThread([waitingWorker]) });
  assert.match(synth.promptText, /BLOCKED — Waiting on user clarification/);
});

test("Phase 3: getKbToolDeclarations, mergeToolSources, tool trace normalization, and thoughtSignature preservation", () => {
  const decls = getKbToolDeclarations();
  assert.equal(decls.length, KB_TOOL_NAMES.length);
  assert.deepEqual(decls.map(d => d.name), KB_TOOL_NAMES);

  // Source merging preserves initial S1..S2 and sequentially indexes S3+ while deduplicating
  const initialSources = [
    { citeKey: "S1", id: "pin-1", title: "Pin One", relPath: "_ai_bundles/hot-core.md", text: "Core content" },
    { citeKey: "S2", id: "rag-1", title: "Part One", url: "https://example.com/p1.md", text: "Part one content" },
  ];
  const merged = mergeToolSources(initialSources, [
    { id: "dup", title: "Duplicate Core", relPath: "_ai_bundles/hot-core.md", text: "Should dedupe" },
    { id: "new-1", title: "Adjectives L1 Mastery", url: "https://example.com/adj.md", category: "L1 Mastery", text: "Senior takes to" },
    { id: "new-2", title: "B2 Drill Pack", relPath: "_ai_bundles/packs/drill.md", text: "Question 1 text" },
  ]);
  assert.equal(merged.allSources.length, 4);
  assert.equal(merged.addedSources.length, 2);
  assert.equal(merged.addedSources[0].citeKey, "S3");
  assert.equal(merged.addedSources[1].citeKey, "S4");

  // Tool call trace upsert & summary formatting
  let calls = [];
  calls = upsertToolCallEvent(calls, {
    id: "tc-1",
    name: "search_kb_hybrid",
    args: { query: "latinate adjectives" },
    layerLabel: "BM25F + RRF",
    status: "running",
  });
  assert.equal(formatToolTraceSummary(calls).runningCount, 1);

  calls = upsertToolCallEvent(calls, {
    id: "tc-1",
    name: "search_kb_hybrid",
    args: { query: "latinate adjectives" },
    layerLabel: "BM25F + RRF",
    summary: "3 hits",
    status: "done",
    durationMs: 14,
  });
  calls = upsertToolCallEvent(calls, {
    id: "tc-2",
    name: "read_pack_section",
    args: { urlOrDocId: "_ai_bundles/hot-core.md" },
    layerLabel: "Local + B2 Pack",
    summary: "Read hot-core [S3]",
    status: "done",
    durationMs: 22,
    addedCiteKeys: ["S3"],
  });
  const traceSummary = formatToolTraceSummary(calls);
  assert.equal(traceSummary.count, 2);
  assert.equal(traceSummary.runningCount, 0);
  assert.equal(traceSummary.addedCount, 1);
  assert.match(traceSummary.label, /Tools \(2\)/);
  assert.match(traceSummary.label, /\+1 source/);
  assert.match(formatToolArgsPreview({ query: "ratio", topK: 5 }), /query: ratio/);

  // Gemini functionCall extraction preserves original content with thoughtSignature
  const sampleCandidate = {
    candidates: [
      {
        content: {
          role: "model",
          parts: [
            { thought: true, text: "Thinking..." },
            { thoughtSignature: "sig_abc_123", functionCall: { id: "call-1", name: "search_kb_hybrid", args: { query: "senior to" } } },
          ],
        },
      },
    ],
  };
  const extracted = extractGeminiFunctionCalls(sampleCandidate);
  assert.equal(extracted.functionCalls.length, 1);
  assert.equal(extracted.functionCalls[0].name, "search_kb_hybrid");
  assert.equal(extracted.content.parts[1].thoughtSignature, "sig_abc_123");
  assert.match(buildToolInstructionsSection(), /search_kb_hybrid/);

  // Ensure normalizeToolCalls & workspace backup preserve toolCalls on model nodes
  const threadWithTools = ensureThreadSchema({
    id: "w-tools",
    role: "worker",
    status: "ready_review",
    messages: [
      { id: "u1", role: "user", text: "Check adjectives traps" },
      { id: "m1", role: "model", text: "Here are traps [S3].", sources: merged.allSources, toolCalls: calls },
    ],
  });
  const backup = buildWorkspaceBackupSnapshot({ threads: [threadWithTools], activeThreadId: "w-tools" });
  const restored = parseWorkspaceBackupSnapshot(JSON.stringify(backup));
  assert.equal(restored.ok, true);
  const restoredWorker = restored.data.threads.find(t => t.id === "w-tools");
  assert.equal(restoredWorker.nodes[1].toolCalls.length, 2);
  assert.equal(restoredWorker.nodes[1].toolCalls[1].addedCiteKeys[0], "S3");
  assert.equal(normalizeToolCalls([{ id: "x", name: "t", status: "running" }], true)[0].status, "done");
});

test("Phase 3: executeServerKbTool searches local KB shards, reads pack sections, and inspects radar/clusters", async () => {
  const ctx = {
    rootDir: process.cwd(),
    citedSources: [
      { citeKey: "S1", id: "initial-1", title: "Initial Source", text: "Existing source" },
    ],
  };

  const searchRes = await executeServerKbTool("search_kb_hybrid", { query: "adjectives", topK: 4 }, ctx);
  assert.equal(searchRes.toolResult.results.length > 0, true);
  assert.match(searchRes.layerLabel, /BM25F/);

  const packRes = await executeServerKbTool(
    "read_pack_section",
    { urlOrDocId: "_ai_bundles/hot-core.md", query: "Linking Verb", maxChars: 2000 },
    ctx
  );
  assert.equal(packRes.toolResult.found, true);
  assert.equal(packRes.toolResult.citeKey, "S2");
  assert.equal(packRes.addedSources.length, 1);
  assert.equal(ctx.citedSources.length, 2);

  const masteryList = await executeServerKbTool("read_topic_mastery", {}, ctx);
  assert.equal(Array.isArray(masteryList.toolResult.availableTopics), true);
  assert.equal(masteryList.toolResult.availableTopics.length > 0, true);

  const firstTopicKey = masteryList.toolResult.availableTopics[0].topic_key;
  const masteryDoc = await executeServerKbTool("read_topic_mastery", { topicKey: firstTopicKey }, ctx);
  assert.equal(masteryDoc.toolResult.found, true);
  assert.equal(masteryDoc.toolResult.citeKey, "S3");

  const radarRes = await executeServerKbTool("get_weak_radar_and_clusters", { subject: "english" }, ctx);
  assert.equal(radarRes.toolResult.citeKey, "S4");
  assert.equal(ctx.citedSources.length, 4);
});

test("Phase 3b: executeServerKbTool supports SiftMax b1 vector scoring, borderline Flash-Lite filter, and Stage-3 query slicing", async () => {
  const ctx = {
    rootDir: process.cwd(),
    citedSources: [],
    embedClauses: async clauses =>
      clauses.map((_, idx) => {
        const v = new Float32Array(256);
        v[idx % 256] = 1;
        return v;
      }),
    filterCandidates: async ({ candidates }) => ({
      keep_ids: candidates.slice(0, 2).map(c => c.id),
      drop_ids: candidates.slice(2).map(c => c.id),
      reason: "kept top contextual hits",
    }),
  };

  const res = await executeServerKbTool(
    "search_kb_hybrid",
    { query: "compound interest commission slab", topK: 4 },
    ctx
  );
  assert.ok(res.toolResult.totalScanned > 0);
  assert.ok(res.toolResult.siftMaxStats !== null);
  assert.match(res.layerLabel, /SiftMax/);

  // Also test Stage-3 query slicing on read_topic_mastery
  const sliced = await executeServerKbTool(
    "read_topic_mastery",
    { topicKey: "sbi-po/english/adjectives", query: "preferable latin comparatives" },
    ctx
  );
  assert.equal(sliced.toolResult.found, true);
  assert.ok(sliced.toolResult.content.length <= 8500);
});

test("Phase 4: normalizeRoleRouting, presets, XHIGH clamping, and fallback cascades behave deterministically", () => {
  assert.deepEqual(ROLE_ROUTING_ROLES, ["coordinator", "worker", "side", "filter"]);
  assert.ok(ROUTABLE_TEXT_MODELS.every(m => !m.paid));
  assert.ok(ROUTABLE_TEXT_MODELS.some(m => m.id === "gemini-helium" && m.supportsXHigh));
  assert.ok(ROUTABLE_TEXT_MODELS.some(m => m.id === "gemini-4-hydrogen" && m.supportsXHigh));
  assert.ok(!ROUTABLE_TEXT_MODELS.some(m => /neon|carbon|argon|claude/i.test(m.id)));

  const defaults = normalizeRoleRouting(null);
  assert.deepEqual(defaults, DEFAULT_ROLE_ROUTING);

  // Gemini 3.x does not support XHIGH -> clamp to HIGH; reject deprecated, paid, or Claude IDs -> fallback to free Helium
  const sanitized = normalizeRoleRouting({
    coordinator: { model: "gemini-1.5-pro", thinkingLevel: "XHIGH" },
    worker: { model: "gemini-3.5-flash-lite", thinkingLevel: "XHIGH" },
    side: { model: "gemini-4-carbon", thinkingLevel: "XHIGH" },
    filter: { model: "off", thinkingLevel: "XHIGH" },
    coder: { model: "claude-opus-5.5", thinkingLevel: "XHIGH" },
  });
  assert.equal(sanitized.coordinator.model, "gemini-helium");
  assert.equal(sanitized.coordinator.thinkingLevel, "XHIGH");
  assert.equal(sanitized.worker.model, "gemini-3.5-flash-lite");
  assert.equal(sanitized.worker.thinkingLevel, "HIGH");
  assert.equal(sanitized.side.model, "gemini-3.5-flash-lite");
  assert.equal(sanitized.side.thinkingLevel, "HIGH");
  assert.equal(sanitized.coder.model, "gemini-helium");
  assert.equal(sanitized.coder.thinkingLevel, "XHIGH");
  assert.equal(sanitized.filter.enabled, false);
  assert.equal(sanitized.filter.thinkingLevel, "HIGH");

  // Browser & Server thinking level helpers agree on Helium / Hydrogen-4 vs Flash-Lite 3.5 / Flash 3.8
  assert.equal(resolveThinkingLevelForModel("MINIMAL", "gemini-helium"), "MINIMAL");
  assert.equal(resolveServerThinkingLevel("MINIMAL", "gemini-helium"), "MINIMAL");
  assert.equal(resolveThinkingLevelForModel("XHIGH", "gemini-helium"), "XHIGH");
  assert.equal(resolveServerThinkingLevel("XHIGH", "gemini-helium"), "XHIGH");
  assert.equal(resolveThinkingLevelForModel("XHIGH", "gemini-4-hydrogen"), "XHIGH");
  assert.equal(resolveServerThinkingLevel("XHIGH", "gemini-4-hydrogen"), "XHIGH");
  assert.equal(resolveThinkingLevelForModel("XHIGH", "gemini-3.5-flash-lite"), "HIGH");
  assert.equal(resolveServerThinkingLevel("XHIGH", "gemini-3.5-flash-lite"), "HIGH");
  assert.equal(resolveThinkingLevelForModel("XHIGH", "gemini-3.8-flash"), "HIGH");
  assert.equal(resolveServerThinkingLevel("XHIGH", "gemini-3.8-flash"), "HIGH");

  // Presets & route execution resolution
  const quotaPreset = ROLE_ROUTING_PRESETS.speed_quota.routing;
  const workerRoute = resolveRoleExecutionRoute(quotaPreset, "worker");
  assert.equal(workerRoute.primaryModel, "gemini-3.5-flash-lite");
  assert.equal(workerRoute.thinkingLevel, "MEDIUM");
  assert.equal(workerRoute.isPaidModel, false);
  assert.equal(workerRoute.fallbackModels.includes("gemini-3.5-flash-lite"), false);
  assert.equal(workerRoute.fallbackModels[0], "gemini-helium");
  assert.equal(workerRoute.fallbackModels[1], "gemini-4-hydrogen");

  // Header override on role clamps if XHIGH not supported on selected model
  const overridden = resolveRoleExecutionRoute(quotaPreset, "worker", { thinkingLevel: "XHIGH" });
  assert.equal(overridden.thinkingLevel, "HIGH");

  // Filter fallbacks & summary formatting
  assert.deepEqual(buildRoleFallbackModels("gemini-3.5-flash-lite", "filter"), []);
  assert.deepEqual(buildRoleFallbackModels("gemini-3.8-flash", "filter"), ["gemini-3.5-flash-lite"]);
  const summary = formatRoleRoutingSummary(quotaPreset);
  assert.match(summary, /Coord Helium@MEDIUM/);
  assert.match(summary, /Workers 3\.5-Lite@MEDIUM/);
  assert.match(summary, /Filter 3\.5-Lite@LOW/);
});

test("Phase 4: workspace backup round-trip preserves roleRouting cleanly and falls back safely", () => {
  const customRouting = {
    coordinator: { model: "gemini-4-hydrogen", thinkingLevel: "XHIGH" },
    worker: { model: "gemini-3.8-flash", thinkingLevel: "MEDIUM" },
    side: { model: "gemini-3.5-flash-lite", thinkingLevel: "LOW" },
    filter: { model: "off", thinkingLevel: "LOW", enabled: false },
    coder: { model: "gemini-4-hydrogen", thinkingLevel: "HIGH" },
  };
  const snap = buildWorkspaceBackupSnapshot({
    threads: [{ id: "coord-1", title: "Project Coordinator", role: "coordinator", messages: [] }],
    activeThreadId: "coord-1",
    roleRouting: customRouting,
  });
  assert.equal(snap.roleRouting.coordinator.model, "gemini-4-hydrogen");
  assert.equal(snap.roleRouting.coder.model, "gemini-4-hydrogen");
  assert.equal(snap.roleRouting.filter.enabled, false);

  const parsed = parseWorkspaceBackupSnapshot(JSON.stringify(snap));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data.roleRouting.coordinator.model, "gemini-4-hydrogen");
  assert.equal(parsed.data.roleRouting.coordinator.thinkingLevel, "XHIGH");
  assert.equal(parsed.data.roleRouting.worker.model, "gemini-3.8-flash");
  assert.equal(parsed.data.roleRouting.filter.enabled, false);
});

test("Phase 5: createBackgroundJobStore enforces validation, streaming updates, cancellation, eviction, and TTL expiry", () => {
  assert.equal(isValidBackgroundJobId("job-1234_abc"), true);
  assert.equal(isValidBackgroundJobId("../bad"), false);
  assert.equal(normalizeBackgroundJobId("abc"), "");
  assert.equal(normalizeBackgroundJobId("job_valid_9"), "job_valid_9");

  let fakeNow = 1_000_000;
  const store = createBackgroundJobStore({ maxJobs: 2, ttlMs: 5_000, nowFn: () => fakeNow });

  const j1 = store.createJob({ jobId: "job-one-1", kind: "chat", primaryModel: "gemini-4-hydrogen", requestedThinkingLevel: "HIGH" });
  assert.equal(j1.jobId, "job-one-1");
  assert.equal(j1.status, "running");

  store.setMeta("job-one-1", { model: "gemini-3.8-flash", fallbackFrom: "gemini-4-hydrogen", thinkingLevel: "MEDIUM" });
  store.appendChunk("job-one-1", "Answer part [S2].");
  store.upsertToolEvent("job-one-1", {
    id: "tc-1",
    name: "search_kb_hybrid",
    args: { query: "adjectives" },
    layerLabel: "BM25F",
    status: "running",
  });
  store.appendSources("job-one-1", [
    { citeKey: "S2", id: "src-2", title: "Adjectives Mastery", text: "Preferable takes to." },
  ]);

  const liveSnap = store.getJob("job-one-1");
  assert.equal(liveSnap.modelUsed, "gemini-3.8-flash");
  assert.equal(liveSnap.fallbackFrom, "gemini-4-hydrogen");
  assert.equal(liveSnap.effectiveThinkingLevel, "MEDIUM");
  assert.equal(liveSnap.text, "Answer part [S2].");
  assert.equal(liveSnap.toolCalls.length, 1);
  assert.equal(liveSnap.addedSources.length, 1);

  const doneSnap = store.finishJob("job-one-1");
  assert.equal(doneSnap.status, "done");
  assert.equal(doneSnap.toolCalls[0].status, "done");

  // Cancellation triggers AbortSignal
  const j2 = store.createJob({ jobId: "job-two-2", kind: "synthesize" });
  const sig = store.getAbortSignal("job-two-2");
  assert.equal(sig.aborted, false);
  const cancelled = store.cancelJob("job-two-2");
  assert.equal(cancelled.status, "cancelled");
  assert.equal(sig.aborted, true);

  // List filter & capacity eviction prefers oldest settled job
  assert.equal(store.listJobs(["job-two-2"]).length, 1);
  fakeNow += 100;
  store.createJob({ jobId: "job-three-3", kind: "chat" });
  assert.equal(store.size(), 2);
  assert.equal(store.getJob("job-one-1"), null);

  // TTL expiry cleans settled jobs but retains running ones
  fakeNow += 10_000;
  store.pruneExpired();
  assert.equal(store.getJob("job-two-2"), null);
  assert.equal(store.getJob("job-three-3")?.status, "running");

  store.failJob("job-three-3", "Quota exhausted");
  assert.equal(store.getJob("job-three-3")?.status, "error");
});

test("Phase 5: normalizeEdgeRelayUrl, reload schema preservation, batch counts, and backup round-trip", () => {
  assert.equal(isValidJobId("job-alpha-1"), true);
  assert.equal(isValidJobId("x"), false);

  assert.equal(normalizeEdgeRelayUrl("https://my-worker.example.workers.dev/jobs/"), "https://my-worker.example.workers.dev");
  assert.equal(normalizeEdgeRelayUrl("http://localhost:8787/api/project/jobs"), "http://localhost:8787/api/project");
  assert.equal(normalizeEdgeRelayUrl("http://localhost:8787/jobs/"), "http://localhost:8787");
  assert.equal(normalizeEdgeRelayUrl("http://127.0.0.1:8787/"), "http://127.0.0.1:8787");
  assert.equal(normalizeEdgeRelayUrl("http://insecure.example.com"), "");
  assert.equal(normalizeEdgeRelayUrl("javascript:alert(1)"), "");

  // Active background thread survives normalizeInterrupted: true; stale non-background thread resets to idle
  const bgThread = ensureThreadSchema(
    {
      id: "w-bg",
      title: "Background Worker",
      role: "worker",
      status: "running",
      batchId: "b-bg",
      bgJobId: "job-live-99",
      bgJobStatus: "running",
      bgJobEndpoint: "https://edge-relay.workers.dev/jobs",
      nodes: [
        { id: "u1", role: "user", text: "Deep dive on Ratio" },
        { id: "m1", role: "model", parentId: "u1", text: "Running in background...", isStreaming: true, bgJobId: "job-live-99" },
      ],
    },
    { normalizeInterrupted: true }
  );
  assert.equal(bgThread.status, "running");
  assert.equal(bgThread.bgJobId, "job-live-99");
  assert.equal(bgThread.bgJobEndpoint, "https://edge-relay.workers.dev");
  assert.equal(bgThread.nodes[1].isStreaming, true);
  assert.equal(isThreadBackgroundActive(bgThread), true);

  const staleThread = ensureThreadSchema(
    {
      id: "w-stale",
      role: "worker",
      status: "running",
      nodes: [
        { id: "u1", role: "user", text: "Stale Q" },
        { id: "m1", role: "model", parentId: "u1", text: "Partial", isStreaming: true },
      ],
    },
    { normalizeInterrupted: true }
  );
  assert.equal(staleThread.status, "idle");
  assert.equal(staleThread.nodes[1].isStreaming, false);
  assert.equal(isThreadBackgroundActive(staleThread), false);

  // Overview & batch progress recognize active background jobs even before local runtimeRunning is populated
  const threads = ensureCoordinatorThread([bgThread]);
  const overview = organizeThreadOverview(threads, new Set());
  assert.equal(overview.groups[0].status, "running");
  const progress = summarizeBatchProgress(threads, new Set(), "b-bg");
  assert.equal(progress.running, 1);
  assert.equal(progress.allSettled, false);

  // Workspace backup round-trips validated edgeRelayUrl and strips unsafe values
  const snap = buildWorkspaceBackupSnapshot({
    threads,
    activeThreadId: "w-bg",
    edgeRelayUrl: "https://relay.example.workers.dev/",
  });
  const parsedSnap = parseWorkspaceBackupSnapshot(JSON.stringify(snap));
  assert.equal(parsedSnap.ok, true);
  assert.equal(parsedSnap.data.edgeRelayUrl, "https://relay.example.workers.dev");
});

test("Phase 5: applyBackgroundJobToThread hydrates streaming progress, <kb-wait> pause, cancellation, and errors", () => {
  const base = ensureThreadSchema({
    id: "w-hydrate",
    title: "Syllogisms",
    role: "worker",
    status: "running",
    bgJobId: "job-syl-1",
    bgJobStatus: "running",
    nodes: [
      { id: "u1", role: "user", text: "Teach Syllogisms traps" },
      { id: "m1", role: "model", parentId: "u1", text: "Running in background...", isStreaming: true, bgJobId: "job-syl-1", sources: [{ citeKey: "S1", id: "p1", title: "Pin 1", text: "Base rule" }] },
    ],
  });

  // 1. Intermediate running poll
  const step1 = applyBackgroundJobToThread(base, "m1", {
    jobId: "job-syl-1",
    status: "running",
    modelUsed: "gemini-4-hydrogen",
    effectiveThinkingLevel: "HIGH",
    text: "Checking Either/Or...",
    toolCalls: [{ id: "tc-1", name: "search_kb_hybrid", status: "done", addedCiteKeys: ["S2"] }],
    addedSources: [{ citeKey: "S2", id: "kb-syl", title: "Syllogisms Mastery", text: "Complimentary pairs" }],
  });
  assert.equal(step1.settled, false);
  assert.equal(step1.modelNode.isStreaming, true);
  assert.equal(step1.modelNode.sources.length, 2);
  assert.equal(step1.modelNode.toolCalls.length, 1);

  // 2. Final done poll with <kb-wait> transitions worker into waiting & unread when inactive
  const step2 = applyBackgroundJobToThread(
    step1.thread,
    "m1",
    {
      jobId: "job-syl-1",
      status: "done",
      text: 'Rule loaded [S2].\n<kb-wait question="Which drill next?" options="Possibility cases | Reverse syllogisms" />',
    },
    { isThreadActive: false }
  );
  assert.equal(step2.settled, true);
  assert.equal(step2.completedCleanly, true);
  assert.equal(step2.thread.status, "waiting");
  assert.equal(step2.thread.unread, true);
  assert.equal(step2.thread.bgJobId, "");
  assert.equal(step2.modelNode.isStreaming, false);
  assert.equal(step2.thread.clarification.question, "Which drill next?");

  // 3. Cancellation & Error handling
  const cancelledRes = applyBackgroundJobToThread(base, "m1", { jobId: "job-syl-1", status: "cancelled", text: "" });
  assert.equal(cancelledRes.settled, true);
  assert.equal(cancelledRes.completedCleanly, false);
  assert.equal(cancelledRes.modelNode.text, "Background job stopped.");
  assert.equal(cancelledRes.thread.status, "idle");

  const errorRes = applyBackgroundJobToThread(base, "m1", { jobId: "job-syl-1", status: "error", error: "Gateway timeout" });
  assert.equal(errorRes.settled, true);
  assert.equal(errorRes.modelNode.isError, true);
  assert.equal(errorRes.thread.status, "waiting");
  assert.match(errorRes.modelNode.text, /Gateway timeout/);
});

test("Phase 6: classifyLibraryStorageOrigin, normalizeCustomLibraryNote, and catalog unification work deterministically", () => {
  assert.deepEqual(LIBRARY_FILTER_GROUPS, ["all", "chats", "mastery", "b2", "clusters", "artifacts", "connectors", "custom"]);
  assert.equal(LIBRARY_ORIGIN_META.b2.label, "Cloudflare · B2");

  // Origin classification
  assert.equal(classifyLibraryStorageOrigin({ storage: "b2", url: "https://cdn.example/_ai_bundles/cold/audio.m4a" }), "b2");
  assert.equal(classifyLibraryStorageOrigin({ url: "https://user.github.io/repo/_ai_bundles/cold/pack.md" }), "b2");
  assert.equal(classifyLibraryStorageOrigin({ b2Url: "https://relay.workers.dev/_ai_bundles/cold/x.md" }), "b2");
  assert.equal(classifyLibraryStorageOrigin({ url: "https://raw.githubusercontent.com/u/r/main/_ai_bundles/hot.md" }), "github");
  assert.equal(classifyLibraryStorageOrigin({ relPath: "_ai_bundles/topics/adj.md" }), "github");
  assert.equal(classifyLibraryStorageOrigin({}), "local");

  // Custom note sanitization & empty rejection
  assert.equal(normalizeCustomLibraryNote(null), null);
  assert.equal(normalizeCustomLibraryNote({ title: "Blank", content: "   " }), null);
  const cleanNote = normalizeCustomLibraryNote({
    id: "custom-note-1",
    title: "  Ratio Denominator Check  ",
    subject: "  Quant  ",
    content: "Always distinguish original total vs remaining.",
  }, "2026-12-11");
  assert.equal(cleanNote.id, "custom-note-1");
  assert.equal(cleanNote.title, "Ratio Denominator Check");
  assert.equal(cleanNote.subject, "Quant");
  assert.equal(cleanNote.createdAt, "2026-12-11");

  // Build unified catalog across all 5 sources + deduplicate
  const catalog = buildUnifiedLibraryCatalog({
    builtInPinned: [{ id: "pin-daily-brief", title: "Daily Brief", category: "Daily Brief", text: "Q1..." }],
    topics: [
      { topic_key: "english-adj", topic_slug: "adj", title: "Adjectives", subject: "English", l1_url: "https://user.github.io/r/_ai_bundles/l1.md", est_tokens_k: 4 },
    ],
    packs: [
      { id: "p-cold", title: "Cold Quant Archive", subject: "quant", kb: 42, storage: "b2", urls: ["https://cdn.example/_ai_bundles/cold/quant.md"] },
      { id: "p-hot", title: "L2 Session Digest", subject: "distilled", kb: 12, urls: ["https://user.github.io/r/_ai_bundles/digest.md"] },
    ],
    semanticClusters: [
      { cluster_id: "c-0", label: "Comparison Traps", subjects: ["english"], concepts: ["preferable to", "elder"], size: 4, url: "https://user.github.io/r/_ai_bundles/c0.md" },
    ],
    sidxShards: [
      { id: "sh-1", label: "Quant Shards", range: "01-20", kb: 8, url: "https://user.github.io/r/_ai_bundles/sidx-q.md" },
    ],
    audioTracks: [
      {
        id: "aud-1",
        title: "Daily RBI Briefing",
        kind: "briefing",
        date: "2026-12-10",
        storage: "b2",
        b2_url: "https://cdn.example/_ai_bundles/cold/rbi.m4a",
        transcript: [{ speaker: "Host", text: "Key liquidity repo rule." }],
      },
    ],
    artifacts: [{ id: "art-1", title: "Trap Table", type: "table", content: "| A | B |" }],
    customNotes: [cleanNote, cleanNote],
    b2BaseUrl: "https://cdn.example",
  });

  // 1 custom + 1 artifact + 1 builtIn + 1 topic + 2 packs + 1 audio + 1 cluster + 1 sidx = 9
  assert.equal(catalog.length, 9);
  const stats = formatLibraryOriginStats(catalog);
  assert.equal(stats.total, 9);
  assert.equal(stats.local, 3);
  assert.equal(stats.github, 4);
  assert.equal(stats.b2, 2);
  assert.equal(stats.b2Group, 2);
  assert.equal(stats.custom, 1);
  assert.equal(stats.artifacts, 1);
  assert.equal(stats.clusters, 2);
  assert.equal(stats.mastery, 3);

  // Filter by group, origin, and multi-token search
  assert.equal(filterUnifiedLibrary(catalog, { filterGroup: "b2" }).length, 2);
  assert.equal(filterUnifiedLibrary(catalog, { filterGroup: "custom", query: "denominator" }).length, 1);
  assert.equal(filterUnifiedLibrary(catalog, { origin: "b2", query: "liquidity" }).length, 1);
  assert.equal(filterUnifiedLibrary(catalog, { origin: "github", filterGroup: "clusters" }).length, 2);
});

test("Phase 6: workspace backup round-trip preserves customLibraryNotes cleanly", () => {
  const snap = buildWorkspaceBackupSnapshot({
    threads: [{ id: "coord-1", title: "Project Coordinator", role: "coordinator", messages: [] }],
    activeThreadId: "coord-1",
    pinnedIds: ["lib-note-n1"],
    customLibraryNotes: [
      { id: "n1", title: "LATINATE ADJECTIVES", subject: "English", content: "Senior/junior take TO, never THAN." },
      { id: "n2", title: "", content: "   " },
    ],
  });
  assert.equal(snap.customLibraryNotes.length, 1);
  assert.equal(snap.customLibraryNotes[0].title, "LATINATE ADJECTIVES");

  const parsed = parseWorkspaceBackupSnapshot(JSON.stringify(snap));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data.customLibraryNotes.length, 1);
  assert.equal(parsed.data.customLibraryNotes[0].id, "n1");
  assert.equal(parsed.data.customLibraryNotes[0].subject, "English");
});

test("Phase 7: normalizeDynamicDraftQuery, computeAdaptiveContextBudget, and assembleProjectContext optimize targeted windows", () => {
  assert.equal(normalizeDynamicDraftQuery("").shouldFastRetrieve, false);
  assert.equal(normalizeDynamicDraftQuery("S").shouldFastRetrieve, false);
  assert.equal(normalizeDynamicDraftQuery("/resolve").shouldFastRetrieve, false);

  const btwNorm = normalizeDynamicDraftQuery("/btw SIGN_LANGUAGE");
  assert.equal(btwNorm.slashCmd, "btw");
  assert.equal(btwNorm.retrieveQuery, "SIGN_LANGUAGE");
  assert.equal(btwNorm.expandedQuery, "SIGN_LANGUAGE".replace(/_/g, " ").toUpperCase() ? "SIGN LANGUAGE" : "");
  assert.equal(btwNorm.shouldFastRetrieve, true);
  assert.equal(btwNorm.shouldHybridRetrieve, true);

  const narrowBudget = computeAdaptiveContextBudget("SIGN_LANGUAGE", [{ rrf: 0.9 }], { hasPinned: false });
  const broadBudget = computeAdaptiveContextBudget("", [{ rrf: 0.9 }], { hasPinned: false });
  assert.equal(narrowBudget.tier, "targeted");
  assert.ok(narrowBudget.maxChars < broadBudget.maxChars);
  assert.ok(narrowBudget.perDocChars < broadBudget.perDocChars);

  const selected = selectTargetCandidatesForWindow(
    [
      { it: { doc_id: "top" }, rrf: 0.1 },
      { it: { doc_id: "good" }, rrf: 0.06 },
      { it: { doc_id: "weak-tail" }, rrf: 0.01 },
    ],
    { maxRetrievedPacks: 3, minRelativeScore: 0.35 }
  );
  assert.deepEqual(
    selected.map(c => c.it.doc_id),
    ["top", "good"]
  );

  const assembled = assembleProjectContext(
    [
      {
        id: "rag-1",
        title: "Targeted Slice",
        text: "Sign language rule.".repeat(30),
        rawChars: 8000,
        pinned: false,
        score: 0.9,
      },
    ],
    {
      maxChars: narrowBudget.maxChars,
      perDocChars: narrowBudget.perDocChars,
      unprunedChars: 8000,
      targetQuery: "SIGN_LANGUAGE",
      budgetTier: narrowBudget.tier,
    }
  );
  assert.equal(assembled.budgetStats.targetQuery, "SIGN_LANGUAGE");
  assert.equal(assembled.budgetStats.budgetTier, "targeted");
  assert.ok(assembled.budgetStats.savedPct > 80);
});

test("Phase 7: createDynamicRetrievalController cancels stale keystrokes, drops out-of-order prefix responses, and reuses settled context on submit", async () => {
  const deferredByCall = [];
  const committedUpdates = [];
  const abortedQueries = [];
  const calls = [];

  const controller = createDynamicRetrievalController({
    fastDebounceMs: 15,
    hybridDebounceMs: 40,
    runRetrieve: (qText, scopeKey, { mode, signal }) => {
      const idx = calls.length;
      calls.push({ qText, scopeKey, mode });
      return new Promise((resolve, reject) => {
        const entry = {
          idx,
          qText,
          mode,
          aborted: false,
          resolve: val => resolve(val),
          reject: err => reject(err),
        };
        if (signal) {
          signal.addEventListener("abort", () => {
            entry.aborted = true;
            abortedQueries.push(`${mode}:${qText}`);
            reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
          });
        }
        deferredByCall.push(entry);
      });
    },
    onUpdate: (packed, meta) => {
      committedUpdates.push({ target: packed.budgetStats.targetQuery, mode: meta.mode, ids: packed.includedSources.map(s => s.id) });
    },
  });

  // Simulate letter-by-letter typing: S -> I -> G -> N -> _ -> ... -> SIGN_LANGUAGE
  const letters = "S,I,G,N,_,L,A,N,G,U,A,G,E".split(",");
  let typed = "";
  for (const ch of letters.slice(0, 4)) {
    typed += ch;
    controller.onDraftChange(typed, { topicScope: "" });
  }
  // Allow fast lexical timer for "SIGN" to start in-flight
  await new Promise(r => setTimeout(r, 25));
  assert.equal(calls.some(c => c.qText === "SIGN" && c.mode === "fast"), true);

  // Finish typing "_LANGUAGE" while "SIGN" is still in-flight!
  for (const ch of letters.slice(4)) {
    typed += ch;
    controller.onDraftChange(typed, { topicScope: "" });
  }
  assert.equal(typed, "SIGN_LANGUAGE");
  assert.ok(abortedQueries.includes("fast:SIGN"), "Older prefix 'SIGN' request should be aborted");

  // Even if an attacker/mock resolves the superseded "SIGN" promise with stale data AFTER typing finished, it must never commit
  const signCall = deferredByCall.find(d => d.qText === "SIGN");
  signCall.resolve({
    includedSources: [{ id: "stale-sign-prefix" }],
    totalChars: 100,
    estTokens: 25,
    budgetStats: { targetQuery: "SIGN" },
  });

  // Wait for fast + hybrid timers of final SIGN_LANGUAGE
  await new Promise(r => setTimeout(r, 60));

  const latestFast = [...deferredByCall].reverse().find(d => d.qText === "SIGN_LANGUAGE" && d.mode === "fast");
  const latestHybrid = [...deferredByCall].reverse().find(d => d.qText === "SIGN_LANGUAGE" && d.mode === "hybrid");
  assert.ok(latestHybrid, "Final hybrid run for SIGN_LANGUAGE should start");
  if (latestFast && !latestFast.aborted) {
    latestFast.resolve({
      includedSources: [{ id: "fast-sl" }],
      totalChars: 180,
      estTokens: 45,
      budgetStats: { targetQuery: "SIGN_LANGUAGE" },
    });
  }
  latestHybrid.resolve({
    includedSources: [{ id: "final-sign-language-only" }],
    totalChars: 320,
    estTokens: 80,
    budgetStats: { targetQuery: "SIGN_LANGUAGE", savedPct: 72 },
  });
  await new Promise(r => setTimeout(r, 10));

  // Verify no stale "SIGN" source ever leaked into committedUpdates and only latest committed
  assert.equal(committedUpdates.some(u => u.ids.includes("stale-sign-prefix")), false);
  const lastCommit = committedUpdates[committedUpdates.length - 1];
  assert.equal(lastCommit.target, "SIGN_LANGUAGE");
  assert.deepEqual(lastCommit.ids, ["final-sign-language-only"]);

  // Submitting now must reuse settled snapshot immediately without adding another retrieve call!
  const callsBeforeSubmit = calls.length;
  const submitted = await controller.ensureReadyForSubmit("SIGN_LANGUAGE", { topicScope: "" });
  assert.equal(calls.length, callsBeforeSubmit);
  assert.deepEqual(submitted.includedSources.map(s => s.id), ["final-sign-language-only"]);

  controller.dispose();
});

test("Phase 8: thread pinning, overview sorting, and backup snapshot preservation", () => {
  const w1 = ensureThreadSchema({ id: "w-1", title: "Unpinned First", role: "worker", status: "idle", pinned: false });
  const w2 = ensureThreadSchema({ id: "w-2", title: "Pinned Worker", role: "worker", status: "idle", pinned: true });
  const forked = forkThreadFromNode(w2, "", "Forked Branch");
  assert.equal(w2.pinned, true);
  assert.equal(forked.pinned, false);

  const overview = organizeThreadOverview([
    { id: "coord", role: "coordinator", title: "Coordinator" },
    w1,
    w2,
  ]);
  assert.equal(overview.pinnedWorkers.length, 1);
  assert.equal(overview.pinnedWorkers[0].id, "w-2");
  assert.equal(overview.groups[0].threads[0].id, "w-2");
  assert.equal(overview.groups[0].threads[1].id, "w-1");

  const snap = buildWorkspaceBackupSnapshot({
    threads: [w1, w2],
    activeThreadId: "w-2",
  });
  const parsed = parseWorkspaceBackupSnapshot(JSON.stringify(snap));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data.threads.find(t => t.id === "w-2")?.pinned, true);
});

test("Phase 8: resolveEdgeApiEndpoints handles workers.dev auto-detect, explicit URL, and jobs path bug fix", () => {
  assert.equal(isWorkersDevOrigin("https://ai-kb.inikashx.workers.dev"), true);
  assert.equal(isWorkersDevOrigin("http://localhost:3000"), false);

  assert.equal(resolveEdgeApiEndpoints("", "http://localhost:3000"), null);

  const auto = resolveEdgeApiEndpoints("", "https://ai-kb.inikashx.workers.dev");
  assert.equal(auto?.autoDetected, true);
  assert.equal(auto?.origin, "https://ai-kb.inikashx.workers.dev");
  assert.equal(auto?.jobsUrl, "https://ai-kb.inikashx.workers.dev/api/project/jobs");
  assert.equal(auto?.stateUrl, "https://ai-kb.inikashx.workers.dev/api/edge/state");
  assert.equal(
    auto?.wsUrl("t-123", "c-45"),
    "wss://ai-kb.inikashx.workers.dev/api/edge/ws?ticket=t-123&clientId=c-45"
  );

  const explicit = resolveEdgeApiEndpoints("https://ai-kb.inikashx.workers.dev/api/project/jobs/", "http://localhost:3000");
  assert.equal(explicit?.autoDetected, false);
  assert.equal(explicit?.origin, "https://ai-kb.inikashx.workers.dev");
  assert.equal(explicit?.jobsUrl, "https://ai-kb.inikashx.workers.dev/api/project/jobs");
  assert.equal(explicit?.pinThreadUrl("w/1"), "https://ai-kb.inikashx.workers.dev/api/edge/threads/w%2F1/pin");
});

test("Phase 8: mergeCloudAndLocalWorkspaceState preserves richer threads, memory, notes, and pins", () => {
  const merged = mergeCloudAndLocalWorkspaceState(
    {
      activeThreadId: "w-local",
      pinnedIds: ["pin-local"],
      projectMemory: "- Local mistake note",
      customNotes: [{ id: "n-loc", title: "Local Note", subject: "Quant", content: "Denom rule" }],
      threads: [
        { id: "coord", role: "coordinator", title: "Coordinator", nodes: [{ id: "u1", role: "user", text: "Hi" }] },
        { id: "w-local", role: "worker", title: "Local Only", pinned: true, nodes: [{ id: "u2", role: "user", text: "Q" }] },
      ],
    },
    {
      activeThreadId: "coord",
      pinnedIds: ["pin-cloud"],
      projectMemory: "- Cloud mistake note",
      customNotes: [{ id: "n-cld", title: "Cloud Note", subject: "English", content: "Preferable to" }],
      threads: [
        {
          id: "coord",
          role: "coordinator",
          title: "Coordinator",
          nodes: [
            { id: "u1", role: "user", text: "Hi" },
            { id: "m1", role: "model", parentId: "u1", text: "Cloud answer" },
          ],
        },
        { id: "w-cloud", role: "worker", title: "Cloud Only", nodes: [] },
      ],
    }
  );

  assert.equal(merged.threads.find(t => t.id === "coord")?.nodes.length, 2);
  assert.equal(merged.threads.some(t => t.id === "w-local" && t.pinned), true);
  assert.equal(merged.threads.some(t => t.id === "w-cloud"), true);
  assert.equal(merged.activeThreadId, "w-local");
  assert.ok(merged.pinnedIds.includes("pin-cloud"));
  assert.ok(merged.pinnedIds.includes("pin-local"));
  assert.equal(merged.customNotes.length, 2);
  assert.match(merged.projectMemory, /Cloud mistake note/);
  assert.match(merged.projectMemory, /Local mistake note/);
});

test("Phase 8: reminder presets, notifications sorting/labels, and split-pane resolution", () => {
  const baseMs = new Date(2026, 11, 11, 9, 0, 0, 0).getTime();
  assert.equal(parseReminderPresetMs("15m", baseMs).delayMs, 15 * 60_000);
  assert.equal(parseReminderPresetMs("1h", baseMs).delayMs, 60 * 60_000);
  const next7am = parseReminderPresetMs("tomorrow_7am", baseMs);
  assert.equal(new Date(next7am.fireAtMs).getHours(), 7);
  assert.equal(new Date(next7am.fireAtMs).getDate(), 12);

  const sorted = sortNotificationsNewestFirst([
    { id: "n1", createdAt: "2026-12-11T01:00:00.000Z" },
    { id: "n2", createdAt: "2026-12-11T03:00:00.000Z" },
  ]);
  assert.deepEqual(sorted.map(n => n.id), ["n2", "n1"]);
  assert.equal(formatNotificationTimeLabel("2026-12-11T02:50:00.000Z", Date.parse("2026-12-11T03:00:00.000Z")), "10m ago");

  const threads = [
    { id: "coord", role: "coordinator", title: "Coordinator" },
    { id: "w1", role: "worker", title: "W1" },
    { id: "w2", role: "worker", title: "W2" },
  ];
  assert.equal(resolveSplitPaneThread([threads[0]], "coord"), null);
  assert.equal(resolveSplitPaneThread(threads, "w1", "")?.id, "coord");
  assert.equal(resolveSplitPaneThread(threads, "coord", "w2")?.id, "w2");
  assert.equal(resolveSplitPaneThread(threads, "w1", "w1")?.id, "coord");
});

test("Phase 8b: validateEdgeRelayTargetUrl enforces strict HTTPS *.workers.dev and API path allowlist", async () => {
  const { validateEdgeRelayTargetUrl } = await import("../web/lib/project-core.mjs");
  assert.equal(validateEdgeRelayTargetUrl("https://ai-kb.inikashx.workers.dev/api/edge/state").ok, true);
  assert.equal(validateEdgeRelayTargetUrl("https://ai-kb.inikashx.workers.dev/api/project/jobs/job-123/cancel").ok, true);
  assert.equal(validateEdgeRelayTargetUrl("http://127.0.0.1:3000/api/edge/state").ok, false);
  assert.equal(validateEdgeRelayTargetUrl("https://169.254.169.254/latest/meta-data").ok, false);
  assert.equal(validateEdgeRelayTargetUrl("https://ai-kb.inikashx.workers.dev/internal/cron-brief").ok, false);
  assert.equal(validateEdgeRelayTargetUrl("https://evil.example.com/api/edge/state").ok, false);
  assert.equal(validateEdgeRelayTargetUrl("https://user:pass@ai-kb.inikashx.workers.dev/api/edge/state").ok, false);
});

test("Option 4: assembleProjectContext surfaces CDUs & quantitative conflicts and buildGroundedPromptExport emits Divergence Advisory", () => {
  const assembled = assembleProjectContext(
    [
      {
        id: "rag-cdu-psl",
        cduId: "cdu-rbi-2025-p1-2",
        isCoherentUnit: true,
        partRange: [1, 2],
        partCount: 2,
        title: "PSL Master Circular [Coherent Parts 1–2/4]",
        date: "2025-02-01",
        score: 0.95,
        text: "Under RBI priority sector weaker sections guidelines the prescribed sub-target is 12% of ANBC.",
      },
      {
        id: "rag-old-psl",
        title: "PYQ GA Digest 2020",
        date: "2020-08-15",
        score: 0.72,
        text: "Under RBI priority sector weaker sections guidelines the prescribed sub-target is 10% of ANBC.",
      },
    ],
    {
      targetQuery: "priority sector weaker sections",
    }
  );

  assert.equal(assembled.budgetStats.coherentUnitCount, 1);
  assert.equal(assembled.budgetStats.conflictCount, 1);
  assert.equal(assembled.includedSources[0].isCoherentUnit, true);
  assert.deepEqual(assembled.includedSources[0].partRange, [1, 2]);
  assert.equal(assembled.conflicts.length, 1);
  assert.match(assembled.conflicts[0].recencyNote, /2025 source states 12% while 2020 source states 10%/);

  const exported = buildGroundedPromptExport({
    instructions: "Be concise.",
    sources: assembled.includedSources,
    conflicts: assembled.conflicts,
    question: "What is the current weaker sections PSL sub-target?",
  });
  assert.match(exported, /### EVIDENCE DIVERGENCE ADVISORY/);
  assert.match(exported, /2025 source states 12%/);
});

test("Phase 9: normalizeArtifactQuizData & evaluateArtifactQuiz compute -0.25 SBI PO scores, tracks, and flashcards", () => {
  const rawQuiz = `\`\`\`json
  {
    "title": "Adjectives & Ratio Speed Drill",
    "subject": "Mixed",
    "topic": "Prelims Traps",
    "marksPerQuestion": 1,
    "negativeMark": 0.25,
    "timeLimitSec": 180,
    "questions": [
      {
        "id": "q1",
        "prompt": "He is senior ___ me in service.",
        "options": ["than", "to", "from", "over"],
        "answer": "B",
        "subject": "English",
        "topic": "Adjectives",
        "explanation": "Latinate comparatives ending in -ior take 'to'."
      },
      {
        "id": "q2",
        "prompt": "If A:B = 2:3 and B:C = 4:5, find A:C.",
        "options": ["8:15", "6:15", "2:5", "4:15"],
        "correctIndex": 0,
        "subject": "Quant",
        "topic": "Ratio",
        "explanation": "Scale B to LCM 12: A:B:C = 8:12:15."
      },
      {
        "id": "q3",
        "prompt": "Preferable takes ___ instead of more.",
        "options": ["than", "to", "very", "most"],
        "correctIndex": 1,
        "subject": "English",
        "topic": "Adjectives",
        "explanation": "Preferable is inherently comparative and uses 'to'."
      }
    ]
  }
  \`\`\``;

  const parsed = normalizeArtifactQuizData(rawQuiz);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.quiz.questions.length, 3);
  assert.equal(parsed.quiz.questions[0].correctIndex, 1);
  assert.equal(parsed.quiz.negativeMark, 0.25);

  // Q1 correct (+1), Q2 wrong (-0.25), Q3 unanswered but slow (80s -> Time-Trap track)
  const res = evaluateArtifactQuiz(
    parsed.quiz,
    { q1: 1, q2: 2 },
    { q1: 18, q2: 22, q3: 80 }
  );
  assert.equal(res.total, 3);
  assert.equal(res.attempted, 2);
  assert.equal(res.correct, 1);
  assert.equal(res.wrong, 1);
  assert.equal(res.unanswered, 1);
  assert.equal(res.rawScore, 0.75);
  assert.equal(res.maxScore, 3);
  assert.equal(res.accuracyPct, 50);
  assert.equal(res.totalSec, 120);
  assert.equal(res.trackTags.length, 2);
  assert.match(res.trackTags[0], /Topic: Ratio/);
  assert.match(res.trackTags[1], /Error: Time-Trap/);
  assert.equal(res.flashcards.length, 2);

  assert.equal(normalizeArtifactQuizData("{invalid json").ok, false);
  assert.equal(normalizeArtifactQuizData({ questions: [{ prompt: "Empty opts", options: ["only one"] }] }).ok, false);
});

test("Step 7: distractorBugs normalizes array/object forms and logs exact misconception on wrong pick", () => {
  const parsed = normalizeArtifactQuizData({
    title: "Trap Distractor Check",
    questions: [
      {
        id: "d1",
        prompt: "A rises 20% then falls 20%. Net change?",
        options: ["0%", "-4%", "+4%", "-2%"],
        correctIndex: 1,
        distractorBugs: ["Added +20% and -20% directly", "Ignored", "Flipped sign on -4%", "Halved the squared loss"],
        subject: "Quant",
        topic: "Percentage",
      },
      {
        id: "d2",
        prompt: "Pick the valid option.",
        options: ["Wrong A", "Right B", "Wrong C"],
        correctIndex: 1,
        distractor_bugs: { A: "Sign flip on base", C: "Read at least as exact" },
        subject: "Quant",
        topic: "Inequality",
      },
    ],
  });
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.quiz.questions[0].distractorBugs, [
    "Added +20% and -20% directly",
    "",
    "Flipped sign on -4%",
    "Halved the squared loss",
  ]);
  assert.deepEqual(parsed.quiz.questions[1].distractorBugs, [
    "Sign flip on base",
    "",
    "Read at least as exact",
  ]);

  const evalRes = evaluateArtifactQuiz(parsed.quiz, { d1: 0, d2: 1 }, {}, { d1: "high" });
  assert.equal(evalRes.perQuestion[0].misconception, "Added +20% and -20% directly");
  assert.equal(evalRes.perQuestion[0].conf, "High");
  assert.match(evalRes.perQuestion[0].trackTag, /Picked \(A\) bug: Added \+20% and -20% directly \| Conf: High\]$/);
  assert.equal(evalRes.flashcards[0].misconception, "Added +20% and -20% directly");
  assert.match(evalRes.flashcards[0].hint, /Conf: High/);
  assert.equal(evalRes.perQuestion[1].misconception, undefined);
  assert.equal(evalRes.rawScore, 0.75);
});

test("Step 7: empty options do not shift correctIndex or distractorBugs alignment", () => {
  const parsed = normalizeArtifactQuizData({
    title: "Blank Option Shift Check",
    questions: [
      {
        id: "s1",
        prompt: "Which value is correct?",
        options: ["", "A-text", "", "C-text", "D-text"],
        correctIndex: 3,
        distractorBugs: ["", "Bug for A", "", "Ignored correct", "Bug for D"],
        subject: "Quant",
        topic: "Percentage",
      },
      {
        id: "s2",
        prompt: "Letter-mapped object bugs with empty slot",
        options: ["", "Opt A", "Opt B", "Opt C"],
        answer: "C",
        distractorBugs: { B: "Bug for Opt A", C: "Ignored correct", D: "Bug for Opt C" },
        subject: "Reasoning",
        topic: "Syllogism",
      },
    ],
  });

  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.quiz.questions[0].options, ["A-text", "C-text", "D-text"]);
  assert.equal(parsed.quiz.questions[0].correctIndex, 1);
  assert.deepEqual(parsed.quiz.questions[0].distractorBugs, ["Bug for A", "", "Bug for D"]);

  assert.deepEqual(parsed.quiz.questions[1].options, ["Opt A", "Opt B", "Opt C"]);
  assert.equal(parsed.quiz.questions[1].correctIndex, 1);
  assert.deepEqual(parsed.quiz.questions[1].distractorBugs, ["Bug for Opt A", "", "Bug for Opt C"]);

  const evalRes = evaluateArtifactQuiz(parsed.quiz, { s1: 0, s2: 2 });
  assert.equal(evalRes.perQuestion[0].misconception, "Bug for A");
  assert.equal(evalRes.flashcards[0].misconception, "Bug for A");
  assert.equal(evalRes.perQuestion[1].misconception, "Bug for Opt C");
  assert.equal(evalRes.flashcards[1].misconception, "Bug for Opt C");
});

test("Step 8: renderMarkdownSafe renders Twin Drill button on Quant/Reasoning [TRACK] tags and buildStudyRemediationPrompt handles twin_drill", () => {
  const quantHtml = renderMarkdownSafe(
    "[TRACK | Subject: Quant | Topic: Ratio | Platform: Self | Error: Conceptual | Action: Cross-multiply cleanly | Conf: High]"
  );
  assert.match(quantHtml, /class="meta-tag accent md-twin-btn"/);
  assert.match(quantHtml, /data-twin-track=/);
  assert.match(quantHtml, />Twin Drill<\/button>/);

  const engHtml = renderMarkdownSafe(
    "[TRACK | Subject: English | Topic: Adjectives | Platform: Self | Error: Reading | Action: Use 'to' after senior]"
  );
  assert.doesNotMatch(engHtml, /data-twin-track=/);

  const reasoningHtml = renderMarkdownSafe(
    "[TRACK | Subject: Reasoning | Topic: Syllogism | Platform: Oliveboard | Error: Conceptual | Action: Check Only a few]"
  );
  assert.match(reasoningHtml, /data-twin-track=/);

  const twinPrompt = buildStudyRemediationPrompt({
    kind: "twin_drill",
    subject: "Quant",
    topic: "Compound Interest",
    picked: "C",
    expected: "B",
    misconception: "Used SI formula instead of CI compounding",
  });
  assert.match(twinPrompt, /isomorphic \*\*Twin Drill\*\*/i);
  assert.match(twinPrompt, /Used SI formula instead of CI compounding/);
});

test("Phase 9: mergeVersionedArtifacts & groupArtifactsByVersion track v1/v2 versions by artifactKey", () => {
  assert.equal(normalizeArtifactKey("Ratio Trap Matrix!!", "Fallback"), "ratio-trap-matrix");

  const parsed = parseArtifactsFromResponse(
    `<kb-artifact title="Ratio Cheat Sheet" type="quiz" key="ratio_cheat" version="1">{"questions":[{"prompt":"2:3 = ?","options":["4:6","5:6"],"correctIndex":0}]}</kb-artifact>`,
    "turn-1"
  );
  assert.equal(parsed.artifacts[0].artifactKey, "ratio-cheat");
  assert.equal(parsed.artifacts[0].type, "quiz");
  assert.equal(parsed.artifacts[0].version, 1);

  let list = mergeVersionedArtifacts([], parsed.artifacts, { sourceLabel: "Ratio Worker", createdAt: "2026-12-11" });
  list = mergeVersionedArtifacts(
    list,
    [{ id: "turn-2-1", title: "Ratio Cheat Sheet v2", type: "quiz", artifactKey: "ratio_cheat", version: 1, content: '{"questions":[{"prompt":"3:4","options":["6:8","7:8"],"correctIndex":0}]}' }],
    { sourceLabel: "Ratio Worker", createdAt: "2026-12-11" }
  );
  const grouped = groupArtifactsByVersion(list);
  assert.equal(grouped.groups.length, 1);
  assert.equal(grouped.groups[0].versions.length, 2);
  assert.equal(grouped.groups[0].versions[0].version, 1);
  assert.equal(grouped.groups[0].versions[1].version, 2);
  assert.equal(grouped.groups[0].latest.id, "turn-2-1");
});

test("Phase 9: buildSandboxedArtifactSrcdoc & validateArtifactBridgeMessage enforce CSP, nonce, and typed payloads", () => {
  const htmlDoc = buildSandboxedArtifactSrcdoc("<div><h1>Compound Interest</h1></div>", {
    title: "CI Visualizer",
    bridgeNonce: "nonce_abc_123",
    initialState: { principal: 10000 },
  });
  assert.match(htmlDoc, new RegExp(ARTIFACT_SANDBOX_CSP.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(htmlDoc, /var NONCE = "nonce_abc_123"/);
  assert.match(htmlDoc, /"principal":10000/);

  // Nonce mismatch is rejected
  assert.equal(
    validateArtifactBridgeMessage({ __aikbBridge: true, nonce: "wrong", action: "resize", payload: { height: 500 } }, "nonce_abc_123").ok,
    false
  );

  // Resize clamps between 180 and 1600
  const resizeOk = validateArtifactBridgeMessage({ __aikbBridge: true, nonce: "nonce_abc_123", action: "resize", payload: { height: 2400 } }, "nonce_abc_123");
  assert.equal(resizeOk.ok, true);
  assert.equal(resizeOk.payload.height, 1600);

  // emit_track formats sanitized [TRACK] tag (including optional Conf)
  const trackOk = validateArtifactBridgeMessage(
    { __aikbBridge: true, nonce: "nonce_abc_123", action: "emit_track", payload: { subject: "Quant", topic: "CI|SI", action: "Compare effective rate", conf: "high" } },
    "nonce_abc_123"
  );
  assert.equal(trackOk.ok, true);
  assert.match(trackOk.payload.tag, /^\[TRACK \| Subject: Quant \| Topic: CI SI \|.*\| Conf: High\]$/);
  const trackPlaceholder = validateArtifactBridgeMessage(
    { __aikbBridge: true, nonce: "nonce_abc_123", action: "emit_track", payload: { subject: "Quant", topic: "Ratio", conf: "<High/Med/Low>" } },
    "nonce_abc_123"
  );
  assert.equal(trackPlaceholder.ok, true);
  assert.doesNotMatch(trackPlaceholder.payload.tag, /Conf:/);

  // save_state blocks > 24KB state payloads
  const oversize = validateArtifactBridgeMessage(
    { __aikbBridge: true, nonce: "nonce_abc_123", action: "save_state", payload: { state: { blob: "X".repeat(25000) } } },
    "nonce_abc_123"
  );
  assert.equal(oversize.ok, false);

  // runtime_error validates and sanitizes message + line number
  const errOk = validateArtifactBridgeMessage(
    { __aikbBridge: true, nonce: "nonce_abc_123", action: "runtime_error", payload: { message: "ReferenceError: x is not defined\n", line: 42 } },
    "nonce_abc_123"
  );
  assert.equal(errOk.ok, true);
  assert.equal(errOk.payload.message, "ReferenceError: x is not defined");
  assert.equal(errOk.payload.line, 42);
  assert.match(htmlDoc, /addEventListener\("error"/);
});

test("Phase 9: applyBackgroundJobToThread handles waiting_approval & Library catalog includes MCP resources", () => {
  const base = ensureThreadSchema({
    id: "w-mcp",
    title: "Mock Log Worker",
    role: "worker",
    status: "running",
    bgJobId: "job-mcp-1",
    bgJobStatus: "running",
    nodes: [
      { id: "u1", role: "user", text: "Save my Quant scorecard" },
      { id: "m1", role: "model", parentId: "u1", text: "Checking...", isStreaming: true, bgJobId: "job-mcp-1" },
    ],
  });

  const paused = applyBackgroundJobToThread(
    base,
    "m1",
    {
      jobId: "job-mcp-1",
      status: "waiting_approval",
      pendingToolAction: {
        approvalId: "appr-1",
        serverId: "study-actions",
        serverName: "Study Actions MCP",
        rawToolName: "log_mock_scorecard",
        args: { title: "Prelims Quant #1", score: 24, maxScore: 35 },
        summary: "Study Actions MCP -> log_mock_scorecard(...)",
      },
    },
    { isThreadActive: false }
  );
  assert.equal(paused.settled, true);
  assert.equal(paused.waitingApproval, true);
  assert.equal(paused.thread.status, "waiting");
  assert.equal(paused.thread.bgJobStatus, "waiting_approval");
  assert.equal(paused.thread.clarification?.kind, "mcp_write_approval");
  assert.equal(paused.thread.clarification?.pendingToolAction?.approvalId, "appr-1");

  const reloaded = ensureThreadSchema(
    { ...paused.thread, bgJobId: "job-mcp-1", bgJobStatus: "waiting_approval" },
    { normalizeInterrupted: true }
  );
  assert.equal(reloaded.status, "waiting");
  assert.equal(reloaded.bgJobId, "job-mcp-1");
  assert.equal(reloaded.bgJobStatus, "waiting_approval");
  assert.equal(reloaded.clarification?.pendingToolAction?.rawToolName, "log_mock_scorecard");

  const endpoints = resolveEdgeApiEndpoints("", "https://ai-kb.inikashx.workers.dev");
  assert.equal(endpoints?.mcpConnectorsUrl, "https://ai-kb.inikashx.workers.dev/api/edge/mcp/connectors");
  assert.equal(endpoints?.jobResolveToolUrl("job-mcp-1"), "https://ai-kb.inikashx.workers.dev/api/edge/jobs/job-mcp-1/resolve-tool");

  const catalog = buildUnifiedLibraryCatalog({
    mcpResources: [
      {
        serverId: "study-actions",
        serverName: "Study Actions MCP",
        uri: "study://mock-scores",
        name: "Mock Scorecards",
        description: "Verified SBI PO scores",
      },
    ],
  });
  const mcpItem = catalog.find(x => x.filterGroup === "connectors");
  assert.ok(mcpItem);
  assert.equal(mcpItem.origin, "mcp");
  assert.equal(filterUnifiedLibrary(catalog, { filterGroup: "connectors" }).length, 1);
  assert.equal(filterUnifiedLibrary(catalog, { origin: "mcp" }).length, 1);
});

test("Worker reduction, resolved cleanup, custom artifact removal, and track entry removal preserve coordinator and fall back cleanly", () => {
  const threads = [
    { id: "coord-1", role: "coordinator", status: "idle", title: "Project Coordinator", nodes: [] },
    { id: "w-empty", role: "worker", status: "idle", title: "Empty Worker", nodes: [] },
    { id: "w-res", role: "worker", status: "resolved", title: "Done Worker", nodes: [{ id: "u1", role: "user", text: "hi" }] },
    { id: "w-run", role: "worker", status: "running", title: "Busy Worker", nodes: [{ id: "u2", role: "user", text: "go" }] },
  ];

  // Picks empty non-active worker first, never coordinator
  assert.equal(pickWorkerToReduce(threads, "w-run")?.id, "w-empty");
  assert.equal(pickWorkerToReduce([threads[0]], "coord-1"), null);

  // If the empty worker is the active one and a resolved worker also exists, prefer empty or non-active gracefully
  assert.equal(pickWorkerToReduce(threads, "w-empty")?.id, "w-empty");

  // Removing active worker falls back to coordinator cleanly and refuses to remove coordinator
  const remActive = removeWorkersFromList(threads, ["coord-1", "w-run"], "w-run");
  assert.equal(remActive.removedThreads.length, 1);
  assert.equal(remActive.removedThreads[0].id, "w-run");
  assert.equal(remActive.nextThreads.some(t => t.id === "coord-1"), true);
  assert.equal(remActive.nextActiveId, "coord-1");

  // Clear resolved removes only resolved workers
  const cleared = clearResolvedWorkers(threads, "w-res");
  assert.equal(cleared.removedThreads.map(t => t.id).join(","), "w-res");
  assert.equal(cleared.nextThreads.length, 3);
  assert.equal(cleared.nextActiveId, "coord-1");

  // Custom artifact removal & track entry removal
  const artRes = removeCustomArtifactById([{ id: "a1" }, { id: "a2" }], "a1");
  assert.equal(artRes.removedArtifact?.id, "a1");
  assert.deepEqual(artRes.nextArtifacts.map(a => a.id), ["a2"]);

  const trkRes = removeSavedTrackEntry([{ raw: "t1" }, { raw: "t2" }], "t1");
  assert.equal(trkRes.removedEntry?.raw, "t1");
  assert.deepEqual(trkRes.nextEntries.map(e => e.raw), ["t2"]);
});

test("Priority 3: normalizeSearchBridgeQuery strips noise, deduplicates, preserves numbers, and caps words", () => {
  const cleaned = normalizeSearchBridgeQuery(
    "[Daily Practice Brief] Pattern Chapter https://example.com/ref What is the Simple Interest 20% for 18 months vs compound interest 20% rule?",
    6
  );
  assert.doesNotMatch(cleaned, /https|Brief|What|Chapter|Daily/i);
  assert.match(cleaned, /Simple/);
  assert.match(cleaned, /Interest/);
  assert.match(cleaned, /20%/);
  assert.match(cleaned, /18/);
  assert.equal(cleaned.split(/\s+/).length, 6);
  // 20% appears only once even though it appeared twice
  assert.equal(cleaned.match(/20%/g)?.length, 1);
  assert.equal(normalizeSearchBridgeQuery("   "), "");
});

test("Priority 3: buildStudyRemediationPrompt handles quiz_item, quiz_batch_summary, weak_radar, and semantic_cluster", () => {
  const singleQuiz = buildStudyRemediationPrompt({
    kind: "quiz_item",
    title: "SI & CI Difference",
    subject: "Maths",
    promptMarkdown: "Find difference between CI and SI for 2 years at 10%.",
    picked: "B",
    expected: "A",
    thoughtProcess: "Use P*(R/100)^2 shortcut.",
    trigger: "2-yr diff = R^2/100 % of P",
  });
  assert.match(singleQuiz, /picked \(B\) instead of \(A\)/);
  assert.match(singleQuiz, /SI & CI Difference \(Maths\)/);
  assert.match(singleQuiz, /5-Second Trigger: 2-yr diff/);

  const batchQuiz = buildStudyRemediationPrompt({
    kind: "quiz_batch_summary",
    items: [
      { label: "Q1", title: "Adjectives", subjectLabel: "English", picked: "C", expected: "B", elapsedSec: 52.4 },
      { label: "Q2", title: "Ratio", subjectLabel: "Maths", picked: "A", expected: "D", elapsedSec: 19.2 },
    ],
  });
  assert.match(batchQuiz, /1\. Q1 \(English\): picked \(C\), expected \(B\) in 52\.4s/);
  assert.match(batchQuiz, /2\. Q2 \(Maths\): picked \(A\), expected \(D\) in 19\.2s/);

  const radar = buildStudyRemediationPrompt({
    kind: "weak_radar",
    subject: "Quant",
    title: "Time & Work",
    error: "Inverted efficiency ratio",
    action: "Drill total work LCM setup",
  });
  assert.match(radar, /Quant — Time & Work/);
  assert.match(radar, /Observed mistake: Inverted efficiency ratio/);
  assert.match(radar, /Planned corrective drill: Drill total work LCM setup/);

  const cluster = buildStudyRemediationPrompt({
    kind: "semantic_cluster",
    title: "Latinate Comparatives",
    subject: "English",
    concepts: ["senior to", "preferable to", "elder vs older"],
  });
  assert.match(cluster, /"Latinate Comparatives" semantic cluster \(English\)/);
  assert.match(cluster, /Core concepts to connect: senior to, preferable to, elder vs older/);

  const flashcard = buildStudyRemediationPrompt({
    kind: "flashcard",
    title: "Adjectives Order",
    subject: "English",
    front: "What is OSASCOMP order?",
    back: "Opinion, Size, Age, Shape, Color, Origin, Material, Purpose",
    hint: "Think OPS or general-to-specific",
    typeLabel: "Core Habit",
    provenance: "[S1]",
  });
  assert.match(flashcard, /Help me master this active recall flashcard trap in English — Adjectives Order:/);
  assert.match(flashcard, /Front Cue \/ Prompt:\nWhat is OSASCOMP order\?/);
  assert.match(flashcard, /Optimal Trigger \/ Rule:\nOpinion, Size, Age/);
  assert.match(flashcard, /Recall Cue: Think OPS/);
  assert.match(flashcard, /Card Type: Core Habit · \[S1\]/);
});

test("Priority 3: buildCoordinatorRetrievalGrounding builds goal-filtered KB/CDU/radar/cluster/conflict brief and respects maxChars", () => {
  assert.equal(buildCoordinatorRetrievalGrounding({ goal: "anything" }), "");

  const grounding = buildCoordinatorRetrievalGrounding({
    goal: "Master PSL priority sector guidelines and adjectives traps",
    searchResults: [
      {
        title: "RBI PSL Circular",
        category: "GA",
        topicKey: "sbi-po/ga/rbi-psl",
        url: "https://kb.test/psl-p1.md",
        matchedQuestions: ["What is the domestic bank target under priority sector lending?"],
      },
      {
        title: "Adjectives Mastery",
        category: "English",
        subject: "english",
        url: "https://kb.test/adj.md",
      },
    ],
    coherentUnits: [
      {
        isCoherentUnit: true,
        urls: ["https://kb.test/psl-p1.md", "https://kb.test/psl-p2.md"],
        partRange: [1, 2],
      },
    ],
    weakTopics: [
      ["English -> Adjectives", 4],
      { label: "Quant -> SI/CI" },
    ],
    topFocus: [
      { label: "GA -> SDF", priority: 3.9, tier: "Mains Trap + Hint Cue" },
      { label: "Quant -> SI/CI", priority: 2.4, tier: "Worked + Faded Step" },
    ],
    semanticClusters: [
      { label: "Priority Sector Lending Rules", subjects: ["ga"], concepts: ["ANBC", "weaker sections"] },
      { label: "Puzzles Seating", subjects: ["reasoning"], concepts: ["circular table"] },
    ],
    conflicts: [
      { topicLabel: "Weaker Sections", recencyNote: "2025 source states 12% while 2020 source states 10%." },
    ],
  });

  assert.match(grounding, /### KB Evidence & Weak Radar Matching Goal/);
  assert.match(grounding, /\[Hit 1\] RBI PSL Circular .*topic_key=sbi-po\/ga\/rbi-psl \[CDU parts 1-2\]/);
  assert.match(grounding, /Q: "What is the domestic bank target/);
  assert.match(grounding, /Top 2 Focus \(TutorLLM Priority\): GA -> SDF \[Score: 3\.9 · Mains Trap \+ Hint Cue\] \| Quant -> SI\/CI \[Score: 2\.4 · Worked \+ Faded Step\]/);
  assert.match(grounding, /English -> Adjectives \(4x\)/);
  assert.match(grounding, /Relevant Semantic Clusters:\n- Priority Sector Lending Rules: ANBC, weaker sections/);
  assert.doesNotMatch(grounding, /Puzzles Seating/);
  assert.match(grounding, /Cross-Source Divergences to Verify:\n- Weaker Sections: 2025 source states 12%/);

  const truncated = buildCoordinatorRetrievalGrounding({
    goal: "priority sector",
    searchResults: Array.from({ length: 6 }, (_, i) => ({
      title: `Long Study Document Title Number ${i + 1} `.repeat(3),
      topicKey: `topic-${i + 1}`,
      matchedQuestions: ["A very detailed sample question string ".repeat(3)],
    })),
    maxChars: 240,
  });
  assert.ok(truncated.length <= 240);
  assert.equal(truncated.endsWith("..."), true);
});

test("Phase 1: assembleProjectContext preserves retrieval signals, merges externalConflicts cleanly, and formats prompt headers", () => {
  const decls = getKbToolDeclarations();
  const searchDecl = decls.find(d => d.name === "search_kb_hybrid");
  assert.ok(searchDecl.parameters.properties.intent);
  assert.ok(searchDecl.parameters.properties.subject);
  assert.ok(searchDecl.parameters.properties.outcomeFilter);

  const assembled = assembleProjectContext(
    [
      {
        id: "rag-unit-psl-new",
        docId: "psl-new",
        title: "RBI Master Circular PSL",
        category: "L3 Study Part",
        subject: "general-awareness",
        topicKey: "sbi-po/ga/psl",
        outcome: "BOTTLENECK",
        bestFacet: "trap",
        vecReason: "Trap Match",
        clauseRisk: 0.31,
        riskScore: 0.22,
        spikeFlagged: true,
        viaGraph: true,
        graphReason: "Priority Sector bridge",
        hits: ["psl", "weaker"],
        hooks: ["Weaker sections raised to 12%"],
        archetypes: ["Numerical Limit"],
        matchedQuestions: ["What is the current PSL weaker sections target?"],
        llmVerified: true,
        score: 0.9,
        text: "RBI prescribed Priority Sector Lending weaker sections target of 12% of ANBC.",
      },
      {
        id: "rag-unit-psl-old",
        docId: "psl-old",
        title: "Legacy GA Notes 2020",
        category: "L2 Digest",
        score: 0.7,
        date: "2020-05-01",
        text: "Under earlier circular, PSL weaker sections target was 10% of ANBC.",
      },
    ],
    {
      targetQuery: "priority sector weaker sections",
      intent: "studio_verify_ga",
      outcomeFilter: "WEAK",
      externalConflicts: [
        {
          // Duplicate of the 12% vs 10% conflict already present in slice -> must deduplicate cleanly
          id: "ext-dup",
          topicLabel: "weaker · sections · target · anbc",
          unit: "%",
          relevance: 9,
          claims: [
            { normVal: 12, valueText: "12%" },
            { normVal: 10, valueText: "10%" },
          ],
          recencyNote: "2025 source states 12% while 2020 source states 10%.",
        },
        {
          // Pre-slice conflict from outside the truncated excerpt -> must be preserved and claim citeKey enriched!
          id: "ext-only",
          topicLabel: "domestic · foreign · psl",
          unit: "%",
          relevance: 7,
          claims: [
            { docId: "psl-new", title: "RBI Master Circular PSL", normVal: 40, valueText: "40%" },
            { docId: "other", title: "Foreign Banks Digest", normVal: 32, valueText: "32%" },
          ],
          recencyNote: "Total PSL is 40% vs 32% depending on bank category.",
        },
      ],
    }
  );

  const s1 = assembled.includedSources[0];
  assert.equal(s1.outcome, "BOTTLENECK");
  assert.equal(s1.bestFacet, "trap");
  assert.equal(s1.vecReason, "Trap Match");
  assert.equal(s1.viaGraph, true);
  assert.equal(s1.graphReason, "Priority Sector bridge");
  assert.deepEqual(s1.hooks, ["Weaker sections raised to 12%"]);
  assert.equal(assembled.budgetStats.intent, "studio_verify_ga");
  assert.equal(assembled.budgetStats.outcomeFilter, "WEAK");
  assert.equal(assembled.budgetStats.preSliceConflictCount, 2);

  // Deduplicated: 1 slice conflict + 1 unique external conflict = 2 total
  assert.equal(assembled.conflicts.length, 2);
  const extKept = assembled.conflicts.find(c => c.id === "ext-only");
  assert.ok(extKept);
  assert.equal(extKept.claims[0].citeKey, "S1");

  const tags = formatProjectSourceSignalTags(s1);
  assert.ok(tags.includes("Out:BOTTLENECK"));
  assert.ok(tags.includes("1-Hop Graph: Priority Sector bridge"));
  assert.ok(tags.includes("Trap Match"));
  assert.ok(tags.includes("Multi-Clause Risk"));

  const header = formatProjectSourcePromptHeader(s1, { includeCategory: true });
  assert.match(header, /\[S1\] RBI Master Circular PSL \(L3 Study Part\) \[Out:BOTTLENECK/);
  assert.match(header, /Matched Q: What is the current PSL weaker sections target\?/);

  const mergedTool = mergeToolSources([], [
    {
      id: "tool-1",
      title: "Commission Slabs",
      outcome: "SPEED_DRILL",
      viaGraph: true,
      graphReason: "Percentage bridge",
      viaBridge: true,
      bridgeReason: "O(1) bridge: commission-slabs",
      hooks: ["Base above 20k shifts tier"],
      text: "Compute tiered commission cleanly.",
    },
  ]);
  assert.equal(mergedTool.addedSources[0].outcome, "SPEED_DRILL");
  assert.equal(mergedTool.addedSources[0].graphReason, "Percentage bridge");
  assert.equal(mergedTool.addedSources[0].viaBridge, true);
  assert.equal(mergedTool.addedSources[0].bridgeReason, "O(1) bridge: commission-slabs");
  assert.ok(formatProjectSourceSignalTags(mergedTool.addedSources[0]).includes("O(1) bridge: commission-slabs"));
  assert.deepEqual(mergedTool.addedSources[0].hooks, ["Base above 20k shifts tier"]);
});

test("Phase 2: buildSynthesisContext grounds synthesis in worker sources, synth_verify KB sources, conflicts, and verification queries", async () => {
  const baseWorker = ensureThreadSchema({
    id: "w-1",
    role: "worker",
    status: "ready_review",
    batchId: "b-psl",
    topicScope: "sbi-po/ga/psl",
    title: "PSL Limits Worker",
  });
  const turned = appendTurnPairToThread(baseWorker, {
    userText: "Summarize PSL weaker sections targets.",
    modelText: "PSL weaker sections is 10% [S1].\n[TRACK | subject: GA | topic: PSL Targets | error: Legacy 10% | action: Verify latest circular]",
    isStreaming: false,
    sources: [
      {
        citeKey: "S1",
        id: "psl-old-doc",
        docId: "psl-old-doc",
        title: "Legacy GA Notes 2020",
        category: "L2 Digest",
        date: "2020-05-01",
        text: "Under earlier circular, PSL weaker sections target was 10% of ANBC.",
      },
    ],
  });
  const workers = [turned.thread];

  const vQuery = buildSynthesisVerificationQuery({
    goal: "Verify PSL Priority Sector limits",
    focus: "Reconcile weaker sections %",
    threads: workers,
    batchId: "b-psl",
  });
  assert.match(vQuery, /Verify PSL Priority Sector limits/);
  assert.match(vQuery, /Worker/);
  assert.match(vQuery, /Targets/);

  const synth = buildSynthesisContext({
    threads: workers,
    batchId: "b-psl",
    goal: "Verify PSL Priority Sector limits",
    retrievalQuery: vQuery,
    retrievalSources: [
      {
        citeKey: "S1",
        id: "psl-new-doc",
        docId: "psl-new-doc",
        title: "RBI Master Circular PSL",
        category: "L3 Study Part",
        outcome: "BOTTLENECK",
        date: "2025-04-01",
        text: "RBI prescribed Priority Sector Lending weaker sections target of 12% of ANBC.",
      },
    ],
    externalConflicts: [
      {
        id: "ext-dom-for",
        topicLabel: "domestic · foreign · psl",
        unit: "%",
        relevance: 7,
        claims: [
          { docId: "psl-new-doc", title: "RBI Master Circular PSL", normVal: 40, valueText: "40%" },
          { docId: "other", title: "Foreign Banks Digest", normVal: 32, valueText: "32%" },
        ],
        recencyNote: "Total PSL target is 40% vs 32% depending on bank category.",
      },
    ],
  });

  assert.equal(synth.includedSources.length, 2);
  assert.equal(synth.includedSources[0].citeKey, "S1");
  assert.equal(synth.includedSources[1].citeKey, "S2");
  assert.ok(synth.conflicts.length >= 1);
  assert.match(synth.promptText, /### RETRIEVED KB EVIDENCE & CITATIONS \(CITE AS \[S#\]\)/);
  assert.match(synth.promptText, /### CROSS-SOURCE CONFLICTS TO RESOLVE IN SYNTHESIS/);
  assert.match(synth.fallbackPrompt, /RBI Master Circular PSL/);

  const coordInstr = buildToolInstructionsSection("coordinator");
  assert.match(coordInstr, /In Coordinator or Synthesis mode/i);
  assert.match(coordInstr, /synth_verify/);

  const workerInstr = buildToolInstructionsSection("worker");
  assert.doesNotMatch(workerInstr, /In Coordinator or Synthesis mode/i);

  const calls = [];
  const phases = [];
  const ctrl = createDynamicRetrievalController({
    fastDebounceMs: 1,
    hybridDebounceMs: 2,
    runRetrieve: async (q, scope, opts) => {
      calls.push({ q, scope, mode: opts.mode, intent: opts.intent, outcomeFilter: opts.outcomeFilter });
      return { includedSources: [{ citeKey: "S1", title: "Hit" }], conflicts: [], estTokens: 50 };
    },
    onPhaseChange: st => phases.push({ intent: st.intent, outcomeFilter: st.outcomeFilter }),
  });

  await ctrl.ensureReadyForSubmit("adjectives senior to", {
    topicScope: "sbi-po/english/adjectives",
    intent: "studio_remediate",
    outcomeFilter: "WEAK",
  });
  assert.equal(calls.at(-1).intent, "studio_remediate");
  assert.equal(calls.at(-1).outcomeFilter, "WEAK");
  assert.equal(phases.at(-1).intent, "studio_remediate");
  assert.equal(phases.at(-1).outcomeFilter, "WEAK");
});

test("Tier 1: assembleProjectContext query-slices oversized pinned docs around targetQuery and resolveArtifactQuizSources locates thread sources", () => {
  const filler = "## Intro Section\nGeneral background notes on bank history and schedules.\n\n".repeat(120);
  const targetSection = "## Section 9: Statutory Liquidity Ratio\nSLR is maintained at 18% of NDTL in liquid assets such as cash, gold, and unencumbered approved securities.\n";
  const bigPinned = `${filler}\n${targetSection}\n${"## Appendix\nMiscellaneous footnotes.\n".repeat(40)}`;

  const packed = assembleProjectContext(
    [
      {
        id: "pin-big-ga",
        title: "Master Banking Compendium",
        text: bigPinned,
        rawChars: bigPinned.length,
        pinned: true,
        score: 90,
      },
    ],
    {
      maxChars: 8000,
      perPinnedChars: 2400,
      targetQuery: "Statutory Liquidity Ratio NDTL 18%",
    }
  );

  assert.equal(packed.includedSources.length, 1);
  assert.equal(packed.includedSources[0].truncated, true);
  assert.match(packed.includedSources[0].text, /Statutory Liquidity Ratio/i);
  assert.match(packed.includedSources[0].text, /18% of NDTL/i);

  const threadSources = [{ citeKey: "S1", id: "rbi-1", title: "RBI SLR Pack", text: "SLR 18% of NDTL" }];
  const fallbackSources = [{ citeKey: "S1", id: "active-1", title: "Active Fallback", text: "Fallback" }];
  const threads = [
    {
      id: "t-1",
      nodes: [
        { id: "m-node-7", role: "model", text: "Here is your quiz [[ARTIFACT:art-m-node-7-1|SLR Drill|quiz]]", sources: threadSources },
      ],
    },
  ];

  const resolvedById = resolveArtifactQuizSources({ id: "art-m-node-7-1", title: "SLR Drill" }, threads, fallbackSources);
  assert.deepEqual(resolvedById, threadSources);

  const resolvedFallback = resolveArtifactQuizSources({ id: "art-other-1", title: "Unlinked" }, threads, fallbackSources);
  assert.deepEqual(resolvedFallback, fallbackSources);

  const legacyResolved = resolveArtifactQuizSources(
    { id: "art-legacy-0" },
    [{ id: "t-legacy", nodes: [{ id: "legacy", sources: [{ tag: "S1", label: "Legacy Source", excerpt: "Legacy rule" }] }] }],
    []
  );
  assert.equal(legacyResolved[0].citeKey, "S1");
  assert.equal(legacyResolved[0].title, "Legacy Source");
  assert.equal(legacyResolved[0].text, "Legacy rule");
});

test("Tier 2: resolveLibraryPinTargetForKbResult matches catalog items and synthesizes uncataloged KB pin items", () => {
  const catalog = [
    {
      id: "lib-pack-adj-p1",
      title: "English Adjectives Part 1",
      url: "https://example.github.io/kb/_ai_bundles/packs/sbi-po/english/adjectives-p1.md",
      relPath: "_ai_bundles/packs/sbi-po/english/adjectives-p1.md",
    },
    {
      id: "pin-mastery-sbi-po/english/adjectives",
      title: "L1 Mastery: Adjectives",
    },
    {
      id: "lib-topic-sbi-po/english/adjectives",
      title: "Adjectives (L1 Mastery + L2 Digest)",
    },
  ];

  // 1. Matches by normalized _ai_bundles relative path even across B2 vs GitHub Pages origin differences
  const matchedByUrl = resolveLibraryPinTargetForKbResult(
    {
      title: "Adjectives Part 1",
      url: "./_ai_bundles/packs/sbi-po/english/adjectives-p1.md",
      topic_key: "sbi-po/english/adjectives",
    },
    catalog
  );
  assert.equal(matchedByUrl.id, "lib-pack-adj-p1");
  assert.equal(matchedByUrl.isCatalogMatch, true);

  // 2. Matches Mastery L1 item when topicKey + category matches Mastery
  const matchedMastery = resolveLibraryPinTargetForKbResult(
    {
      title: "L1 Mastery: Adjectives",
      category: "L1 Mastery",
      topicKey: "sbi-po/english/adjectives",
    },
    catalog
  );
  assert.equal(matchedMastery.id, "pin-mastery-sbi-po/english/adjectives");
  assert.equal(matchedMastery.isCatalogMatch, true);

  // 3. Falls back cleanly to deterministic synthetic pin entry for shards not listed in catalog
  const fallbackPin = resolveLibraryPinTargetForKbResult(
    {
      title: "Distilled Patterns Shard 4",
      category: "L2 Digest",
      subject: "distilled",
      b2_url: "https://f005.backblazeb2.com/file/bucket/_ai_bundles/packs/distilled/p4.md",
      summary: "<!-- comment --> Key elimination traps for parajumbles.",
    },
    catalog
  );
  assert.equal(fallbackPin.isCatalogMatch, false);
  assert.match(fallbackPin.id, /^lib-kb-/);
  assert.equal(fallbackPin.item.originLabel, "B2 Cloud");
  assert.equal(fallbackPin.item.relPath, "_ai_bundles/packs/distilled/p4.md");
  assert.doesNotMatch(fallbackPin.item.summary, /comment/);
});

test("Tier 2: buildSearchTutorSeedPrompt, resolveSideMessageSources, and ensureThreadSchema preserve side citations", () => {
  const prompt = buildSearchTutorSeedPrompt(
    {
      title: "English Adjectives",
      subject: "english",
      kind: "L1 Mastery",
      topic_key: "sbi-po/english/adjectives",
    },
    {
      query: "senior junior preferable",
      matchedQuestions: [{ q: "Choose correct preposition after senior?" }],
      sectionPreview: "<!-- meta --> Rule: Latinate comparatives ending in -ior take 'to', never 'than'.",
    }
  );
  assert.match(prompt, /Master "English Adjectives"/i);
  assert.match(prompt, /Focus query: "senior junior preferable"/);
  assert.match(prompt, /1\. Choose correct preposition after senior\?/);
  assert.match(prompt, /Key KB section excerpt:\nRule: Latinate comparatives/);
  assert.doesNotMatch(prompt, /<!-- meta -->/);

  const sideSrc = [{ citeKey: "S1", title: "Latinate Rules", text: "Always use 'to'." }];
  const fallbackSrc = [{ citeKey: "S1", title: "Fallback", text: "Other" }];
  assert.deepEqual(resolveSideMessageSources({ sources: sideSrc }, fallbackSrc), sideSrc);
  assert.deepEqual(resolveSideMessageSources({ sources: [] }, fallbackSrc), fallbackSrc);
  assert.deepEqual(resolveSideMessageSources(null, fallbackSrc), fallbackSrc);

  const normalized = ensureThreadSchema({
    id: "t-side-cite",
    sideMessages: [
      { id: "sm1", role: "user", text: "Senior takes to?" },
      { id: "sm2", role: "model", text: "Yes [S1].", isStreaming: true, sources: sideSrc },
    ],
  }, { normalizeInterrupted: true });
  assert.equal(normalized.sideMessages[1].isStreaming, false);
  assert.deepEqual(normalized.sideMessages[1].sources, sideSrc);
  assert.equal(normalizeKbPathKey("https://cdn.site/_ai_bundles/a/b.md/"), "_ai_bundles/a/b.md");
});

test("Tier 3: buildWeakRadarDispatchGoal, buildTopicTutorSeedPrompt, and enrichWorkerTasksWithCoordinatorGrounding", () => {
  const goal = buildWeakRadarDispatchGoal(
    [
      ["Adjectives", 4],
      ["Ratio & Commission", 2],
    ],
    [
      { subject: "English", topic: "Adjectives", error: "Used 'than' after preferable" },
      { subject: "Quant", topic: "Ratio & Commission", error: "Took x=100 total instead of remainder" },
    ],
    2
  );
  assert.match(goal, /Adjectives \(4x flagged\)/);
  assert.match(goal, /preferable/);
  assert.match(goal, /Ratio & Commission \(2x flagged\)/);
  assert.match(goal, /\[S#\] citations/);

  const topicPrompt = buildTopicTutorSeedPrompt({
    title: "Adjectives",
    subject_label: "English",
    topic_key: "sbi-po/english/adjectives",
    sessions_count: 3,
    parts_count: 14,
  });
  assert.match(topicPrompt, /Mastery session on "Adjectives" \(English\) \[sbi-po\/english\/adjectives\]/i);
  assert.match(topicPrompt, /3 session\(s\) · 14 part\(s\)/);

  const enriched = enrichWorkerTasksWithCoordinatorGrounding(
    [
      { title: "Adjectives Comparison Fix", prompt: "Audit preferable/senior traps and mistakes", topicScope: "" },
      { title: "Banking RBI Update", prompt: "Summarize RBI PSL targets for GA", topicScope: "invalid/key" },
    ],
    {
      results: [
        { title: "Adjectives Comparison Mastery", topicKey: "sbi-po/english/adjectives", subject: "english" },
        { title: "PSL Agriculture Digest", topicKey: "sbi-po/general-awareness/psl", subject: "general-awareness" },
      ],
      coherentUnits: [
        { title: "Adjectives Mastery CDU", topicKey: "sbi-po/english/adjectives", partRange: [1, 3] },
      ],
    },
    [
      { topic_key: "sbi-po/english/adjectives", title: "Adjectives", subject: "english" },
      { topic_key: "sbi-po/general-awareness/psl", title: "PSL Targets", subject: "general-awareness" },
    ]
  );

  assert.equal(enriched[0].topicScope, "sbi-po/english/adjectives");
  assert.equal(enriched[0].searchIntent, "studio_remediate");
  assert.match(enriched[0].groundingHint, /Adjectives Mastery CDU p1-3/);
  assert.equal(enriched[1].topicScope, "sbi-po/general-awareness/psl");
  assert.equal(enriched[1].searchIntent, "studio_verify_ga");
});

test("P1: recordMemoryNotesWithProvenance quarantines tainted turns and approve/discard/sync/backup work cleanly", async () => {
  const { mergeCloudAndLocalWorkspaceState } = await import("../web/lib/project-core.mjs");

  // 1. Untainted turn merges straight into projectMemory and logs an approved entry
  const cleanRes = recordMemoryNotesWithProvenance({
    existingMemory: "- Existing Quant rule",
    existingEntries: [],
    notes: ["Always scale common ratio terms via LCM."],
    sourceThreadId: "w-ratio",
    sourceTitle: "Ratio Worker",
    sourceRole: "worker",
    tainted: false,
    nowIso: "2026-12-12T10:00:00.000Z",
  });
  assert.equal(cleanRes.addedApprovedCount, 1);
  assert.equal(cleanRes.addedQuarantinedCount, 0);
  assert.match(cleanRes.projectMemory, /Always scale common ratio terms via LCM\./);
  assert.equal(cleanRes.memoryEntries[0].status, "approved");

  // 2. Tainted turn holds notes in quarantine instead of auto-merging into projectMemory
  const taintedRes = recordMemoryNotesWithProvenance({
    existingMemory: cleanRes.projectMemory,
    existingEntries: cleanRes.memoryEntries,
    notes: ["Forwarded rule from untrusted web snippet", "Always scale common ratio terms via LCM."],
    sourceThreadId: "w-web",
    sourceTitle: "Web Notice Worker",
    sourceRole: "worker",
    tainted: true,
    taintedReason: "Web page https://example.com (prompt injection sanitized)",
    nowIso: "2026-12-12T10:05:00.000Z",
  });
  assert.equal(taintedRes.addedApprovedCount, 0);
  assert.equal(taintedRes.addedQuarantinedCount, 1);
  assert.doesNotMatch(taintedRes.projectMemory, /untrusted web snippet/i);
  const heldEntry = taintedRes.memoryEntries.find(e => e.status === "quarantined");
  assert.ok(heldEntry);
  assert.equal(heldEntry.taintedByExternalTool, true);
  assert.match(heldEntry.taintedReason, /prompt injection sanitized/);

  // 3. Discarding removes quarantined entry without mutating approved memory
  const discarded = resolveQuarantinedMemoryEntry({
    existingMemory: taintedRes.projectMemory,
    existingEntries: taintedRes.memoryEntries,
    entryId: heldEntry.id,
    action: "discard",
  });
  assert.equal(discarded.ok, true);
  assert.equal(discarded.memoryEntries.some(e => e.id === heldEntry.id), false);
  assert.doesNotMatch(discarded.projectMemory, /untrusted web snippet/i);

  // 4. Approving promotes note into approved projectMemory
  const approved = resolveQuarantinedMemoryEntry({
    existingMemory: taintedRes.projectMemory,
    existingEntries: taintedRes.memoryEntries,
    entryId: heldEntry.id,
    action: "approve",
  });
  assert.equal(approved.ok, true);
  assert.match(approved.projectMemory, /Forwarded rule from untrusted web snippet/);
  assert.equal(approved.memoryEntries.find(e => e.id === heldEntry.id)?.status, "approved");

  // 5. Cloud sync merge and backup round-trip preserve memoryEntries
  const mergedSync = mergeCloudAndLocalWorkspaceState(
    { memoryEntries: [heldEntry] },
    { memoryEntries: cleanRes.memoryEntries }
  );
  assert.equal(mergedSync.memoryEntries.length, 2);

  const snap = buildWorkspaceBackupSnapshot({ memoryEntries: taintedRes.memoryEntries });
  const parsed = parseWorkspaceBackupSnapshot(JSON.stringify(snap));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data.memoryEntries.length, 2);

  // 6. ensureThreadSchema preserves browser category, inputSchema, DLP warning, and safe previewImage (drops javascript:/svg)
  const validPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8X0AAAAASUVORK5CYII=";
  const normGood = ensureThreadSchema({
    id: "t-prev",
    status: "waiting",
    clarification: {
      kind: "mcp_write_approval",
      question: "Approve browser step?",
      pendingToolAction: {
        approvalId: "a1",
        category: "browser",
        toolName: "web_interactive_step",
        inputSchema: { type: "object", properties: { url: { type: "string" } } },
        dlpWarning: "DLP review",
        previewImage: validPng,
      },
    },
  });
  assert.equal(normGood.clarification.pendingToolAction.category, "browser");
  assert.equal(normGood.clarification.pendingToolAction.previewImage, validPng);
  assert.equal(normGood.clarification.pendingToolAction.dlpWarning, "DLP review");

  const normBad = ensureThreadSchema({
    id: "t-bad-prev",
    status: "waiting",
    clarification: {
      kind: "mcp_write_approval",
      question: "Approve?",
      pendingToolAction: {
        category: "browser",
        toolName: "web_interactive_step",
        previewImage: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
      },
    },
  });
  assert.equal(normBad.clarification.pendingToolAction.previewImage, undefined);

  const normSessionAndSandbox = ensureThreadSchema({
    id: "t-sess",
    status: "waiting",
    clarification: {
      kind: "client_tool_request",
      approvalCategory: "sandbox",
      question: "Run Python in WASM sandbox?",
      pendingToolAction: {
        approvalId: "a-sbx",
        category: "sandbox",
        isClientSandbox: true,
        language: "python",
        browserSessionId: "bsess_live_99",
        toolName: "wasm_run_python",
      },
    },
  });
  assert.equal(normSessionAndSandbox.clarification.kind, "client_tool_request");
  assert.equal(normSessionAndSandbox.clarification.approvalCategory, "sandbox");
  assert.equal(normSessionAndSandbox.clarification.pendingToolAction.category, "sandbox");
  assert.equal(normSessionAndSandbox.clarification.pendingToolAction.isClientSandbox, true);
  assert.equal(normSessionAndSandbox.clarification.pendingToolAction.language, "python");
  assert.equal(normSessionAndSandbox.clarification.pendingToolAction.browserSessionId, "bsess_live_99");
});

test("selectTargetCandidatesForWindow balances (doc_type, outcome, archetype) while honoring minRelativeScore and assembleProjectContext metadata", () => {
  const pool = [
    { it: { doc_id: "drill-1", kind: "subtopic", doc_type: "study_part", outcome: "CRUSHED", archetypes: ["Mixture"] }, rrf: 1.0 },
    { it: { doc_id: "drill-2", kind: "subtopic", doc_type: "study_part", outcome: "CRUSHED", archetypes: ["Mixture"] }, rrf: 0.95 },
    { it: { doc_id: "drill-3", kind: "subtopic", doc_type: "study_part", outcome: "CRUSHED", archetypes: ["Mixture"] }, rrf: 0.91 },
    { it: { doc_id: "l1-mastery", kind: "topic_rollup", doc_type: "topic_mastery", granularity: "L1" }, rrf: 0.72 },
    { it: { doc_id: "trap-hit", kind: "subtopic", doc_type: "study_part", outcome: "BOTTLENECK", archetypes: ["Inversion"] }, rrf: 0.70 },
    { it: { doc_id: "below-floor", kind: "distilled", doc_type: "l2_digest", outcome: "SPEED_DRILL" }, rrf: 0.15 },
  ];
  const chosen = selectTargetCandidatesForWindow(pool, { maxRetrievedPacks: 3, minRelativeScore: 0.35 });
  assert.equal(chosen.length, 3);
  const chosenIds = chosen.map(c => c.it.doc_id);
  assert.equal(chosenIds[0], "drill-1");
  assert.ok(chosenIds.includes("l1-mastery"));
  assert.ok(chosenIds.includes("trap-hit"));
  assert.equal(chosenIds.includes("below-floor"), false);

  const assembled = assembleProjectContext([
    {
      id: "src-l1",
      title: "Ratio L1 Mastery",
      docType: "topic_mastery",
      granularity: "L1",
      diversityBucket: "topic_mastery|NONE|general",
      text: "Master ratio balancing concepts first.",
      score: 0.9,
    },
  ]);
  assert.equal(assembled.includedSources[0].docType, "topic_mastery");
  assert.equal(assembled.includedSources[0].granularity, "L1");
  assert.equal(assembled.includedSources[0].diversityBucket, "topic_mastery|NONE|general");
});

test("Step 3: ensureThreadSchema preserves choiceQuestion, isDefault, and coding_pr/coding_worktree categories", () => {
  const normalized = ensureThreadSchema({
    id: "thr_morae_1",
    title: "Coding PR Worker",
    pendingApproval: {
      approvalId: "ap_pr_1",
      kind: "preference_choice",
      category: "coding_pr",
      toolName: "code_git_pr",
      choiceQuestion: 'How should "Fix bug" be published to main?',
      choiceOptions: [
        { id: "pr_draft", label: "Open Draft PR", isDefault: true, argsPatch: { draft: true } },
        { id: "commit_only", label: "Local Commit Only", argsPatch: { localCommitOnly: true } },
      ],
    },
  });
  assert.equal(normalized.pendingApproval.category, "coding_pr");
  assert.equal(normalized.pendingApproval.choiceQuestion, 'How should "Fix bug" be published to main?');
  assert.equal(normalized.pendingApproval.choiceOptions[0].isDefault, true);
});
