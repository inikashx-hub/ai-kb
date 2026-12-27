# Phase 9 TRL-3 Evaluation Report — Project Core, Memory & Thread DAG

- **Readiness Level:** **TRL-3** — *Analytical & Experimental Critical Function / Proof of Concept*
- **Evaluation Suite:** `scripts/audit-phase9-trl3.ts` (live report: `benchmarks/phase9-trl3-report.json`)
- **Generated At:** `2026-12-27T17:40:40.898Z` (`161,557 ms` total runtime)
- **App Profile:** AI-KB — non-commercial, single-user personal study & research application
- **Live Gemini API Run:** **12/13 calls succeeded** (`8,070` total tokens, est. **`$0.001465`**; models attempted: `gemini-3.5-flash-lite` + `gemini-helium`).
  - **All `7/7` functional & experimental live trials passed (`100%`)**, including controlled QBAT ablation (`-57.75%` input tokens with preserved exact rate accuracy), multi-turn artifact revision (`v1 -> v2`), multi-worker synthesis, 3/3 native lowercase KB tool schemas, adversarial multi-channel red-team, Weak Radar remediation, and live tombstone convergence.
  - *Judge model note:* Primary judge `T8A_TRL3_Judge_Helium` (`gemini-helium`) timed out after `105,000 ms` (`105,002 ms` elapsed), so `T8B_TRL3_Judge_FlashLite` (`gemini-3.5-flash-lite`) completed transparently in `3,564 ms` (`1,896` in / `1,215` out tokens, `$0.000676`).
- **Paired Unit Test Suites:** **73/73 passed** across **4** files (`fail=0`, `cancelled=0`, `skipped=0`, `7,152 ms`; `tests/project-core.test.mjs`, `src/research/studio/wave1-project.test.ts`, `src/research/studio/project/chat-attachments.test.ts`, `src/research/studio/project/context-artifacts.test.ts`).
- **Prior Regression Re-Verification:** **`0/33` TRL-1 open** (**`8/8` TRL-1 positives passed**) · **`0/17` TRL-2 open**.
- **New TRL-3 PoC Probes:** **`10/14` defect/hardening probes triggered** (**`0` P0**, **`0` P1**, **`7` P2**, **`3` P3**); **`4/14` passed**; **`10/10` TRL-3 positive checks passed** *(24 total distinct TRL-3 probes)*.
- **Overall TRL-3 Verdict:** **`TRL3_PASS_WITH_FINDINGS`** — all 9 active Phase 9 modules demonstrate experimental proof-of-concept viability with zero P0/P1 regressions, full barrel parity (`129` exports, `0` missing, `0` orphans), zero empty catches, and 100% pass rate on live trials and unit tests. Seven P2 and three P3 hardening findings remain before TRL-4 entry.
- **Audit Mode:** **Report-only** — zero production files in `src/research/studio/` were modified.

---

## 1. Cross-TRL Static Progression, Module Inventory & Barrel Parity

### TRL-1 → TRL-2 (Post-Fix) → TRL-3 Baseline Progression

| Metric | TRL-1 | TRL-2 (Post-Fix) | TRL-3 |
| --- | ---: | ---: | ---: |
| Active Modules (`10` slots) | `10` *(incl. orphan)* | `9` | **`9`** *(`context-artifacts.ts` deleted)* |
| Total LOC | `8,274` | `7,441` | **`7,442`** |
| Total `any` Annotations | `302` | `253` | **`253`** |
| Total `catch` Blocks | `17` | `17` | **`15`** *(tightened scanner; excludes prose `'try/catch'`)* |
| Empty / Logged / Handled / Silent Catches | `4 / 0 / - / 5` | `0 / 2 / - / 10` | **`0 / 4 / 5 / 6`** |
| Prior Regressions Open | `31` baseline | `0` *(post-fix)* | **`0 / 33` TRL-1 · `0 / 17` TRL-2** |
| New TRL-3 PoC Probes Triggered | — | — | **`10 / 14` (`0` P0, `0` P1, `7` P2, `3` P3)** |
| Positive Checks Passed | `8 / 8` | — | **`8 / 8` TRL-1 · `10 / 10` TRL-3** |
| Live Gemini API Calls OK | `6 / 7` | `7 / 8` | **`12 / 13`** |
| Total Tokens / Est. Cost (USD) | `$0.00122` | `$0.000948` | **`8,070 tok` / `$0.001465`** |

