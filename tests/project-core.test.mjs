import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  cleanMentorProfileInstructions,
  assembleProjectContext,
  parseArtifactsFromResponse,
  parseMemoryNotesFromResponse,
  mergeProjectMemory,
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
} from "../web/lib/project-core.mjs";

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

