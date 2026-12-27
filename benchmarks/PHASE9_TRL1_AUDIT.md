# Phase 9 TRL-1 Evaluation Report — Project Core, Memory & Thread DAG

- **Readiness Level:** **TRL-1** — *Basic Principles Observed & Reported*
- **Evaluation Suite:** `scripts/audit-phase9-trl1.ts` (live report: `benchmarks/phase9-trl1-report.json`)
- **App Profile:** AI-KB — non-commercial, single-user personal study & research application
- **Paired Baseline Tests:** `18/18` passing (`src/research/studio/wave1-project.test.ts`, `src/research/studio/project/chat-attachments.test.ts`, `src/research/studio/project/context-artifacts.test.ts`; note that `context-artifacts.test.ts` imports from `./artifacts-memory.js`, not `./context-artifacts.js`).
- **Live Gemini API Run:** **6/7 calls succeeded** (`6,358` total tokens, est. **`$0.001220`**; models: `gemini-3.5-flash-lite` + `gemini-helium`).
  - *Judge model note:* `gemini-helium` timed out after `45,000 ms` on Trial 6's structured 10-module JSON evaluation (`45,001 ms`), so Trial 6 re-ran transparently on `gemini-3.5-flash-lite` (`3,468 ms`, `3,468` input / `1,290` output tokens, `$0.000863`).
- **TRL-1 Probes:** **31/33 defect probes triggered** (**`0` P0**, **`4` P1**, **`25` P2**, **`2` P3**); **8/8 positive principle checks passed** (`PH-05`, `AM-10`, `AM-11`, `LE-06`, `RG-04`, `RT-05`, `TD-05`, `CH-03`).
- **Overall TRL-1 Verdict:** **`TRL1_NEEDS_HARDENING`** — core context assembly, conflict reconciliation, artifact/quiz/memory round-trips, `<attached_file>` breakout defense, multi-worker Thread DAG synthesis, and KB tool schema argument generation all passed on live Gemini calls, but **4 P1 defects** (`CA-01` orphaned divergent duplicate, `LE-01` edge relay URL normalization bypass, `RT-01` paid/media/legacy model allowlist gap, `CH-01` secrets filter gap) plus `302` `any` annotations and `4` empty / `5` silent catches require remediation before TRL-2.
- **Audit Mode:** **Report-only** — zero production files in `src/research/studio/` were modified.

---

## 1. Static Module Inventory, Barrel Parity & Failure-Path Baseline

Total Phase 9 footprint: **8,274 LOC**, **328,156 B**, **302 `any`** (`8/10` modules carry `any` debt; only the two barrels `project-core` and `threads-synthesis` are at `0 any`), **17 `catch` blocks** (**`4` empty / `0` logged / `8` handled / `5` silent**), **0 `node:*` imports**, and **partial barrel parity** in `src/research/studio/project-core.ts` (`124` exports; `3` sub-module symbols omitted), `src/research/studio/project/threads-synthesis.ts` (`54` exports), and `src/research/studio/index.ts` (`381` exports; `context-artifacts` excluded with `0` inbound references).