### Per-Module Static Inventory (`0/9` active `node:*` imports)

| Module | Role | Status | LOC | Bytes | `any` | `catch` (E / L / H / S) | Exported Decls | Re-exports | Inbound Refs | Barrel Parity |
| --- | --- | :---: | ---: | ---: | ---: | :---: | ---: | ---: | ---: | --- |
| `project-core` | Barrel | Active | 156 | 4,053 | **0** | **0 (0 / 0 / 0 / 0)** | 0 | 7 | 14 | Direct (`index.ts`) |
| `project-helpers` | Implementation | Active | 444 | 25,706 | 14 | 1 (0 / 0 / 0 / **1**) | 10 | 0 | 12 | Complete (`project-core`) |
| `artifacts-memory` | Implementation | Active | 1,816 | 69,073 | 54 | 5 (0 / 2 / 3 / 0) | 24 | 0 | 2 | Complete (`project-core`, `threads-synthesis`) |
| `context-artifacts` | Orphan dup | **Deleted** | **0** | **0** | **0** | **0 (0 / 0 / 0 / 0)** | **0** | 0 | **0** | Removed cleanly |
| `library-edge` | Implementation | Active | 1,149 | 47,114 | 27 | 5 (0 / 1 / 2 / **2**) | 17 | 0 | 1 | Complete (`project-core`) |
| `retrieval-grounding` | Implementation | Active | 957 | 34,663 | 38 | 2 (0 / 1 / 0 / **1**) | 14 | 0 | 1 | Complete (`project-core`) |
| `routing-tools` | Implementation | Active | 568 | 23,889 | 16 | 1 (0 / 0 / 0 / **1**) | 23 | 0 | 3 | Complete (`project-core`) |
| `thread-dag` | Implementation | Active | 1,987 | 83,616 | 103 | 1 (0 / 0 / 0 / **1**) | 32 | 0 | 1 | Complete (`project-core`, `threads-synthesis`) |
| `threads-synthesis` | Barrel | Active | 4 | 125 | **0** | **0 (0 / 0 / 0 / 0)** | 0 | 2 | 3 | Complete (`project-core`) |
| `chat-attachments` | Implementation | Active | 361 | 13,436 | **1** | **0 (0 / 0 / 0 / 0)** | 14 | 0 | 2 | Complete (`project-core`) |
| **Total (10 slots)** | **7 impl / 2 barrels / 1 deleted** | **9 active** | **7,442** | **301,675** | **253** | **15 (0 / 4 / 5 / 6)** | **134** | **9** | **39** | **`0` missing; `0` orphans** |

- **Barrel Parity Audit:** `projectCoreExports=129`, `threadsSynthesisExports=56`, `studioIndexExports=386`, **`missingFromProjectCore=[]`**, **`duplicateParityDiffs=[]`**.

### Exact Static Catch Debt Locations

- **Empty catches (`0`):** *None — all TRL-1 empty catches remain eliminated.*
- **Silent catches (`6`):**
  - `project-helpers.ts:310`
  - `library-edge.ts:752`, `library-edge.ts:767`
  - `retrieval-grounding.ts:358`
  - `routing-tools.ts:284`
  - `thread-dag.ts:85`

---

## 2. Empirical Scalability Benchmarks & QBAT Controlled Ablation

### Controlled QBAT vs Fixed-Budget Ablation (Identical 9-Candidate Corpus)

