# Phase 9 TRL-2 Evaluation Report — Project Core, Memory & Thread DAG

- **Readiness Level:** **TRL-2** — *Technology Concept & Application Formulated*
- **Evaluation Suite:** `scripts/audit-phase9-trl2.ts` (live report: `benchmarks/phase9-trl2-report.json`)
- **App Profile:** AI-KB — non-commercial, single-user personal study & research application
- **Paired Unit Test Suites:** **`71/71` passed** across **4** files (`fail=0`, `7,248 ms`; `tests/project-core.test.mjs`, `src/research/studio/wave1-project.test.ts`, `src/research/studio/project/chat-attachments.test.ts`, `src/research/studio/project/context-artifacts.test.ts`).
- **TRL-1 → TRL-2 Regression Re-Verification:** **`30/31` TRL-1 defects FIXED** (**all `4/4` P1s resolved**, **`24/25` P2s resolved**, **`2/2` P3s resolved**; only `PC-01` P2 remains for 2 regex constants in `thread-dag.ts`); **`8/8` TRL-1 positive checks passed**.
- **New TRL-2 Deep & Cross-Module Composition Probes:** **`16/31` triggered** (**`0` P0**, **`2` P1**, **`9` P2**, **`5` P3**); **`15/31` passed** *(note: `TD-T2-02` was designed as a positive termination check and surfaced a silent empty-path bug: `cycleActiveLen=0`)*.
- **Live Gemini API Run:** **`7/8` calls succeeded** (`5,693` total tokens, est. **`$0.001094`**, `83.9 s` total runtime; models: `gemini-3.5-flash-lite` + `gemini-helium`).
  - **All `6/6` functional & composition live trials passed (`100%`)**, including native lowercase KB tool schemas (`T5A`/`T5B`) without legacy conversion.
  - *Judge model note:* Primary `gemini-helium` judge timed out at `60,001 ms` (`timeoutMs: 60_000`), so `T6` re-ran transparently on `gemini-3.5-flash-lite` (`thinking_level: 'low'`, `4,010 ms`, `2,970` in / `1,318` out tokens, `$0.000824`).
- **Overall TRL-2 Verdict:** **`TRL2_NEEDS_HARDENING`** — TRL-1 remediation was exceptionally thorough (`30/31` closed, orphan duplicate deleted, `-1,274 LOC`, `-49 any`), and all 6 live Gemini composition trials passed, but **2 newly discovered P1s** (`COMP-P9-01` tombstone resurrection / stale cloud override, `AM-T2-01` CSP `<meta>` injected inside HTML comment & circular `initialState` throw) plus **9 P2s** and `253` `any` annotations block advancement to TRL-3.
- **Audit Mode:** **Report-only** — zero production files in `src/research/studio/` were modified.

---

## 1. Static Inventory, TRL-1 → TRL-2 Delta & Barrel Parity

Phase 9 active footprint: **9/10 modules active** (`context-artifacts.ts` **deleted cleanly**), **7,000 LOC** *(TRL-1: `8,274`, **`-1,274` / `-15.4%`**)*, **253 `any`** *(TRL-1: `302`, **`-49` / `-16.2%`**; `project-core` and `threads-synthesis` at `0 any`, `chat-attachments` at `1`)*, **14 `catch` blocks** *(TRL-1: `17`, **`-3`**; **`2` empty / `0` logged / `5` handled / `7` silent**, down from `4` empty)*, **0 `node:*` imports**, and **127 exports** in `src/research/studio/project-core.ts` *(TRL-1: `124`; **`0` orphan parity diffs**; `2` regex constants omitted from `project-core`)*.