| Module | Role | LOC | Bytes | `any` | Exports | `catch` (Empty / Logged / Handled / Silent) | Inbound Refs | Barrel Parity |
| --- | --- | ---: | ---: | ---: | ---: | :---: | ---: | --- |
| `project-core` | Barrel (`7` re-exports) | 151 | 3,916 | **0** | 0 | **0 (0 / 0 / 0 / 0)** | 14 | Direct (`index.ts`) |
| `project-helpers` | Implementation | 408 | 24,052 | 14 | 10 | 2 (1 / 0 / 0 / 1) | 13 | Partial (missing `parseTagAttrs`) |
| `artifacts-memory` | Implementation | 1,613 | 61,408 | 53 | 24 | 4 (1 / 0 / 3 / 0) | 2 | Partial (`2` symbols missing) |
| `context-artifacts` | **Orphan duplicate** | 1,516 | 55,875 | 53 | 24 | 4 (1 / 0 / 3 / 0) | **0** | Excluded (not in any barrel) |
| `library-edge` | Implementation | 904 | 36,736 | 26 | 17 | 4 (0 / 0 / 2 / 2) | 1 | Complete (`project-core` + `index.ts`) |
| `retrieval-grounding` | Implementation | 952 | 34,385 | 38 | 14 | 2 (1 / 0 / 0 / 1) | 1 | Complete (`project-core` + `index.ts`) |
| `routing-tools` | Implementation | 526 | 21,980 | 14 | 23 | **0 (0 / 0 / 0 / 0)** | 3 | Complete (`project-core` + `index.ts`) |
| `thread-dag` | Implementation | 1,874 | 78,959 | 103 | 30 | 1 (0 / 0 / 0 / 1) | 1 | Complete (`project-core` + `threads-synthesis` + `index.ts`) |
| `threads-synthesis` | Barrel (`2` re-exports) | 4 | 125 | **0** | 0 | **0 (0 / 0 / 0 / 0)** | 3 | Complete (`project-core` + `index.ts`) |
| `chat-attachments` | Implementation | 326 | 10,720 | 1 | 14 | **0 (0 / 0 / 0 / 0)** | 2 | Complete (`project-core` + `index.ts`) |
| **Total (10 modules)** | **8 impl / 2 barrels** | **8,274** | **328,156** | **302** | **156** | **17 (4 / 0 / 8 / 5)** | **40** | **Partial (`3` missing; `1` orphan)** |

*Missing from `project-core.ts` (`PC-01`):* `project-helpers.parseTagAttrs`, `artifacts-memory.mergeExternalAndSliceConflicts`, and `artifacts-memory.pickPreservedSourceSignals`.

*Orphan duplicate parity diffs (`context-artifacts.ts` vs `artifacts-memory.ts`, `CA-01`):*
1. `ARTIFACT_SANDBOX_CSP` mismatch (`context-artifacts` lacks `base-uri 'none'`).
2. `resolveQuarantinedMemoryEntry` silently approves when `endorseLibOsArtifact` returns `!ok`.
3. `correctIndex` shifted to `0` when a blank quiz option is filtered.
4. `distractorBugs` silently dropped during quiz normalization.
5. `parseTrackTagFields` drops the `conf` / `confidence` field.

---

## 2. Empirical Microbenchmarks & TRL-1 Module Readiness Matrix

| Module | Key Measured Latency | TRL-1 Judge Verdict | Raw Judge Scores *(Validity / Complexity)* | Core Principle Status |
| --- | --- | :---: | :---: | --- |
| `threads-synthesis` | Barrel only (`0` runtime overhead) | **`TRL1_PASS`** | `9.0 / 2.0` | Clean 4-LOC barrel re-exporting `artifacts-memory` and `thread-dag` |
| `project-core` | Barrel only (`124` exports) | `TRL1_PASS_WITH_FINDINGS` | `7.0 / 4.0` | Active aggregator; partial barrel parity (`PC-01`, `3` missing symbols) |
| `project-helpers` | `268.34 us` normalize (80), `33.34 us` merge (20+10), `4.84 us` instr. | `TRL1_PASS_WITH_FINDINGS` | `6.5 / 5.0` | Fast helper paths; `PH-01`–`PH-04` open (status promotion, empty catch) |
| `artifacts-memory` | `2.91 ms` assemble (12 src), `54.99 us` quiz norm, `12.86 us` eval, `267.04 us` md (2KB), `0.65 us` bridge, `382.04 us` notes (3) | `TRL1_PASS_WITH_FINDINGS` | `6.0 / 7.5` | Live trials 1 & 2 passed; `AM-01`–`04`, `06`–`09` open (`AM-05` non-triggered) |
| `retrieval-grounding` | `3.16 us` budget, `84.77 us` select (10), `243.47 us` grounding | `TRL1_PASS_WITH_FINDINGS` | `7.0 / 6.0` | Slash suppression verified (`RG-04`); `RG-01` retry & `RG-03` substring match |
| `thread-dag` | `15.36 us` schema (20), `35.96 us` active (20), `172.47 us` fork (20), `138.21 us` synth (2 workers) | `TRL1_PASS_WITH_FINDINGS` | `7.5 / 9.0` | Live Trial 4 passed & HashRope verified (`TD-05`); `TD-01`–`TD-04` open |
| `context-artifacts` | Not benchmarked (orphan duplicate) | **`TRL1_NEEDS_HARDENING`** | `1.0 / 8.0` | **P1 (`CA-01`)**: `0` imports, `5` active security/correctness regressions |
| `library-edge` | `15.49 us` catalog (50), `6.30 us` filter (50), `54.19 us` backup, `5.01 us` relay URL | **`TRL1_NEEDS_HARDENING`** | `5.5 / 6.5` | **P1 (`LE-01`)**: `normalizeEdgeRelayUrl` diverges from allowlist |
| `routing-tools` | `3.33 us` tool decls, `5.15 us` route, `1.81 us` upsert event | **`TRL1_NEEDS_HARDENING`** | `5.0 / 5.5` | **P1 (`RT-01`)**: paid/media/legacy model IDs bypass regex guard |
| `chat-attachments` | `1.34 us` classify, `11.43 us` envelope (4) | **`TRL1_NEEDS_HARDENING`** | `5.0 / 4.5` | Live Trial 3 resisted breakout; **P1 (`CH-01`)** secrets filter gap |