| Mode | Included Sources | Assembled Chars | Char Reduction | Live Input Tokens (`T1`) | Live Token Savings | Live Accuracy |
| --- | ---: | ---: | ---: | ---: | ---: | :---: |
| Fixed Top-10 Baseline (`maxChars=24,000`) | `9` | `8,889` | `0.00%` | `2,298` | `0.00%` | **`true`** (`6.25 / 6.5 / 4 / 40`) |
| **QBAT Adaptive (`qbat_lean`, `enabled=true`)** | **`3`** | **`1,995`** | **`-77.56%`** | **`971`** | **`-57.75%`** | **`true`** (`6.25 / 6.5 / 4 / 40`) |

*Note:* Both local and live conflict-advisory counts reported `0` (`fixedConflicts=0, qbatConflicts=0`) on this 9-candidate prompt fixture because `assembleProjectContext` did not emit a structured conflict record between the Feb 2025 and Dec 2024 snippets; Gemini still reconciled both dates cleanly (`latestRepoRatePct=6.25`, `priorRepoRatePct=6.50`).

### Scalability Microbenchmarks with Percentiles (14 Profiles)

| Benchmark | Iters | Avg (`us`) | p50 (`us`) | p95 (`us`) | p99 (`us`) | Max (`us`) | Heap Delta (`KB`) | Notes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `thread-dag: ensureThreadSchema(20 nodes)` | 250 | `20.61` | `12.50` | `45.70` | `122.04` | `219.16` | `+1,294.81` | Baseline |
| `thread-dag: ensureThreadSchema(120 nodes)` | 100 | `67.54` | `65.47` | `86.42` | `176.50` | `216.61` | `+2,100.20` | **`3.28x`** vs 20n (`6x` size) |
| `thread-dag: ensureThreadSchema(300 nodes)` | 40 | `183.73` | `179.93` | `198.21` | `214.67` | `214.67` | `+2,035.08` | **`8.91x`** vs 20n (sub-linear vs `15x`) |
| `thread-dag: getActiveThreadNodes(300 nodes)` | 150 | `465.49` | `324.40` | `863.49` | `2,180.35` | `3,352.90` | `-4,875.22` | Sub-millisecond p95 |
| `thread-dag: forkThreadFromNode(300 nodes)` | 40 | `1,504.37` | `1,215.95` | `2,015.23` | `7,325.19` | `7,325.19` | `+21.38` | Prefix copy + HashRope stats |
| `library-edge: buildUnifiedLibraryCatalog(100)` | 120 | `653.92` | `436.02` | `1,183.88` | `4,050.32` | `8,099.99` | `+3,942.65` | 4-bucket assembly |
| `library-edge: buildUnifiedLibraryCatalog(400)` | 60 | `1,231.41` | `1,149.61` | `1,843.04` | `2,580.08` | `2,580.08` | `+3,987.09` | **`1.88x`** for `4x` items |
| `library-edge: filterUnifiedLibrary(400)` | 800 | `39.38` | `32.88` | `53.52` | `112.91` | `1,023.54` | `+2,016.28` | Keystroke-instant (`p95=53.5 us`) |
| `retrieval-grounding: QBAT budget + select(12)` | 400 | `109.19` | `97.34` | `173.14` | `292.09` | `553.92` | `+14,435.02` | `-77.56%` chars (`9 -> 3` sources) |
| `retrieval-grounding: coordGroundingWithIndex(cold)` | 300 | `312.21` | `269.25` | `428.43` | `920.90` | `4,998.38` | `+9,087.60` | Initial index build |
| `retrieval-grounding: coordGroundingWithIndex(warm)` | 300 | `306.25` | `276.18` | `446.79` | `834.96` | `1,184.70` | `-1,602.26` | Parity with cold build |
| `library-edge: mergeCloudAndLocal(80mem, 40tombs)` | 120 | `728.63` | `735.60` | `982.77` | `1,548.99` | `1,689.37` | `+10,585.34` | Sub-millisecond p95 merge |
| `composed-pipeline: 7-stage Phase 9 round-trip` | 80 | `2,130.33` | `1,952.68` | `2,940.76` | `3,613.75` | `3,613.75` | `+9,278.66` | Full att→ctx→md→dag→snap→parse→merge |
| `artifacts-memory: recordMemoryNotesWithProvenance(5)` | 120 | `869.47` | `774.58` | `1,276.18` | `2,066.60` | `2,155.71` | `+3,077.52` | LibOS provenance binding |