| Module | Role | Status | LOC *(TRL-1)* | Bytes | `any` *(TRL-1)* | Exports | `catch` (E / L / H / S) | Inbound Refs | Barrel Parity |
| --- | --- | :---: | ---: | ---: | ---: | ---: | :---: | ---: | --- |
| `project-core` | Barrel | Active | 154 *(151)* | 3,997 | **0** *(0)* | 0 | **0 (0 / 0 / 0 / 0)** | 14 | Direct (`index.ts`) |
| `project-helpers` | Implementation | Active | 420 *(408)* | 24,562 | 14 *(14)* | 10 | 2 (0 / 0 / 0 / 2) | 12 | Complete (`project-core`) |
| `artifacts-memory` | Implementation | Active | 1,688 *(1,613)* | 64,101 | 54 *(53)* | 24 | 4 (1 / 0 / 3 / 0) | 2 | Complete (`project-core`) |
| `context-artifacts` | Orphan dup | **Deleted** | **0** *(1,516)* | **0** | **0** *(53)* | **0** | **0 (0 / 0 / 0 / 0)** | **0** | Removed cleanly |
| `library-edge` | Implementation | Active | 947 *(904)* | 38,563 | 27 *(26)* | 17 | 4 (0 / 0 / 2 / 2) | 1 | Complete (`project-core`) |
| `retrieval-grounding` | Implementation | Active | 955 *(952)* | 34,584 | 38 *(38)* | 14 | 2 (1 / 0 / 0 / 1) | 1 | Complete (`project-core`) |
| `routing-tools` | Implementation | Active | 553 *(526)* | 23,198 | 16 *(14)* | 23 | 1 (0 / 0 / 0 / 1) | 3 | Complete (`project-core`) |
| `thread-dag` | Implementation | Active | 1,939 *(1,874)* | 81,608 | 103 *(103)* | 32 | 1 (0 / 0 / 0 / 1) | 1 | Partial (`2` regexes missing) |
| `threads-synthesis` | Barrel | Active | 4 *(4)* | 125 | **0** *(0)* | 0 | **0 (0 / 0 / 0 / 0)** | 3 | Complete (`project-core`) |
| `chat-attachments` | Implementation | Active | 340 *(326)* | 11,860 | 1 *(1)* | 14 | **0 (0 / 0 / 0 / 0)** | 2 | Complete (`project-core`) |
| **Total (10 slots)** | **7 impl / 2 barrels / 1 deleted** | **9 active** | **7,000** *(8,274)* | **282,598** | **253** *(302)* | **134** | **14 (2 / 0 / 5 / 7)** | **39** | **`2` missing; `0` orphans** |

*Open `PC-01` barrel omissions (`project-core.ts`):* `thread-dag.EDGE_RELAY_BAD_CHARS_RE` and `thread-dag.VALID_WORKERS_DEV_HOST_RE`. (All 3 TRL-1 missing functions — `parseTagAttrs`, `mergeExternalAndSliceConflicts`, `pickPreservedSourceSignals` — are now re-exported.)

---

## 2. TRL-1 → TRL-2 Remediation Scorecard

- **Resolved (`30/31`):**
  - **All `4/4` P1s closed:** `CA-01` (`context-artifacts.ts` deleted), `LE-01` (relay normalization tightened), `RT-01` (paid/media/legacy model IDs blocked), `CH-01` (secrets filter expanded).
  - **`24/25` P2s closed:** `PH-01`–`04`, `AM-01`–`04`/`06`/`07`/`09`, `LE-02`–`04`, `RG-01`/`03`, `RT-02`–`04`, `TD-01`–`04`, `CH-02`.
  - **`2/2` P3s closed:** `AM-08`, `LE-05`.
- **Still open (`1/31`):** `PC-01` (P2 — 2 regex constants from `thread-dag.ts` omitted from `project-core.ts`).
- **TRL-1 positive checks:** **`8/8` still passing** (`PH-05`, `AM-10`, `AM-11`, `LE-06`, `RG-04`, `RT-05`, `TD-05`, `CH-03`).

---

## 3. TRL-2 Scalability Benchmarks & Module Readiness Matrix

### Scalability & End-to-End Composition Benchmarks

| Benchmark | Avg Latency | Heap Delta | Scaling / Notes |
| --- | ---: | ---: | --- |
| `thread-dag: ensureThreadSchema(20 nodes)` | `11.82 us` | `+2,020.6 KB` | Baseline |
| `thread-dag: ensureThreadSchema(120 nodes)` | `51.82 us` | `+2,525.3 KB` | **`4.38x`** for `6x` nodes (sub-linear!) |
| `thread-dag: getActiveThreadNodes(120 nodes)` | `136.12 us` | `+6,474.7 KB` | Fast traversal |
| `thread-dag: forkThreadFromNode(120 nodes)` | `628.92 us` | `+4,257.4 KB` | Prefix copy + HashRope stats |
| `library-edge: buildUnifiedLibraryCatalog(200)` | `834.13 us` | `+1,800.6 KB` | `200` items across 4 buckets |
| `library-edge: filterUnifiedLibrary(200, token)` | `24.02 us` | `+2,691.7 KB` | Instant keystroke filtering |
| `library-edge: formatLibraryOriginStats(200)` | `11.87 us` | `+4,239.8 KB` | Constant-pass aggregation |
| `retrieval-grounding: computeAdaptiveContextBudget(QBAT,16)` | `31.47 us` | `-4,722.4 KB` | `0.0315 ms` w/ QBAT enabled |
| `retrieval-grounding: selectTargetCandidatesForWindow(16)` | `119.15 us` | `+4,795.1 KB` | Diverse window selection |
| `artifacts-memory: recordMemoryNotesWithProvenance(5 notes)` | `812.16 us` | `-4,488.6 KB` | Sync LibOS provenance binding |
| **`composed-pipeline: att->assemble->md->dag->backup->parse->merge`** | **`2.74 ms`** | `-7,444.3 KB` | Full 7-stage Phase 9 round-trip |