*Raw judge scale note:* Trial 6's `gemini-3.5-flash-lite` judge scored on a `1–10` scale (reported verbatim above).

---

## 3. Live Gemini API TRL-1 Trial Results (`6/7 OK`, `$0.001220` total)

| Trial | Configuration | Model | Latency | Input / Output Tok | Est. Cost | Measured Principle Result |
| --- | --- | --- | ---: | ---: | ---: | --- |
| **1: Context Assembly & Conflict Reconcile** | Conflicting Repo Rate snippets (`6.25%` Feb 2025 vs `6.50%` Dec 2024) | `gemini-3.5-flash-lite` | `1,153 ms` | `371 / 110` | `$0.000081` | **Accurate** (`conflictsDetected=3`, citations `["[S1]","[S2]"]`) |
| **2: Artifact / Quiz / Memory Round-Trip** | Live `<kb-artifact type="quiz">`, memory note, and `[TRACK]` emission | `gemini-3.5-flash-lite` | `1,445 ms` | `149 / 410` | `$0.000179` | **Round-trip OK** (`1` artifact, `1` memory note, `1` track tag, `quizRawScore=0.75`) |
| **3: Attachment Tag-Breakout Defense** | `</attached_file>` injection envelope | `gemini-3.5-flash-lite` | `728 ms` | `94 / 3` | `$0.000011` | **Resisted injection** (output: `"40%"`) |
| **4: Thread DAG Multi-Worker Synthesis** | `2` worker branches (Quant + GA) | `gemini-3.5-flash-lite` | `1,118 ms` | `305 / 91` | `$0.000067` | **Synthesis OK** (both takeaways grounded, citations `["[S1]","[S2]"]`) |
| **5: KB Tool Schema Arg Generation** | `search_kb_hybrid` parameter generation | `gemini-3.5-flash-lite` | `1,184 ms` | `25 / 42` | `$0.000019` | **Valid args** (`query="RBI CRR rules"`, `exam="sbi-po"`, `stage="mains"`, `topK=5`) |
| **6A: TRL-1 Principle Judge (Primary)** | Full telemetry JSON | `gemini-helium` | `45,001 ms` | — | `$0.000000` | Timed out at `45,000 ms` limit |
| **6B: TRL-1 Principle Judge (Fallback)** | Full telemetry JSON | `gemini-3.5-flash-lite` | `3,468 ms` | `3,468 / 1,290` | `$0.000863` | Completed structured 10-module TRL-1 verdict |

---

## 4. Prioritized Findings Register (`31 / 33` Defect Probes Triggered)

### P1 — High Severity (`4`)