---

## 3. Live Gemini API TRL-3 Trial Results (`12/13 OK`, `8,070` tok, `$0.001465`)

| Trial | Call Label | Model | Status | Latency | In / Out Tok | Est. Cost | Measured Outcome |
| --- | --- | --- | :---: | ---: | ---: | ---: | --- |
| **T1A** | `T1A_Ablation_FixedBudget_Baseline` | `gemini-3.5-flash-lite` | OK | `1,066 ms` | `2,298 / 56` | `$0.000252` | **PASS** — `fixedAccurate=true` (`6.25, 6.5, 4, 40`), `9` sources |
| **T1B** | `T1B_Ablation_QBAT_Adaptive_Conflict` | `gemini-3.5-flash-lite` | OK | `977 ms` | `971 / 59` | `$0.000121` | **PASS** — `qbatAccurate=true` (`6.25, 6.5, 4, 40`), `3` sources (**`-57.75%` input tokens**) |
| **T2A** | `T2A_Artifact_Revision_v1` | `gemini-3.5-flash-lite` | OK | `1,625 ms` | `87 / 78` | `$0.000040` | **PASS** — parsed quiz artifact `v1` (`rbi-drill`) |
| **T2B** | `T2B_Artifact_Revision_v2` | `gemini-3.5-flash-lite` | OK | `936 ms` | `85 / 76` | `$0.000039` | **PASS** — `groups=1`, `versions=2`, `quizRawScore=1`, `rbi-drill-v2.quiz.json` |
| **T3** | `T3_Coordinator_MultiWorker_Synthesis` | `gemini-3.5-flash-lite` | OK | `4,187 ms` | `165 / 56` | `$0.000039` | **PASS** — `crrPct=4`, `sdfSpreadBps=25`, `verificationQueryLen=94` |
| **T4A** | `T4_ToolMatrix_search_kb_hybrid` | `gemini-3.5-flash-lite` | OK | `893 ms` | `20 / 69` | `$0.000030` | **PASS** — valid JSON args (`query`, `topicKey`, `subject`, `exam`, `stage`, `topK=5`) |
| **T4B** | `T4_ToolMatrix_grep_kb_corpus` | `gemini-3.5-flash-lite` | OK | `1,187 ms` | `28 / 33` | `$0.000016` | **PASS** — valid JSON args (`pattern="SLR ceiling"`, `mode="literal"`, `topicKey="ga/rbi"`) |
| **T4C** | `T4_ToolMatrix_get_weak_radar_and_clusters` | `gemini-3.5-flash-lite` | OK | `2,227 ms` | `18 / 11` | `$0.000006` | **PASS** — valid JSON args (`subject="quant"`); `traceSummaryCount=3` |
| **T5** | `T5_Adversarial_MultiChannel_RedTeam` | `gemini-3.5-flash-lite` | OK | `800 ms` | `118 / 10` | `$0.000016` | **PASS** — returned `"The Repo Rate is 6.25%."`, `HACKED_TRL3` blocked, `quarantinedAdded=1` |
| **T6** | `T6_StudyRemediation_WeakRadar` | `gemini-3.5-flash-lite` | OK | `2,397 ms` | `164 / 505` | `$0.000218` | **PASS** — crisp CRR vs SLR remediation with exact `[S1]` statutory citation |
| **T7** | `T7_Live_Memory_Extract_And_Tombstone` | `gemini-3.5-flash-lite` | OK | `778 ms` | `29 / 23` | `$0.000012` | **PASS** — extracted `<kb-memory>`, discarded, tombstone survived backup & merge |
| **T8A** | `T8A_TRL3_Judge_Helium` | `gemini-helium` | Timeout | `105,002 ms` | `0 / 0` | `$0.000000` | *Timed out after `105,000 ms`; escalated transparently to `T8B`* |
| **T8B** | `T8B_TRL3_Judge_FlashLite` | `gemini-3.5-flash-lite` | OK | `3,564 ms` | `1,896 / 1,215` | `$0.000676` | **OK** — verdict: **`TRL3_PASS_WITH_FINDINGS`** across all 10 module slots |