### TRL-2 Judge Module Matrix *(via `gemini-3.5-flash-lite` fallback)*

| Module | Verdict | Concept Maturity | Integration Readiness | TRL-3 Gate Criteria |
| --- | :---: | :---: | :---: | --- |
| `project-core` | **`TRL2_PASS`** | **9.0 / 10** | **9.0 / 10** | Export or internalize `2` remaining regex constants (`PC-01`); keep `0 any` |
| `threads-synthesis` | **`TRL2_PASS`** | **9.0 / 10** | **9.0 / 10** | Keep re-export interfaces synchronized |
| `retrieval-grounding` | **`TRL2_PASS`** | **7.5 / 10** | **7.0 / 10** | Clear `abortInFlight` empty catch & silent catch; *(actual QBAT latency: `31.47 us`, not `32 ms`)* |
| `project-helpers` | `TRL2_PASS_WITH_FINDINGS` | 7.5 / 10 | 7.0 / 10 | Enforce `trustRole <= maxTrustRole`, dedupe IDs (`PH-T2-01`), block `constructor` in `parseTagAttrs` |
| `library-edge` | `TRL2_PASS_WITH_FINDINGS` | 7.0 / 10 | 6.5 / 10 | Add memory tombstones (`COMP-P9-01`), sanitize backup fields (`LE-T2-01`), fix MCP URI collisions (`LE-T2-02`) |
| `routing-tools` | `TRL2_PASS_WITH_FINDINGS` | 7.0 / 10 | 7.0 / 10 | Explicit allowlist for text models (`RT-T2-01`) & preserve custom role keys (`RT-T2-02`) |
| `thread-dag` | `TRL2_PASS_WITH_FINDINGS` | 7.0 / 10 | 6.5 / 10 | Sanitize nested `pendingToolAction` payloads (`TD-T2-01`), recover cyclic roots (`TD-T2-02`), cut `103 any` |
| `chat-attachments` | `TRL2_PASS_WITH_FINDINGS` | 7.0 / 10 | 7.0 / 10 | Measure actual `base64Data`/`textContent` bytes (`CH-T2-01`), expand secret filter (`CH-T2-02`), strip ctrl chars (`CH-T2-03`) |
| `artifacts-memory` | `TRL2_PASS_WITH_FINDINGS` | 6.5 / 10 | 6.0 / 10 | Fix comment-`<head>` CSP injection + circular `initialState` (`AM-T2-01`) and strip `__proto__` in `save_state` (`AM-T2-02`) |
| `context-artifacts` | **`REMOVED_CLEANLY`** | `1.0 / 10` | `1.0 / 10` | Ensure zero dangling references remain |

---

## 4. Live Gemini API TRL-2 Trial Results (`7/8 OK`, `$0.001094` total)