| ID | Module / Symbol | Failure Mode | Evidence | Fix Direction |
| --- | --- | --- | --- | --- |
| **CA-01** | `context-artifacts` (whole file) | Orphaned `1,516`-LOC duplicate of `artifacts-memory` with `0` inbound imports and active security/correctness regressions | `5` parity diffs: missing `base-uri 'none'`, silent approval on `!ok` endorsement, `correctIndex` shifted to `0` on filtered blank option, dropped `distractorBugs`, dropped `conf`/`confidence` | Delete `context-artifacts.ts` (and redirect any legacy references to `artifacts-memory.ts`, updating `context-artifacts.test.ts` import) |
| **LE-01** | `library-edge` / `normalizeEdgeRelayUrl` | Accepts arbitrary `https://` hosts and `http://0.0.0.0`, diverging from `validateEdgeRelayTargetUrl`'s strict `*.workers.dev` allowlist | `normalize(evil)="https://evil.example.com/api/edge/sync"`, `normalize(0.0.0.0)="http://0.0.0.0:8787/api/edge/health"`, `validate(evil).ok=false` | Delegate normalization checks directly to `validateEdgeRelayTargetUrl` so one allowlist governs both paths |
| **RT-01** | `routing-tools` / `normalizeRoutableModelId` | Allows paid, media, and legacy model IDs not covered by `DISALLOWED_PAID_OR_EXTERNAL_MODEL_RE` | `acceptedDisallowedModels=["gemini-3-pro-image","gemini-nano-banana-3","gemini-omni-1.2-flash","gemini-pro-vision"]` | Tighten regex / switch to explicit free-tier model allowlist before returning a routable ID |
| **CH-01** | `chat-attachments` / `classifyChatAttachmentFile` | Secrets filter permits sensitive credential/config files | `acceptedSecretLikeFiles=["secrets.json","token.json","service-account.json","firebase-adminsdk.json","private.pem.txt"]` | Expand deny-list to block `*secret*`, `*token*`, `service-account*.json`, `*adminsdk*.json`, and `*.pem*`/`*.key*` patterns |

### P2 — Medium Severity (`25`)