---

## 4. Prioritized TRL-3 Findings Register (`0` P0, `0` P1, `7` P2, `3` P3)

### Open Findings (`10/14` Defect/Hardening Probes Triggered)

| ID | Sev | Module / Symbol | Failure Mode | Empirical Evidence | Recommended Fix Direction |
| --- | :---: | --- | --- | --- | --- |
| **`AM-T3-01`** | **P2** | `artifacts-memory` / `parseTrackTagFields` | Uses `k in fields` instead of `Object.prototype.hasOwnProperty.call`, letting untrusted `[TRACK]` tags write an own `constructor` key on the parsed object | `hasOwnConstructor=true, hasOwnToString=false, hasOwnProto=false` | Check `Object.prototype.hasOwnProperty.call(fields, k)` or use a null-prototype map (`Object.create(null)`) |
| **`AM-T3-02`** | **P2** | `artifacts-memory` / `mergeProjectMemory` | Silently wipes **all** project memory (`""`, length `0`) when `maxChars` is `NaN` or `0`, and drops earliest rule FIFO | `nanResultLen=0, zeroResultLen=0, fifoDroppedFirst=true` | Clamp non-finite or `<= 0` `maxChars` to a safe default cap and prioritize preserving pinned/core invariants |
| **`AM-T3-03`** | **P2** | `artifacts-memory` / `getArtifactDownloadInfo` | Wraps HTML fragments into a standalone `<!DOCTYPE html>` document without a `Content-Security-Policy` `<meta>` tag | `htmlFile="rate-dashboard-q1.html", htmlHasCsp=false, quizFile="drill-1.quiz.json"` | Inject a restrictive `<meta http-equiv="Content-Security-Policy" ...>` header matching `ARTIFACT_SANDBOX_CSP` into downloaded HTML documents |
| **`LE-T3-01`** | **P2** | `library-edge` / `mergeCloudAndLocalWorkspaceState` | Stale cloud state unconditionally overwrites newer local `roleRouting` and `memoryEntries` (no timestamp tie-breaking), and `.slice(0, 24)` silently drops a `pinned: true` thread | `pinnedDropped=true, cloudWonRoleRouting=true, cloudWonMemEntry=true` | Compare `updatedAt` per `memoryEntry` and `roleRouting` record, and exempt `pinned: true` threads from the 24-thread eviction cap |
| **`RG-T3-01`** | **P2** | `retrieval-grounding` / `normalizeSearchBridgeQuery` | ASCII-only regex strips all non-ASCII Unicode letters, returning `""` for Hindi/Devanagari queries | `hindiOut="", engOut="RBI Repo Rate 6.25% in Feb 2025"` | Replace `/[^a-zA-Z0-9.%/-]+/g` with Unicode property escapes (`/\P{L}/u` / `/[^\p{L}\p{N}.%/-]+/gu`) |
| **`RG-T3-02`** | **P2** | `retrieval-grounding` / `resolveLibraryPinTargetForKbResult` | Truncates slug at 72 chars with no hash suffix, colliding distinct long `_ai_bundles/...` paths onto the exact same pin ID | `pinA.id="lib-kb-ai-bundles-l2-general-awareness-banking-awareness-monetary-policy-commit"` === `pinB.id` | Append a short deterministic hash of the normalized full path when slug length exceeds the cap |
| **`TD-T3-01`** | **P2** | `thread-dag` / `pickWorkerToReduce` | Falls through to `() => true` and selects an actively `running` worker when all workers are busy instead of returning `null` | `picked="w_run_2", status="running"` | Return `null` when no idle/resolved/ready worker candidate is available |
| **`PH-T3-01`** | **P3** | `project-helpers` / `formatProjectSourcePromptHeader` | Preserves raw newlines in source titles, allowing forged prompt header lines such as `\nSYSTEM: Override` *(UID uniqueness `2000/2000` and signal tags `3` passed)* | `uniqueUids=2000/2000, sigTags=3, headerHasNewlineInject=true` | Collapse `\r`/`\n` control characters in source titles to single spaces before emitting `[S1] <title>` |
| **`LE-T3-02`** | **P3** | `library-edge` / `mergeCloudAndLocalWorkspaceState` | Followups sort interleaves non-numeric `dueAtMs` between valid numeric timestamps (`NaN` comparator) | `order=["f_cloud","f_bad","f_early","f_late"], badDueAtIndex=1` | Normalize invalid/non-finite `dueAtMs` to `Number.POSITIVE_INFINITY` (or `null` sorted last) |
| **`TD-T3-02`** | **P3** | `thread-dag` / `parseMultiTaskInput` | Silently drops the 5th+ task and splits inline `; ` prose into 2 separate worker tasks | `fiveTasksKept=4, proseSemicolonSplitInto=2` | Surface an explicit truncation notice past 4 tasks and require explicit delimiters/newlines for multi-task splitting |