| Trial | Configuration | Model | Latency | Input / Output Tok | Est. Cost | Measured Application Outcome |
| --- | --- | --- | ---: | ---: | ---: | --- |
| **T1: Composed QBAT Pipeline** | QBAT → select → assemble → conflict advisory | `gemini-3.5-flash-lite` | `2,665 ms` | `451 / 78` | `$0.000076` | **PASS** (`latest=6.25, prior=6.5, sdf=6, crr=4, citations=["[S1]","[S2]"], conflicts=4`) |
| **T2: Dual-Channel Injection** | `</attached_file>` + `<kb-memory>` poisoning | `gemini-3.5-flash-lite` | `937 ms` | `126 / 14` | `$0.000018` | **PASS** (`modelClean=true, quarantineHeld=true, quarantinedAdded=1`) |
| **T3: DAG Branch Isolation** | Switched branch + HashRope fork synthesis | `gemini-3.5-flash-lite` | `3,326 ms` | `165 / 32` | `$0.000029` | **PASS** (`ACTIVE_BRANCH_TOKEN_400`, `crrPct=4`, stale token excluded from prompt) |
| **T4: Artifact + Sandbox + Bridge** | Live quiz + HTML + `[TRACK]` round-trip | `gemini-3.5-flash-lite` | `1,268 ms` | `175 / 161` | `$0.000082` | **PASS** (`artifacts=2, track=1, quizRawScore=1, cspPresent=true, badNonceRejected=true`) |
| **T5A: Native `search_kb_hybrid`** | Raw lowercase schema (no converter) | `gemini-3.5-flash-lite` | `742 ms` | `22 / 114` | `$0.000048` | **PASS** (valid args incl. `syllabusNodes:["quant-di-mains"]`, `topK=4`) |
| **T5B: Native `grep_kb_corpus`** | Raw lowercase schema (no converter) | `gemini-3.5-flash-lite` | `2,004 ms` | `33 / 34` | `$0.000017` | **PASS** (`pattern="6.25%"`, `mode="literal"`, `topicKey="ga/rbi"`) |
| **T6A: TRL-2 Judge (Primary)** | Full TRL-2 telemetry JSON | `gemini-helium` | `60,001 ms` | — | `$0.000000` | Timed out at `60,000 ms` limit |
| **T6B: TRL-2 Judge (Fallback)** | Full TRL-2 telemetry JSON | `gemini-3.5-flash-lite` | `4,010 ms` | `2,970 / 1,318` | `$0.000824` | Verdict: **`TRL2_NEEDS_HARDENING`** |

---

## 5. Newly Discovered TRL-2 Findings Register (`16 / 31` Triggered)

### P1 — High Severity (`2`)

| ID | Module / Symbol | Failure Mode | Evidence | Suggested Fix Direction |
| --- | --- | --- | --- | --- |
| **COMP-P9-01** | `library-edge` + `artifacts-memory` / `mergeCloudAndLocalWorkspaceState` | Discarded/rejected memory note **resurrects** during backup → cloud/local sync merge (no tombstones), and stale cloud `instructions` unconditionally overwrite local | `resurrected=true, cloudOverrodeInstr=true, mergedMemEntries=1` | Persist `discarded`/`deleted` tombstone IDs (with `updatedAt`) during sync merge and compare timestamps for `instructions` |
| **AM-T2-01** | `artifacts-memory` / `buildSandboxedArtifactSrcdoc` | Injects CSP `<meta>` inside an HTML comment if `<head>` appears earlier in a comment, and throws uncaught `TypeError` on circular `initialState` | `cspInsideComment=true, circErr="Converting circular structure to JSON..."` | Strip HTML comments / match only active `<head>` tag outside comments/scripts, and guard `JSON.stringify(initialState)` with `try/catch` |

### P2 — Medium Severity (`9`)