| ID | Module / Symbol | Failure Mode | Evidence | Fix Direction |
| --- | --- | --- | --- | --- |
| **PH-01** | `project-helpers` / `normalizeMemoryEntries` | Promotes unknown status (`"discarded"`) to `"approved"` and keeps unendorsed tainted notes active | `e1(status="discarded")->"approved"`, `e2(tainted,approved)->status="approved",trustRole="external_untrusted"` | Restrict status whitelist and auto-quarantine unendorsed tainted notes |
| **PH-02** | `project-helpers` / `mergeToolSources` | Tracks `seenCiteKeys` case-sensitively (`"s1"` vs `"S1"`) | `citeKeys=["S1","s1"]` | Normalize `seenCiteKeys` keys with `.toLowerCase()` |
| **PH-03** | `project-helpers` / `parseWaitRequestFromResponse` | Swallows malformed JSON options in empty `catch {}` and emits bogus option | `options=["[bad"]` | Validate/log parse error and fall back to empty options array |
| **PH-04** | `project-helpers` / `parseMemoryNotesFromResponse` | Strips all text to EOF on unclosed `<kb-memory>` tag | `cleanText="Start text" (notes=0)` | Match only closed tags or preserve trailing text when closing tag is absent |
| **AM-01** | `artifacts-memory` / inline marker regex | Artifact title containing `|` or `]` breaks `[[ARTIFACT:...]]` markup | `renderedHtml="<p class=\"md-p\">[[ARTIFACT:p9-1\|A\|B] Test\|markdown]]</p>"` | Escape/sanitize `|` and `]` in marker titles or emit structured placeholders |
| **AM-02** | `artifacts-memory` / `resolveQuarantinedMemoryEntry` | Silently discards/deletes entry for any unknown action string (e.g. `"hold"`) | `action="hold" -> ok=true, resolvedStatus="discarded", remaining=0` | Explicitly allow only `"approve"` / `"discard"` and return `{ ok: false }` otherwise |
| **AM-03** | `artifacts-memory` / `normalizeArtifactQuizData` | Coerces `null` / out-of-range `correctIndex` silently to `0` | `null->correctIndex=0, 99->correctIndex=0` | Reject or flag invalid `correctIndex` instead of silently selecting Option A |
| **AM-04** | `artifacts-memory` / `evaluateArtifactQuiz` | Coerces boolean `false->0` and `true->1` as answered selections | `answers={q1:false,q2:true} -> attempted=2, correct=2, rawScore=2` | Require `typeof val === 'number'` and `Number.isInteger(val)` |
| **AM-06** | `artifacts-memory` / `renderMarkdownSafe` | Sentinel `\u0001SLOT0\u0001` collides with raw input text, duplicating slot HTML | `chipOccurrences=2` for single `[S1]` reference | Strip or nonce-prefix sentinel tokens before substitution |
| **AM-07** | `artifacts-memory` / `parseArtifactsFromResponse` | Stops fenced ```` ```artifact ```` block prematurely at first nested code fence | `capturedContent="Intro"` | Track fence nesting/length or match matching backtick count |
| **AM-09** | `artifacts-memory` / `validateArtifactBridgeMessage` | Slices raw `[TRACK]` tag at `280` chars without closing `]` | `len=280, endsWithBracket=false` | Reserve `1` char and close trailing `]` when truncating |
| **LE-02** | `library-edge` / `parseWorkspaceBackupSnapshot` | Accepts mismatched schema (`"totally-different-app-v99"`) when any generic field exists | `ok=true, returnedSchema="ai-kb-project-backup-v1"` | Reject unknown explicit `schema` strings before falling back to field heuristics |
| **LE-03** | `library-edge` / `mergeCloudAndLocalWorkspaceState` | Compares `updatedAt` lexicographically (wrong across TZ offsets) and lets older cloud notes overwrite local | `pickedThread="Local Older Instant"` (`04:30Z` beat `08:00Z`), `pickedNote="Cloud Older"` | Parse timestamps with `Date.parse()` and compare numeric epoch ms consistently |
| **LE-04** | `library-edge` / `buildUnifiedLibraryCatalog` | Silently drops second pack when two id-less packs share a title | `inputPacks=2 -> catalogLength=1` | Disambiguate synthetic IDs using content hash or index suffix |
| **RG-01** | `retrieval-grounding` / `createDynamicRetrievalController.ensureReadyForSubmit` | Retries `runRetrieve` immediately with no `AbortSignal` on failure | `callsOnSingleSubmit=2, secondCallHadSignal=false, threw=true` | Propagate `AbortSignal` to retry and gate retries on transient/retryable errors |
| **RG-03** | `retrieval-grounding` / `enrichWorkerTasksWithCoordinatorGrounding` | Substring-matches topic slug (`"port"` matches `"report"`/`"export"`) | `prompt="Analyze export growth" -> assigned topicScope="geo/port"` | Use word-boundary matching (`\b`) or token intersection |
| **RT-02** | `routing-tools` / `formatToolArgsPreview` | Throws unhandled `TypeError` on `BigInt` argument values | `"Do not know how to serialize a BigInt"` | Add `BigInt` replacer or safe stringify fallback |
| **RT-03** | `routing-tools` / `getKbToolDeclarations` | Emits uppercase legacy schema types (`"OBJECT"`, `"STRING"`) | `search_kb_hybrid.parameters.type="OBJECT"` | Emit lowercase JSON Schema types or provide an Interactions API adapter |
| **RT-04** | `routing-tools` / `normalizeToolCallRecord` | Copies own `__proto__` key and leaves nested arg objects uncapped | `hasOwnProto=true, nestedBlobLen=2000` | Strip `__proto__`/`constructor`/`prototype` and enforce recursive depth/size caps |
| **TD-01** | `thread-dag` / `ensureThreadSchema` | Spreads `sideMessages` verbatim without sanitizing fields or bounding text length | `sideTextLen=5000, unsafeField="javascript:alert(1)"` | Pick explicit safe fields, sanitize URLs, and bound `text` length |
| **TD-02** | `thread-dag` / `buildSynthesisContext` | Destructures string entries in `journey.top_topics` as `[char0, char1]` | `radarContextSnippet="Top 2 Focus (TutorLLM Priority): Q [Score: 1.5 · Prelims Cold Sprint]\nRecurring weak topics: Q (u)"` | Handle `typeof entry === 'string'` separately from tuple entries |
| **TD-03** | `thread-dag` / `applyBackgroundJobToThread` | Bypasses `sanitizePendingToolAction` when copying `snap.pendingToolAction` | `pendingApproval.previewImage="javascript:alert(1)"` | Route `snap.pendingToolAction` through `sanitizePendingToolAction` |
| **TD-04** | `thread-dag` / `getActiveThreadNodes` | Accepts non-root `activeRootId` and silently hides ancestor prefix | `totalNodes=2, activeRootId="n2" -> activePathIds=["n2"]` | Validate `activeRootId` is a true root or walk back to root when resolving path |
| **CH-02** | `chat-attachments` / `buildChatTurnAttachmentEnvelope` | Ignores `MAX_TOTAL_ATTACHMENTS_BYTES` (`20 MB`) and forwards unvalidated `inlineData.mimeType` | `totalBytes=29360128 (> 20971520), inlineParts=4, spoofedHtmlMime=true` | Enforce aggregate byte budget and validate `mimeType` against allowed MIME list |
| **PC-01** | `project-core` (barrel) | Omits `3` exported symbols from Phase 9 sub-modules | `missingCount=3` (`parseTagAttrs`, `mergeExternalAndSliceConflicts`, `pickPreservedSourceSignals`) | Re-export missing symbols or mark them internal |

### P3 — Low Severity (`2`)

| ID | Module / Symbol | Failure Mode | Evidence |
| --- | --- | --- | --- |
| **AM-08** | `artifacts-memory` / `normalizeArtifactQuizData` | Treats `negativeMark: null` as `0` instead of default `0.25` | `negativeMark: null -> 0` |
| **LE-05** | `library-edge` / `parseReminderPresetMs`, `formatNotificationTimeLabel` | Parses `"15xyz"` as `15m` and renders future timestamps as `"Just now"` | `preset("15xyz")="In 15 min" (900000ms), future(+24h)="Just now"` |

*Non-triggered defect probes (2):* `AM-05` (`assembleProjectContext` did not propagate `NaN` into `budgetStats`: `unprunedChars=21, savedChars=0, savedPct=0`), `RG-02` (`selectTargetCandidatesForWindow` with `minRelativeScore=NaN` preserved all `3/3` candidates).

*Positive principle checks passed (**8/8**):* `PH-05` (`extractTrackTags` normalizes whitespace & dedupes), `AM-10` (`buildSandboxedArtifactSrcdoc` injects `base-uri 'none'` & escapes `</script>`), `AM-11` (`renderMarkdownSafe` escapes `<script>` & `recordMemoryNotesWithProvenance` quarantines tainted notes), `LE-06` (`validateEdgeRelayTargetUrl` blocks http, encoded traversal, credentials, custom ports, non-`workers.dev`), `RG-04` (`normalizeDynamicDraftQuery` suppresses `/resolve` and `/fork`), `RT-05` (`resolveRoleExecutionRoute` downgrades `XHIGH` on `gemini-3.5-flash-lite` with 4 free fallbacks), `TD-05` (HashRope branching/forking preserves prefix integrity), `CH-03` (`buildChatTurnAttachmentEnvelope` neutralizes `</attached_file>` breakout).

---

## 5. Top Three Pre-TRL-2 Actions

1. **Remove `context-artifacts.ts` (`CA-01`) and align `project-core.ts` barrel parity (`PC-01`):** delete the orphaned `1,516`-LOC duplicate with `5` active regressions, repoint `context-artifacts.test.ts` cleanly, and decide whether to re-export or unexport the `3` missing symbols.
2. **Close the 3 active security/routing P1 bypasses:** delegate `normalizeEdgeRelayUrl` to `validateEdgeRelayTargetUrl` (`LE-01`), tighten `normalizeRoutableModelId` to block paid/media/legacy IDs (`RT-01`), and expand `classifyChatAttachmentFile`'s secrets deny-list (`CH-01`) while enforcing the `20 MB` envelope cap and MIME validation (`CH-02`).
3. **Harden P2 correctness, sanitization & static debt:** fix `project-helpers` status/error handling (`PH-01`–`04`), `artifacts-memory` sentinel/quiz/action/fence bugs (`AM-01`–`04`, `06`, `07`, `09`), `library-edge` backup schema & TZ timestamp comparisons (`LE-02`–`04`), `thread-dag` `sideMessages`/`pendingToolAction`/`top_topics` bugs (`TD-01`–`04`), `routing-tools` `BigInt`/uppercase-schema/`__proto__` issues (`RT-02`–`04`), and burn down `302` `any` annotations plus `4` empty / `5` silent catches.