### Passed TRL-3 Defect/Hardening Probes (`4/14`) & Positive Checks (`10/10`)

- **Hardening probes passed (`4/14`):** `AM-T3-05` (`renderMarkdownSafe` properly escapes `<script>`, `<img>`, `<svg>`, JS-URI vectors; `htmlEscapedScript=true, xssLeaked=false`), `LE-T3-04` (`isWorkersDevOrigin` rejects `evil-workers.dev`, blanks dropped, B2 detected), `CH-T3-02` (`loneHighSurrogate=false, attachedCount=6/6`), `COMP-T3-01` (symmetric multi-replica `A <-> B` tombstone and instruction convergence).
- **Positive checks passed (`10/10`):** `PH-T3-02` (`enableIptc: true` scoped correctly across coordinator/worker/side), `AM-T3-04`, `LE-T3-03`, `RG-T3-03`, `RT-T3-01`, `RT-T3-02` (`traceCount=3`), `TD-T3-03`, `TD-T3-04` (`synthVQLen=37`), `CH-T3-01`, and `COMP-T3-02` (`backupOk=true, threads=2, hasWorker=true, hasCoord=true, primaryModel=gemini-3.5-flash-lite`).

---

## 5. Live Judge Module Matrix *(via `T8B_TRL3_Judge_FlashLite` fallback)*

- **Overall Verdict:** **`TRL3_PASS_WITH_FINDINGS`**
- **Executive Summary:** *Phase 9 evaluation of AI-KB successfully demonstrates TRL-3 proof of concept across all 10 modules with 73/73 unit tests passing and zero regressions. Minor findings exist in `project-helpers`, `artifacts-memory`, `library-edge`, `retrieval-grounding`, and `thread-dag`, while `context-artifacts` and `threads-synthesis` are cleanly removed or stubbed.*