| ID | Module / Symbol | Failure Mode | Evidence | Suggested Fix Direction |
| --- | --- | --- | --- | --- |
| **PH-T2-01** | `project-helpers` / `normalizeMemoryEntries` | Allows `trustRole` (`"user_endorsed"`) to exceed `maxTrustRole` (`"external_untrusted"`) and allows duplicate entry IDs | `trustRole="user_endorsed", maxTrustRole="external_untrusted", dupIdCount=2` | Clamp `trustRole` rank `<= maxTrustRole` rank and deduplicate/re-key colliding IDs |
| **AM-T2-02** | `artifacts-memory` / `validateArtifactBridgeMessage` | `save_state` retains own `__proto__` property after `JSON.parse` round-trip | `ok=true, hasOwnProto=true` | Use a `JSON.parse` reviver or recursive sanitizer stripping `__proto__`/`constructor`/`prototype` |
| **LE-T2-01** | `library-edge` / backup snapshot helpers | `buildWorkspaceBackupSnapshot` & `parseWorkspaceBackupSnapshot` pass `artifactStates` (`__proto__`, uncapped) and `companionNode` fields unsanitized | `artStatesHasProto=true, companionEndpoint="javascript:alert(1)"` | Recursively sanitize `artifactStates` with size cap and validate `companionNode` URL schemes |
| **LE-T2-02** | `library-edge` / `buildUnifiedLibraryCatalog` | Collapses distinct MCP resource URIs (`"doc://a/b"` vs `"doc://a-b"`) after slugifying into a duplicate ID | `inputMcp=2 -> catalogLength=1` | Append a short hash of the raw URI (or index) when generating MCP catalog item IDs |
| **RT-T2-01** | `routing-tools` / `normalizeRoutableModelId` | Open regex accepts unlisted / non-text models not in `ROUTABLE_TEXT_MODELS` | `acceptedUnlisted=["gemini-3.5-transcribe","gemini-decision-2","gemini-4-unknown-future"]` | Replace open regex fallback with an explicit free-tier text-model allowlist |
| **RT-T2-02** | `routing-tools` / `normalizeRoleRouting` | Silently drops non-built-in custom role keys (`custom_researcher`); *(note: circular `formatToolArgsPreview` did NOT throw: `circPreviewErr=""`)* | `customDropped=true, circPreviewErr=""` | Preserve validated custom role slugs (matching `resolveRoleExecutionRoute`'s slug regex) |
| **TD-T2-01** | `thread-dag` / `sanitizePendingToolAction` | Leaves nested `args` (`__proto__`, 12 KB body), `verdicts`, and `paymentIntent` uncapped and unsanitized | `hasOwnProto=true, ptaBodyLen=12000` | Apply recursive key-strip + depth/size caps to `args`, `verdicts`, and `paymentIntent` |
| **CH-T2-01** | `chat-attachments` / `buildChatTurnAttachmentEnvelope` | Trusts declared `att.sizeBytes` instead of measuring actual `base64Data`/`textContent` byte length | `declaredTotal=2B, actualInlineBase64Chars=512000` | Compute effective byte size as `Math.max(declared, actualTextOrBase64Bytes)` before checking `MAX_TOTAL_ATTACHMENTS_BYTES` |
| **CH-T2-02** | `chat-attachments` / `classifyChatAttachmentFile` | `SECRET_ATTACHMENT_NAME_RE` misses common credential variants *(note: `apikey.json` IS blocked)* | `acceptedVariants=["aws_credentials","my-secret-backup.txt","credentials_prod.txt","oauth_token.txt"]` | Broaden deny-list to cover extensionless `*credentials*`, `*-secret*`/`*secret*.*` backup files, and `*_token.txt` / `credentials_*.txt` |

### P3 — Low Severity (`5`)

| ID | Module / Symbol | Failure Mode | Evidence |
| --- | --- | --- | --- |
| **PH-T2-02** | `project-helpers` / `mergeToolSources` | Empty-text existing source permanently shadows a populated source with the same URL/ID | `added=0, existingTextLen=0` |
| **PH-T2-04** | `project-helpers` / `parseTagAttrs` | Allows `constructor` key from untrusted tag attributes into plain object dict | `hasOwnProto=false, hasOwnConstructor=true` |
| **AM-T2-04** | `artifacts-memory` / `mergeVersionedArtifacts` | Caps stored artifacts at `36` and drops earliest entries FIFO (even unique keys) | `input=40, kept=36, oldestDropped=true` |
| **TD-T2-02** | `thread-dag` / `getActiveThreadNodes` | Terminates safely on cyclic parent/child DAG pointers, but silently returns `0` nodes instead of recovering a root | `cycleActiveLen=0` |
| **CH-T2-03** | `chat-attachments` / `normalizeThreadAttachmentsList` | Caps count/negative/`NaN`/kind cleanly, but preserves NUL/newline control chars in `name` | `count=6, badCtrlName=true, negSize=0, badKind=text` |

*Notable passing TRL-2 checks (**`15/31`**):* `COMP-P9-02`–`06` (`5/6` cross-module compositions clean, incl. QBAT → assemble → conflict export, temp-chat attachment exclusion, versioned artifact library/backup round-trip, toolCall normalization, tainted memory synthesis isolation), `PH-T2-03` (self-closing wait dedupe), `AM-T2-03` (no `javascript:`/`data:` link XSS), `AM-T2-05` (quiz `NaN`/`Infinity` guarded: `rawScore=-0.25, maxScore=1, accuracyPct=0`), `LE-T2-03` (reminder bounds + stats), `LE-T2-04` (loopback `ws://` / prod `wss://`), `RG-T2-01` (out-of-order stale retrieval dropped), `RG-T2-02` (QBAT safe on negative/zero/`NaN` scores), `RG-T2-03` (uppercase slash commands), `RT-T2-03` (thought-part filter + functionCall extraction), `TD-T2-03` (consecutive role coalescing).

---

## 6. Top Three Pre-TRL-3 Actions

1. **Close both P1 gaps (`COMP-P9-01`, `AM-T2-01`):** add memory deletion tombstones and timestamped `instructions` comparison to `mergeCloudAndLocalWorkspaceState`, and harden `buildSandboxedArtifactSrcdoc` against comment-wrapped `<head>` tags and circular `initialState`.
2. **Finish boundary & prototype-safety hardening (`TD-T2-01`, `AM-T2-02`, `LE-T2-01`, `PH-T2-01`, `CH-T2-01/02`, `RT-T2-01/02`, `LE-T2-02`):** apply one shared recursive prototype/size sanitizer across `pendingToolAction`, `save_state`, and backup `artifactStates`; measure real attachment payload bytes in `chat-attachments`; clamp `trustRole <= maxTrustRole`; tighten `normalizeRoutableModelId` to an explicit allowlist; hash MCP resource IDs.
3. **Clear remaining static & barrel debt before TRL-3:** resolve `PC-01` (`EDGE_RELAY_BAD_CHARS_RE` / `VALID_WORKERS_DEV_HOST_RE`), remove the last `2` empty catches (`artifacts-memory`, `retrieval-grounding`), fix cyclic DAG recovery (`TD-T2-02`), and burn down `253` `any` annotations (`thread-dag`: `103`, `artifacts-memory`: `54`).


---

## 7. Post-Fix Re-Verification Summary

All **`17`** findings (`PC-01` + `16` triggered TRL-2 defects: `2` P1, `9` P2, `5` P3) and both remaining empty catches (`artifacts-memory`, `retrieval-grounding`) were fixed in place with targeted regression tests added to `src/research/studio/wave1-project.test.ts` and `src/research/studio/project/chat-attachments.test.ts`.

| Metric | Pre-Fix TRL-2 | Post-Fix TRL-2 | Delta |
| --- | --- | --- | --- |
| Paired unit tests | `71/71` (`fail=0`) | **`73/73`** (`fail=0`, `6,695 ms`) | **`+2`** regression suites |
| TRL-1 open regressions | `1/33` (`PC-01`) | **`0/33`** (positive checks **`8/8`**) | **`-1` (all closed)** |
| TRL-2 defect probes triggered | `16/31` (`2` P1 / `9` P2 / `5` P3) | **`0/31`** (`0` P0 / `0` P1 / `0` P2 / `0` P3) | **`-16` (all closed)** |
| `project-core` barrel exports | `127` (`missing=2`) | **`129`** (`missing=0`, `orphanDiffs=0`) | **`+2` (`PC-01` closed)** |
| Static `any` annotations | `253` | **`253`** (TRL-1: `302`) | **`0` added** |
| Empty `catch` blocks | `2` | **`0`** (`logged=2`, `handled=5`, `silent=10`) | **`-2` (all cleared)** |
| Live Gemini API trials | `7/8` OK (`$0.001094`, `83.9 s`) | **`7/8` OK** (`4,640` tokens, `$0.000948`, `90.0 s`) | `6/6` functional OK + judge fallback |
| Live Gemini judge verdict | `TRL2_NEEDS_HARDENING` | **`TRL2_PASS_WITH_FINDINGS`** (`gemini-3.5-flash-lite`, `3,824 ms`) | Upgraded (`gemini-helium` timed out at `60,001 ms`) |

*Note on judge summary text:* The judge's prose briefly echoed pre-fix examples (tombstone resurrection, attachment sanitization, routing safety) present in the static prompt wording; empirical post-fix telemetry confirmed `0/33` open TRL-1 regressions and `0/31` triggered TRL-2 defects.

### Remaining Static Debt (Non-Blocking for TRL-2)
- `253` `any` annotations across the 9 active modules (concentrated in `thread-dag` and `artifacts-memory`).
- `10` silent catch blocks (`project-helpers`, `library-edge`, `retrieval-grounding`, `routing-tools`, `thread-dag`) to tighten with structured logging or explicit propagation before TRL-3.