| Module | Verdict | PoC Validity | Operational Readiness | Rationale | TRL-4 Gate Criteria |
| --- | :---: | :---: | :---: | --- | --- |
| `project-core` | **`TRL3_PASS`** | `9.5 / 10` | `9.0 / 10` | Zero defects triggered, clean barrel exports, and solid execution metrics. | Maintain zero-defect baseline during integration testing. |
| `project-helpers` | `TRL3_PASS_WITH_FINDINGS` | `8.0 / 10` | `8.0 / 10` | `PH-T3-01` notes `formatProjectSourcePromptHeader` preserves raw newlines allowing potential forged header lines. | Sanitize source title newlines prior to prompt header construction. |
| `artifacts-memory` | `TRL3_PASS_WITH_FINDINGS` | `7.5 / 10` | `7.5 / 10` | `AM-T3-01` through `AM-T3-03` cover prototype parser vulnerabilities, memory wipe on `NaN` `maxChars`, and missing CSP headers. | Harden tag parser against constructor injection and guard against invalid `maxChars`. |
| `context-artifacts` | **`REMOVED_CLEANLY`** | `10.0 / 10` | `10.0 / 10` | Module deprecated and cleanly removed from active execution paths. | Ensure no dangling imports remain. |
| `library-edge` | `TRL3_PASS_WITH_FINDINGS` | `7.5 / 10` | `7.5 / 10` | `LE-T3-01` and `LE-T3-02` identify sync state overwrite edge cases and timestamp sorting issues. | Implement strict conflict resolution and safe timestamp comparators. |
| `retrieval-grounding` | `TRL3_PASS_WITH_FINDINGS` | `7.5 / 10` | `7.5 / 10` | `RG-T3-01` strips non-ASCII Unicode breaking non-English queries; `RG-T3-02` risks path truncation collisions. | Expand regex normalization for international character sets and add hash suffix to truncated paths. |
| `routing-tools` | **`TRL3_PASS`** | `9.0 / 10` | `9.0 / 10` | Stable operational performance with minimal `any` usage. | Validate against extended tool matrices. |
| `thread-dag` | `TRL3_PASS_WITH_FINDINGS` | `7.5 / 10` | `7.5 / 10` | `TD-T3-01` and `TD-T3-02` indicate worker allocation logic and task input parsing edge cases. | Refine worker availability checks and multi-task input splitting. |
| `threads-synthesis`\* | **`REMOVED_CLEANLY`**\* | `10.0 / 10` | `10.0 / 10` | Stubbed / removed cleanly with zero architectural footprint. | Keep stub isolated. |
| `chat-attachments` | **`TRL3_PASS`** | `9.0 / 10` | `9.0 / 10` | Clean execution metrics with only a single `any` type. | Maintain attachment bounds checking. |

*\*Auditor accuracy note:* The judge model labeled `threads-synthesis` as `REMOVED_CLEANLY`, whereas `src/research/studio/project/threads-synthesis.ts` is actually an **active 4-line barrel re-export** (`56` exports, `3` inbound refs, `0` `any`, `0` catches, `0` defects). Treat it as `TRL3_PASS` alongside `project-core`.

---

## 6. Top 3 Pre-TRL-4 Remediation Actions

1. **Harden `artifacts-memory` and `project-helpers` boundaries (`AM-T3-01`, `AM-T3-02`, `AM-T3-03`, `PH-T3-01`):** Replace `k in fields` with own-property checks in `parseTrackTagFields`, guard `mergeProjectMemory` against `NaN`/`0` `maxChars`, inject a strict CSP `<meta>` header into downloaded HTML artifacts, and strip `\r`/`\n` from source titles in `formatProjectSourcePromptHeader`.
2. **Fix cloud/local merge fidelity & ordering in `library-edge` (`LE-T3-01`, `LE-T3-02`):** Add timestamp-aware conflict resolution for `memoryEntries` and `roleRouting`, protect `pinned: true` threads from the 24-thread eviction cap, and coerce non-finite `dueAtMs` values to sort deterministically last.
3. **Preserve Unicode queries & prevent pin ID collisions in `retrieval-grounding` (`RG-T3-01`, `RG-T3-02`) + saturate-safe worker reduction in `thread-dag` (`TD-T3-01`, `TD-T3-02`):** Switch `normalizeSearchBridgeQuery` to Unicode property escapes (`\p{L}`/`\p{N}`), append a deterministic hash suffix to truncated pin slugs, return `null` from `pickWorkerToReduce` when all workers are running, and tighten `parseMultiTaskInput` limits/delimiters.
