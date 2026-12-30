# Phase 13 TRL-1 Evaluation Report — Knowledge Graph & Storage Primitives

- **Readiness Level:** **TRL-1** — *Basic Principles Observed & Reported*
- **Evaluation Suite:** `scripts/audit-phase13-trl1.ts` (live report: `benchmarks/phase13-trl1-report.json`)
- **App Profile:** AI-KB — non-commercial, single-user personal study & research application
- **Paired Baseline Tests:** **`62/66` passing (`4` pre-existing failures)** — **`20/20` passing** across 4 TypeScript test suites in `src/research/data/` (`kb-eval.test.ts`, `data.test.ts`, `bucket2-data.test.ts`, `wave1-data.test.ts`, `1,091.01 ms`) + **`42/46` passing (`4` failing)** across 7 paired `.test.mjs` suites (`1,443.06 ms` combined run): `tests/knowledge-graph-core.test.mjs` (`5/5`), `tests/remem-episodic-core.test.mjs` (`3/3`), `tests/kb-eval-core.test.mjs` (`10/10`), `tests/hashrope-core.test.mjs` (`5/5`), `tests/sbi-golden-eval-gate.test.mjs` (`4/4`), `tests/kb-tools-core.test.mjs` (`11/12`, fails at line 613/723 due to `KT-01` alias-expanded `predicatePushdown.subjects`), and `tests/server-kb-tools.test.mjs` (`4/7`, fails on Step 4/5 integration assertions at lines 210, 365, and 613).
- **Live Gemini API Run:** **5/6 calls succeeded** (`4,506` total tokens, est. **`$0.000784`**; models: `gemini-3.5-flash-lite` + `gemini-helium`).
  - *Judge model note:* `gemini-helium` timed out after `22,000 ms` on Trial 5's structured 10-module JSON evaluation (`22,002 ms`), so Trial 5 re-ran transparently on `gemini-3.5-flash-lite` (`2,602 ms`, `2,800` input / `832` output tokens, `$0.000613`).
- **TRL-1 Probes:** **29/29 defect probes triggered** (**`0` P0**, **`12` P1**, **`17` P2**, **`0` P3**); **10/10 positive principle checks passed** (`KF-04`, `HR-05`, `FV-04`, `KE-04`, `KS-04`, `RE-04`, `KG-04`, `KT-04`, `EV-04`, `DB-02`).
- **Overall TRL-1 Verdict:** **`TRL1_PASS_WITH_FINDINGS`** (`kdb-flintkv` rated **`TRL1_NEEDS_HARDENING`**) — all four functional live Gemini trials (`Trials 1–4`) plus Trial 5 Judge returned `ok: true` end-to-end, confirming working KG extraction/provenance gating, multi-hop REMem agentic traversal (`hopsExecuted=2`, `timelineLength=3`), `search_kb_hybrid` + consolidation gating (`grounded=true`), and FeAVL/HashRope SQL transactions; however, **`12` P1** defects (`KF-01`, `HR-01`, `FV-01`, `KE-01`, `KS-01`, `RE-01`, `KG-01`, `KG-02`, `KT-01`, `KT-02`, `EV-01`, `DB-01`), **`17` P2** defects, `121` `any` annotations, and `15` empty / `16` silent catches require remediation before TRL-2.
- **Audit Mode:** **Report-only** — zero production files in `src/research/` were modified.

---

## 1. Static Module Inventory, Barrel Parity & Failure-Path Baseline

Total Phase 13 footprint: **11,812 LOC**, **434,050 B**, **121 `any`** (`6/10` modules carry `any` debt; `knowledge-graph`, `kg-store-schema`, `kg-extractors`, and `data (barrel)` are at `0 any`), **45 `catch` blocks** (**`15` empty / `11` logged / `3` handled / `16` silent**), **0 `node:*` imports**, and **36 runtime inbound references** across `src/`, `lib/`, and `workers/`. Barrel audit shows `src/research/data/index.ts` exports **`323` symbols** across `14` direct re-exports (`hashrope`, `transient-seq`, `persistent-thunk`, `permart-contree`, `aerosketch`, `cav-skiplist`, `kdb-flintkv`, `qbat`, `search`, `kb-tools`, `kb-eval`, `tiger-graph`, `remem-episodic`, `knowledge-graph`), directly covering **`6/9` Phase 13 implementation modules** and **omitting 3 (`kg-store-schema`, `kg-extractors`, `feavl`)**. Meanwhile `knowledge-graph.ts` re-exports `20/22` symbols from `kg-extractors.ts`, `hashrope.ts` lines 533–1076 duplicate the entire `feavl.ts` store (`web/lib/feavl-core.mjs` shims `hashrope.js` rather than `feavl.js`), and `feavl.ts` has **`0` runtime inbound references**.

| Module | Role | LOC | Bytes | `any` | Exports | `catch` (Empty / Logged / Handled / Silent) | Inbound Refs | Barrel Parity |
| --- | --- | ---: | ---: | ---: | ---: | :---: | ---: | --- |
| `knowledge-graph` | Implementation | 2,250 | 87,167 | **0** | 12 | 8 (6 / 0 / 0 / 2) | 3 | In `data/index.ts` |
| `kg-store-schema` | Implementation | 721 | 29,936 | **0** | 3 | 11 (0 / 9 / 1 / 1) | 1 | **Missing** (`data/index.ts`) |
| `kg-extractors` | Implementation | 936 | 34,671 | **0** | 22 | 3 (0 / 0 / 0 / 3) | 2 | **Missing** (`data/index.ts`; `20/22` via `knowledge-graph`) |
| `kdb-flintkv` | Implementation | 78 | 1,857 | 4 | 2 (+1 re-exp) | 8 (3 / 0 / 1 / 4) | 3 | In `data/index.ts` |
| `remem-episodic` | Implementation | 1,914 | 67,533 | 33 | 18 | 5 (4 / 0 / 0 / 1) | 7 | In `data/index.ts` |
| `kb-tools` | Implementation | 1,728 | 68,193 | 45 | 8 | 3 (0 / 0 / 1 / 2) | 1 | In `data/index.ts` |
| `kb-eval` | Implementation | 2,549 | 93,021 | 6 | 40 | 1 (0 / 0 / 0 / 1) | 1 | In `data/index.ts` |
| `hashrope` | Implementation | 1,076 | 34,735 | 25 | 25 | 3 (0 / 2 / 0 / 1) | 16 | In `data/index.ts` |
| `feavl` | Implementation | 541 | 16,355 | 8 | 2 | 3 (2 / 0 / 0 / 1) | **0** | **Missing** (`data/index.ts`; duplicated in `hashrope`) |
| `data (barrel)` | Barrel (`14` re-exports) | 19 | 582 | **0** | 0 | **0 (0 / 0 / 0 / 0)** | **0** | Self (`data/index.ts`, `323` exports) |
| **Total (10 modules)** | **9 impl / 1 barrel** | **11,812** | **434,050** | **121** | **132** (`+15` re-exp) | **45 (15 / 11 / 3 / 16)** | **36** | **6/9 impl direct (`3` missing)** |

*Architectural parity notes:*
- **`feavl.ts` vs `hashrope.ts` duplication:** Both files export `createFeavlDocHistoryStore` and `createSqlFeavlDocRevisionStore`. `web/lib/feavl-core.mjs` executes `export * from '../research/data/hashrope.js';`, leaving `src/research/data/feavl.ts` (541 LOC) orphaned (`0` inbound refs) with slight error-handling drift (`feavl.ts:367,419` use empty `catch {}` on `workspace_docs` sync while `hashrope.ts:899,953` log `console.warn`).
- **Catch inventory highlights:** In addition to AST-classified `try/catch` blocks above, promise chains (e.g., `kb-tools.ts:1444` `.catch(() => '')`) and SQLite tx fallbacks (`kdb-flintkv.ts:23,27,35,40,62,70,71`) silently mask storage/fetch errors; AST `silentCatch` counts `catch` blocks whose bodies assign defaults/return without logging (including `kdb-flintkv.ts` `return 0` / fallback expressions).

---

## 2. Empirical Microbenchmarks & TRL-1 Module Readiness Matrix

| Module | Key Measured Latency | TRL-1 Judge Verdict | Judge Scores *(Validity / Complexity)* | Core Principle Status |
| --- | --- | :---: | :---: | --- |
| `knowledge-graph` | `380.54 us` queryRelevantGraphContext (warm SQLite) | **`TRL1_PASS_WITH_FINDINGS`** | `6 / 9` | `KG-04` passed (`snapshotSeq=1`, no quarantine leak); **2 P1s (`KG-01`, `KG-02`)** + `1` P2 (`KG-03`) |
| `kg-store-schema` | `201.37 us` verifyKgEpisodeRowProvenance + getSnapshotSeq | **`TRL1_PASS_WITH_FINDINGS`** | `7 / 6` | `KS-04` passed (`10` SQLite tables idempotent); **1 P1 (`KS-01`)** + `2` P2s (`KS-02`, `KS-03`) |
| `kg-extractors` | `79.55 us` computeLocalEpisodeEmbedding256 + quantize | **`TRL1_PASS_WITH_FINDINGS`** | `7 / 6` | `KE-04` passed (quarantine + 5 extractors); **1 P1 (`KE-01`)** + `2` P2s (`KE-02`, `KE-03`) |
| `kdb-flintkv` | `6.86 us` executeSqlBatchTx INSERT | **`TRL1_NEEDS_HARDENING`** | `4 / 3` | `KF-04` passed; **1 P1 (`KF-01`)** swallowed COMMIT + `2` P2s (`KF-02`, `KF-03`) |
| `remem-episodic` | `53.71 us` consolidateLightMemSleepCycle + buildCausalLinks | **`TRL1_PASS_WITH_FINDINGS`** | `6 / 8` | `RE-04` passed; **1 P1 (`RE-01`)** agentic catch + `2` P2s (`RE-02`, `RE-03`) |
| `kb-tools` | `8.23 us` buildSymbolicProbeMatcher + findAdjacentShardParts | **`TRL1_PASS_WITH_FINDINGS`** | `6 / 8` | `KT-04` passed; **2 P1s (`KT-01`, `KT-02`)** + `1` P2 (`KT-03`) |
| `kb-eval` | `759.02 us` runSbiPoGoldenEvalSuite (20 golden cases) | **`TRL1_PASS_WITH_FINDINGS`** | `7 / 9` | `EV-04` passed (`20/20` golden); **1 P1 (`EV-01`)** + `2` P2s (`EV-02`, `EV-03`) |
| `hashrope` | `220.33 us` fromArrayToRope(32), `73.76 us` exportDelta + hydrate | **`TRL1_PASS_WITH_FINDINGS`** | `5 / 8` | `HR-05` passed; **1 P1 (`HR-01`)** hash61/pow + `3` P2s (`HR-02`–`HR-04`) |
| `feavl` | `241.28 us` commitVersion + diffVersions(32), `252.53 us` SQL commitDoc(32) | **`TRL1_PASS_WITH_FINDINGS`** | `6 / 6` | `FV-04` passed (`additions=1, deletions=1`); **1 P1 (`FV-01`)** + `2` P2s (`FV-02`, `FV-03`) |
| `data (barrel)` | Barrel only (`323` exports) | **`TRL1_PASS_WITH_FINDINGS`** | `8 / 2` | `DB-02` passed (`0 any`, `0 catches`); **1 P1 (`DB-01`)** omits `3` siblings & `0` inbound refs |

*Raw judge scale note:* Trial 5's `gemini-3.5-flash-lite` fallback judge scored on a `1–10` scale (reported verbatim above).

---

## 3. Live Gemini API TRL-1 Trial Results (`5/6 OK`, `$0.000784` total)

| Trial | Configuration | Model | Latency | Input / Output Tok | Est. Cost | Measured Principle Result |
| --- | --- | --- | ---: | ---: | ---: | --- |
| **1: KG Extraction, Provenance & Isolation** | Generate structured RBI monetary policy JSON, extract turn entities/episodes, inject self-escalating `gmail_alert` (`system`), query context | `gemini-3.5-flash-lite` | `1,106 ms` | `53 / 102` | `$0.000046` | **Pass (`ok=true`)** (`geminiTopicKey="monetary-policy-repo-rate"`, `extractedEntities=1`, `extractedEpisodes=1`, `episodeUpserts=1`, `quarantinedBlockedFromContext=true`, `queriedEntities=1`, `snapshotSeq=2`) |
| **2: REMem Multi-Hop Agentic Timeline** | 3-episode transmission chain (`ep-m1 -> ep-m2 -> ep-m3`) with `agenticStepFn` powered by Gemini selecting frontier at hop 2 | `gemini-3.5-flash-lite` | `1,001 ms` | `377 / 83` | `$0.000071` | **Pass (`ok=true`)** (`selectedIds=["ep-m3"]`, `causalLinksBuilt=4`, `factsExtracted=3`, `stopReason="frontier_exhausted"`, `hopsExecuted=2`, `timelineLength=3`) |
| **3: KB Hybrid Search & Grounded Eval Gate** | Query `search_kb_hybrid`, synthesize strictly grounded 1-sentence answer, verify `scoreGroundedAnswerCoverage` + `evaluateConsolidationRegressionGate` | `gemini-3.5-flash-lite` | `834 ms` | `62 / 58` | `$0.000029` | **Pass (`ok=true`)** (`kbHits=1`, `grounded=true`, `overlapRatio=0.6`, `consolidationGatePassed=true`, `directDefects=0`) |
| **4: HashRope + FeAVL + KDB-FlintKV Tx Diff** | Execute transactional v1→v2 revision commit, read-snapshot Myers diff, HashRope delta hydration, Gemini changelog synthesis | `gemini-3.5-flash-lite` | `856 ms` | `102 / 37` | `$0.000025` | **Pass (`ok=true`)** (`feavlVersions=[1,2]`, `diffAdditions=3`, `diffDeletions=3`, `ropeHashChanged=true`, `hydratedLines=3`, `geminiBreakingRateChange=true`) |
| **5A: TRL-1 Principle Judge (Primary)** | Full telemetry JSON | `gemini-helium` | `22,002 ms` | — | `$0.000000` | Timed out at `22,000 ms` limit |
| **5B: TRL-1 Principle Judge (Fallback)** | Full telemetry JSON | `gemini-3.5-flash-lite` | `2,602 ms` | `2,800 / 832` | `$0.000613` | Completed structured 10-module TRL-1 verdict (`TRL1_PASS_WITH_FINDINGS`) |

---

## 4. Prioritized Findings Register (`29 / 29` Defect Probes Triggered)

### P0 — Critical Severity (`0`)

*None triggered.*

### P1 — High Severity (`12`)

| ID | Module / Symbol | Failure Mode | Evidence | Fix Direction |
| --- | --- | --- | --- | --- |
| **KF-01** | `kdb-flintkv` / `executeSqlBatchTx` | Silently swallows `COMMIT` failure in empty catch and returns caller result as committed | `commitSwallowed=true, returned="committed_ok" (empty catch @ kdb-flintkv.ts:35)` | Attempt `ROLLBACK` on `COMMIT` failure and rethrow the commit error instead of returning success |
| **HR-01** | `hashrope` / `formatHash61Hex`, `powBase61` | `formatHash61Hex` masks with `& MOD61` instead of Mersenne `mod 2^61-1` (`(h & MOD61) + (h >> 61n)` edge when `> MOD61`) and `powBase61` uses 32-bit signed shifts `(e & 1)` / `(e >>= 1)` treating `>= 2^31` as `1n` | `formatHash61Hex(MOD61+2)=0000000000000001, powBase61(2^31)=1` | Replace `x & MOD61` with true Mersenne folding modulo `MOD61` and change `powBase61` exponent loop to `BigInt` (`exp & 1n`, `exp >>= 1n`) |
| **FV-01** | `feavl` / `createFeavlDocHistoryStore`, `createSqlFeavlDocRevisionStore` | In-memory FeAVL records UTF-16 `.length` while SQL FeAVL computes UTF-8 bytes, and `updateWorkspaceDocs` hides write failures inside 2 empty catches | `unicode="₹100 करोड़" -> memByteLength=10 vs sqlContentBytes=0; empty catches @ feavl.ts:367,419 (hashrope.ts:899,953 warns instead)` | Normalize both stores on `TextEncoder().encode(text).length`, store `contentBytes` consistently, and replace empty catches with structured warnings |
| **KE-01** | `kg-extractors` / `normalizeKgEpisode`, `makeEntityKey` | `normalizeKgEpisode` strips symbol-only IDs (`"!!!"`) to `id: ""`, and `makeEntityKey` collapses non-ASCII scripts (e.g., Devanagari Indic labels) to `concept:unknown` | `symEp.id="", makeEntityKey("मुद्रास्फीति दर")="concept:unknown"` | Derive deterministic `createKgHash` suffix when `id` or `label` sanitizes empty so distinct Indic entities and symbol IDs do not collide |
| **KS-01** | `kg-store-schema` / `ensureSchema`, `getSnapshotSeq`, `bumpSnapshotSeq` | `ensureSchema` marks `schemaReady = true` even when the migration transaction fails (skipping backfill permanently), and snapshot-seq helpers swallow SQL failures to `0` | `migrationFailed=true, schemaDidThrow=false, seqAfterErr=0, bumpAfterErr=0` | Leave `schemaReady = false` or track `migrationSucceeded` separately when backfill fails; surface or flag snapshot-seq SQL failures |
| **RE-01** | `remem-episodic` / `runRememAgenticRetriever` | Swallows `agenticStepFn` exceptions in an empty `catch {}` (`line 1343`) and falls back silently with zero error telemetry on result | `stepInvoked=true, agentThrew=false, stopReason=frontier_exhausted, hasErrorField=false (empty catch @ remem-episodic.ts:1343)` | Record `agenticErrorCount` / `lastAgenticError` on `finalizeRememResult` and log or emit fallback reason in `reasoningTrace` |
| **KG-01** | `knowledge-graph` / `listGraphSnapshot`, `prepareRememSnapshotInputs`, `upsertGraphUpdates` | `listGraphSnapshot` filters query text *after* `SELECT * FROM kg_entities ORDER BY salience DESC LIMIT 200`, silently dropping exact matches beyond rank 200; related snapshot/edge paths cap at `250`/`400`/`500` with no truncation flag | `insertedEntities=221, rareExactMatchReturned=0, hasEntityLimit200=true, hasRememEntityLimit250=true, hasEdgeLimit400=true, hasEpLimit500=true` | Apply SQL `WHERE` / FTS filtering *before* `LIMIT` (or paginate) and return `{ truncated: true }` whenever caps are hit |
| **KG-02** | `knowledge-graph` / `retireGraphFact` | Treats `validToMs = 0` as falsy (`Number(validToMs) || Date.now()`), overwriting epoch-0 retirement with current wall-clock time | `requestedValidToMs=0 -> storedValidToMs=1798444980271` | Check `Number.isFinite(validToMs)` / nullish check (`??`) instead of `|| Date.now()` |
| **KT-01** | `kb-tools` / `executeKbToolCore` (`search_kb_hybrid`) | Exposes alias-expanded subjects in `predicatePushdown.subjects`, breaking the `tests/kb-tools-core.test.mjs:613` contract | `expected=["quant","english"], actual=["quant","quantitative-aptitude","quantitative aptitude","english","english-language","english language"]` | Preserve canonical input tokens in `predicatePushdown.subjects` while keeping expanded aliases internal or in a separate field |
| **KT-02** | `kb-tools` / `buildSymbolicProbeMatcher` | `REGEX_REDOS_HAZARD_RE` permits exponential alternation backtracking patterns such as `/^(a|a)+$/` as active `mode="regex"` | `pattern="/^(a|a)+$/" -> acceptedMode="regex", fallbackReason=""` | Reject quantified alternation groups (`/(\([^)]*\|[^)]*\))[+*{]/`) and cap match evaluation time / input length |
| **EV-01** | `kb-eval` / `evaluateRetrievalHitRate`, `evaluateSourceAuthorityRubric`, `evaluateCurriculumLeakage`, `evaluateStaleFactErrorRate`, `scoreGroundedAnswerCoverage` | Treats `k = 0` as falsy (`Number(k) || 5`) and `minOverlapRatio = 0` as falsy (`|| 0.25`), evaluating top-5 hits or enforcing `0.25` when `0` was explicitly requested | `hitK0Matched=1, authK0=0.92, leakK0=1, staleK0=1, minOverlap0Grounded=false` | Normalize explicit `0` values with `Number.isFinite` and clamp `Math.max(0, Number(k))` (`[]` top-k returns `0`) |
| **DB-01** | `data (barrel)` / `src/research/data/index.ts` | Omits 3 Phase 13 sibling modules (`kg-store-schema`, `kg-extractors`, `feavl`) and has `0` runtime inbound references in `src/`, `lib/`, and `workers/` | `missingFromDataIndex=["kg-store-schema","kg-extractors","feavl"], inboundRefs=0, kgExtractorsReexportedViaKG=20/22` | Export the remaining modules via `data/index.ts` (once `feavl`/`hashrope` duplication is consolidated) and align consumer imports |

### P2 — Medium Severity (`17`)

| ID | Module / Symbol | Failure Mode | Evidence | Fix Direction |
| --- | --- | --- | --- | --- |
| **KF-02** | `kdb-flintkv` / `executeSqlBatchTx`, `executeSqlReadSnapshot` | Contains `7` empty/swallowing catches around `BEGIN`/`COMMIT`/`ROLLBACK` without logging | `caughtMessage="inner_tx_fail", rollbackErrorSurfaced=false (7 catches @ lines 23,27,35,40,62,70,71)` | Log secondary `ROLLBACK`/`BEGIN` failures via `error-log` when primary error is active |
| **KF-03** | `kdb-flintkv` / `executeSqlBatchTx`, `executeSqlReadSnapshot` | Silently returns `undefined` when `fn` is not a function instead of throwing `TypeError` | `batchTxNonFn=undefined, readSnapNonFn=undefined` | Throw `new TypeError('fn must be a function')` cleanly on invalid callback |
| **HR-02** | `hashrope` / `createRopeStore`, `hydrateRopeFromSnapshot` | Throws uncaught `SyntaxError` (`BigInt('0x...')`) on malformed non-hex `node.hash` strings | `createRopeStoreThrew=true (Cannot convert 0xNOT_HEX_HASH to a BigInt), hydrateThrew=true` | Validate `/^[0-9a-f]+$/i` on `node.hash` and return structured invalid-snapshot errors |
| **HR-03** | `hashrope` / `sliceRope`, `formatBytesCompact` | `sliceRope(store, root, 0, 0)` treats `end = 0` as falsy (`0 \|\| len`), returning the full rope instead of empty; negative args produce negative/clamped anomalies | `sliceRope(0,0)=["a","b","c"], sliceRope(-2,-1)=["b"], formatBytes(-512)=0 B` | Handle `end === undefined` vs explicit `end === 0` (`end <= start` returns empty rope) |
| **HR-04** | `hashrope` / module duplication | Duplicates full FeAVL stores (lines 533–1076) and `web/lib/feavl-core.mjs` re-exports `hashrope.js` instead of `feavl.js` | `overlapSymbols=["createFeavlDocHistoryStore","createSqlFeavlDocRevisionStore"], feavlCoreShim="export * from '../research/data/hashrope.js';"` | Extract FeAVL cleanly into `feavl.ts` or retire the orphan file |
| **FV-02** | `feavl` / `createFeavlDocHistoryStore` | Resolves malformed version refs like `"1abc"` to v1 via `parseInt` prefix matching and differs from `hashrope` error handling | `getVersionContent("1abc")="line1\n", lfLines("line1\n\n")=2` | Require strict `/^\d+$/` integer check before resolving numeric version indices |
| **FV-03** | `feavl` / module parity | `541`-LOC module has `0` runtime inbound references and is omitted from `data/index.ts` | `runtimeInboundRefs=0, inDataIndex=false, feavlCoreShim="export * from '../research/data/hashrope.js';"` | Wire `feavl.ts` as single source of truth or consolidate with `hashrope.ts` |
| **KE-02** | `kg-extractors` / `cleanText` | Strips ASCII control chars and `<>` but preserves invisible Unicode formatters (`\u200B`, `\u202E` bidi override) | `hasZeroWidth=true, cleanedCodepoints=20, digest=kg-8b9e45116d1d0a88` | Strip Unicode `\p{Cf}` format/bidi-override code points in `cleanText` |
| **KE-03** | `kg-extractors` / `normalizeKgEpisode`, `normalizeKgEntity` | Silently drops `< 16`-dim dense vectors back to local 256-dim embedding and clamps `salience = 0` to `0.1` | `shortVecKind=local, zeroSalienceResult=0.1, vecDim=256, types=8, kinds=7` | Flag truncated dense vectors or reject invalid dims, and preserve explicit `0` salience (`0..1`) |
| **KS-02** | `kg-store-schema` / `verifyKgEpisodeRowProvenance` | Marks legacy rows with empty `provenance_hash` / `provenance_json` as `ok: true` even when `author_role = "external_untrusted"` | `legacyCheck={"ok":true,"tampered":false,"privilegeEscalationDetected":false,"legacy":true}` | Do not auto-trust `external_untrusted` legacy rows without explicit endorsement |
| **KS-03** | `kg-store-schema` / `syncEpisodeRememArtifactsTx` | Hardcodes `SELECT from_key, to_key, relation FROM kg_edges LIMIT 400`, silently dropping edges beyond 400 during ReMem sync | `hasHardcodedEdgeLimit400=true @ kg-store-schema.ts:604` | Filter `kg_edges` by touched `entityKeys` via `IN (...)` instead of unbounded global `LIMIT 400` |
| **RE-02** | `remem-episodic` / `consolidateLightMemSleepCycle`, `filterMemoryEntriesWithNemori` | `maxRecentEvents = 0` / `maxChars = 50` bounds are ignored and `filterMemoryEntriesWithNemori` can return `> maxActiveEntries` when quarantined rows are kept | `recentEvents(max=0)=1, len(maxChars=50)=200, keptEntries(max=2)=3` | Respect explicit `0` event caps, enforce `summaryText.slice(0, maxChars)` post-assembly, and bound total returned items |
| **RE-03** | `remem-episodic` / `planProactMemForgetting` | Treats `halfLifeDays = 0` and `minUtility = 0` as falsy (`\|\| 21`, `\|\| 0.22`) | `forgetIds(minUtility=0,halfLife=0)=[], utility=0.3695` | Use nullish coalescing (`??`) with explicit lower clamps (`Math.max(1e-6, ...)` or immediate decay for `0`) |
| **KG-03** | `knowledge-graph` / JSON column catches | Contains `6` empty catch blocks and `2` silent catches swallowing corrupt JSON metadata in snapshot/timeline reads | `catchTotal=8, emptyCatch=6, silentCatch=2` | Route catches through `logSwallowed` / structured warning counters for corrupted SQLite JSON fields |
| **KT-03** | `kb-tools` / `executeKbToolCore` (`grep_kb_corpus`, `read_pack_section`) | `grep_kb_corpus` ignores `maxMatches = 0` / `maxPacks = 0` (`\|\| 12`, `\|\| 10`); `read_pack_section` swallows sibling fetch failures via `.catch(() => "")` | `maxMatches=0 returned 1 matches; silent catch @ kb-tools.ts:1444` | Enforce `maxMatches = 0` / `maxPacks = 0` with `Number.isFinite` and track failed sibling count in `read_pack_section` result |
| **EV-02** | `kb-eval` / `evaluateConsolidationRegressionGate`, `calibrateSufficiencyGateFromCases` | Consolidation gate checks exact `"6.50%"` text (missing `"6.5%"` stale rate) and empty calibration returns fabricated `threshold = 0.5` | `emptyCalThreshold=0.5, directDefects(6.5%)=[]` | Match canonicalized numeric rate pattern `\b6\.50?\s*%` and mark empty calibration `calibrated: false` |
| **EV-03** | `kb-eval` / `parseMarkdownTableCells`, `evaluateSpanTokenEfficiencyRubric` | Markdown table parser splits on escaped `\|`, and span-efficiency fallback ignores `raw <= pruned` bloat (`100 -> 250` returns `compressionScore = 0.9961`) | `escapedPipeMatched=0, bloatedSpanCompressionScore=0.9961, exitCompressionPct=0` | Split Markdown cells on unescaped pipes `(?<!\\)\|` and penalize `rawChars > 0 && prunedChars >= rawChars` with `compressionScore = 0` |

### P3 — Low Severity (`0`)

*None triggered.*

*Non-triggered defect probes:* `0`.

*Positive principle checks:* **`10/10` passed** — `KF-04` (`nested=nested_committed, rolledBackRowCount=1, snapSeq=9`), `HR-05` (`hA1==hA2:true, cpl=3, concatMatches=true, hydratedLen=4`), `FV-04` (`diffOk=true, additions=1, deletions=1`), `KE-04` (`escTaint=quarantined, counts=[chat:1,doc:1,ev:1,br:1,tr:1]`), `KS-04` (`tablesCreated=10, tamperedRejected=true`), `RE-04` (`facts=1, causalLinks=1, multiHop=true, predPersist=false, causalRelKeys=5`), `KG-04` (`snapshotSeq=1, leakedQuar=false, sleepOk=true`), `KT-04` (`relPath="_ai_bundles/ga/rbi.md", radarMistakes=1`), `EV-04` (`gatePassed=true, cases=20, tableEM=1`), `DB-02` (`dataIndexExports=323, anyCount=0, catchTotal=0, nsLoaded=true`).

---

## 5. Top Three Pre-TRL-2 Actions

1. **Fix silent transaction/migration failures and fail-open security edges first:** rethrow (after rollback) when `COMMIT` fails in `kdb-flintkv` (`KF-01`, `KF-02`); prevent `ensureSchema` from latching `schemaReady = true` on failed migrations in `kg-store-schema` (`KS-01`); record errors instead of empty-catching in `runRememAgenticRetriever` (`RE-01`); tighten ReDoS alternation rejection in `kb-tools` (`KT-02`); and audit `external_untrusted` legacy provenance rows (`KS-02`) plus invisible Unicode controls (`KE-02`).
2. **Repair predicate contracts, query limits, and arithmetic/zero-bound invariants:** return canonical input subjects in `predicatePushdown.subjects` (`KT-01`, fixing `tests/kb-tools-core.test.mjs:613`); filter *before* SQL `LIMIT` and paginate/report truncation in `knowledge-graph` and `kg-store-schema` (`KG-01`, `KS-03`); fix `MOD61` Mersenne folding + `BigInt` shifts in `hashrope` (`HR-01`); handle explicit `0` arguments (`validToMs=0`, `k=0`, `end=0`, `maxMatches=0`, `halfLifeDays=0`, `minOverlapRatio=0`) with nullish checks (`KG-02`, `EV-01`, `HR-03`, `KT-03`, `RE-02`, `RE-03`); and harden `kb-eval` escaped-pipe parsing and bloated-span scoring (`EV-02`, `EV-03`).
3. **Deduplicate `feavl.ts` vs `hashrope.ts` and unify barrel coverage:** consolidate the duplicated FeAVL store implementation (`HR-04`, `FV-01`, `FV-03`), fix UTF-16 vs UTF-8 `byteLength` drift and `parseInt` version matching (`FV-01`, `FV-02`), align `src/research/data/index.ts` exports (`DB-01`), fix symbol/Indic ID collisions (`KE-01`), and investigate the `3` failing Step 4/5 integration assertions in `tests/server-kb-tools.test.mjs`.

---

## 6. P1 Remediation Log (`12 / 12` Resolved)

All **12 P1 findings** have been remediated in `src/research/data/` and verified with `src/research/data/phase13-p1.test.ts` plus full rebuild (`npm run build`) and paired test execution:

- **KF-01 (`kdb-flintkv.ts`):** `executeSqlBatchTx` attempts `ROLLBACK` on `COMMIT` failure and rethrows the commit error instead of swallowing it; rollback catches route through `logSwallowed`.
- **HR-01 (`hashrope.ts`):** `formatHash61Hex` folds via exact `mod61` (`BigInt` `% MOD61`, non-negative); `powBase61` uses `BigInt` bit shifts (`& 1n`, `>>= 1n`) for exponents `>= 2^31`.
- **FV-01 (`feavl.ts`, `hashrope.ts`):** Both in-memory and SQL FeAVL stores now compute and return consistent UTF-8 `byteLength` / `contentBytes`, and `feavl.ts` replaces both empty `workspace_docs` catches with `console.warn`.
- **KE-01 (`kg-extractors.ts`):** `makeEntityKey` hashes non-ASCII/symbol labels when the ASCII slug is empty (e.g., Devanagari Indic scripts), and `normalizeKgEpisode` hashes symbol-only IDs instead of returning `id: ""`.
- **KS-01 (`kg-store-schema.ts`):** `ensureSchema` only sets `schemaReady = true` when the migration transaction succeeds (allowing retry after failure) and exposes `isSchemaReady()` / `getSchemaHealth()` tracking `migrationSucceeded`, `lastMigrationError`, and `lastSnapshotSeqError`.
- **RE-01 (`remem-episodic.ts`):** `runRememAgenticRetriever` catches `agenticStepFn` failures, records `agenticErrorCount` / `lastAgenticError` on the result, pushes an `agentic_error_fallback` entry to `reasoningTrace`, and logs via `logSwallowed`.
- **KG-01 (`knowledge-graph.ts`):** `listGraphSnapshot` applies `source_kind`, `taint_status`, and escaped `LIKE` query filtering *before* SQL `LIMIT` (and before `.slice(0, 200)` in temporal mode), and both `listGraphSnapshot` and `prepareRememSnapshotInputs` use `cap + 1` reads to report explicit `truncated` flags.
- **KG-02 (`knowledge-graph.ts`):** `retireGraphFact` checks `Number.isFinite(Number(validToMs))` instead of `|| Date.now()`, preserving `validToMs = 0`.
- **KT-01 (`kb-tools.ts`):** `executeKbToolCore` preserves canonical input subject tokens in `predicatePushdown.subjects` while exposing alias-expanded values in `expandedSubjects`.
- **KT-02 (`kb-tools.ts`):** `REGEX_REDOS_HAZARD_RE` rejects quantified alternation groups (e.g., `/^(a|a)+$/`) and caps regex evaluation input to `20,000` characters.
- **EV-01 (`kb-eval.ts`):** Added `normalizeTopK` honoring explicit `k = 0` in `evaluateRetrievalHitRate`, `evaluateSourceAuthorityRubric`, `evaluateCurriculumLeakage`, and `evaluateStaleFactErrorRate`, and preserved explicit `minOverlapRatio = 0` in `scoreGroundedAnswerCoverage`.
- **DB-01 (`src/research/data/index.ts`):** Re-exports `kg-store-schema.js`, the remaining `kg-extractors.js` helpers/types (`cleanText`, `normalizeUnit256`, `NormalizedKgEntity`, `NormalizedKgEdge`, `NormalizedKgEpisode`), and aliased standalone `feavl.js` stores (`createStandaloneFeavlDocHistoryStore`, `createStandaloneSqlFeavlDocRevisionStore`).

**Post-fix Verification:**
- **TypeScript / Unit Tests:** **`30/30` passing** (`phase13-p1.test.ts` `10/10` + `kb-eval.test.ts`, `data.test.ts`, `bucket2-data.test.ts`, `wave1-data.test.ts` `20/20`).
- **Paired `.test.mjs` Suites:** **`43/46` passing** (`tests/kb-tools-core.test.mjs` improved from `11/12` → **`12/12`**; only the `3` pre-existing `tests/server-kb-tools.test.mjs` Step 4/5 integration assertions remain).
- **Build & Checks:** `compile_applet` succeeded; TypeScript (`research`/`server`/`web`), syntax, and boundary checks all passed; `emptyCatch` improved from `221` → **`216`** (`-5`); `lint_applet` exits non-zero solely due to the pre-existing `topSingletons: 110 > 108` baseline.

---

## 7. P2 Remediation Log (`17 / 17` Resolved)

All **17 P2 findings** have been remediated across Phase 13 modules (plus `web/lib/feavl-core.mjs`) and verified with `src/research/data/phase13-p2.test.ts`, full rebuild (`compile_applet`), and paired `.test.mjs` suites:

- **KF-02 & KF-03 (`kdb-flintkv.ts`):** `executeSqlBatchTx` and `executeSqlReadSnapshot` throw `TypeError` when `fn` is not a function; all fallback/secondary `BEGIN`/`COMMIT`/`ROLLBACK` catches route through `logSwallowed`.
- **HR-02 (`hashrope.ts`):** Added `parseSafeHashBig` hex validation; `createRopeStore` and `hydrateRopeFromSnapshot` skip malformed non-hex hashes safely and report `invalidNodeCount` when `> 0`.
- **HR-03 (`hashrope.ts`):** `sliceRope` honors explicit `end = 0` (returning `''`) and clamps finite/truncated negative indices cleanly.
- **HR-04 & FV-03 (`web/lib/feavl-core.mjs`):** Repointed from `../research/data/hashrope.js` to canonical `../research/data/feavl.js` (keeping `FV-01`/`FV-02` parity in `hashrope.ts` for direct callers).
- **FV-02 (`feavl.ts`, `hashrope.ts`):** Tightened `resolveVersionIndex` to require `/^v?\d+$/`, rejecting trailing junk such as `"1abc"`.
- **KE-02 (`kg-extractors.ts`):** `cleanText` strips Unicode `\p{Cf}` format/bidi-override code points (`/\p{Cf}/gu`).
- **KE-03 (`kg-extractors.ts`):** `normalizeKgEntity` and `normalizeKgEpisode` clamp `salience` to `[0, 1]` (preserving explicit `0`); `normalizeKgEpisode` attaches `vecFallbackReason: 'dense_vector_too_short:<len>'` for short dense vectors (`0 < len < 16`).
- **KS-02 (`kg-store-schema.ts`):** `verifyKgEpisodeRowProvenance` rejects unendorsed legacy `external_untrusted` rows lacking provenance hash/JSON.
- **KS-03 (`kg-store-schema.ts`):** `syncRememIndexingForStoreTx` gathers entity keys from loaded episodes first and queries `kg_edges` in chunks (`EDGE_CHUNK = 200`) instead of a global `LIMIT 400`.
- **RE-02 (`remem-episodic.ts`):** `consolidateLightMemSleepCycle` honors explicit `maxRecentEvents = 0` and exact `charCap` without a `200`-char floor; `filterMemoryEntriesWithNemori` caps `keptEntries` to `maxActiveEntries` accounting for quarantined items.
- **RE-03 (`remem-episodic.ts`):** `planProactMemForgetting` uses `Number.isFinite` checks (preserving explicit `0` for `halfLifeDays`, `maxActiveEpisodes`, `minUtility`, and `gracePeriodDays`).
- **KG-03 (`knowledge-graph.ts`):** Routed all 8 JSON-parse catch blocks through `logSwallowed('knowledge-graph:...', _err)`.
- **KT-03 (`kb-tools.ts`):** `grep_kb_corpus` honors explicit `maxPacks = 0` and `maxMatches = 0`; `read_pack_section` rethrows `AbortError` on sibling fetches and reports `siblingFetchErrors` when `> 0`.
- **EV-02 (`kb-eval.ts`):** `collectDirectSlabDefects` flags active un-superseded stale repo rates (`6.5%`/`6.50%`) not paired with `6.00%` via `stale_repo_rate_in_slab:<id>`; `calibrateSufficiencyGateFromCases` adds `calibrated: boolean` and returns `threshold: 0` when `negatives.length === 0`.
- **EV-03 (`kb-eval.ts`):** `parseMarkdownTableCells` splits on unescaped pipes and unescapes `\\|` → `|`; `evaluateSpanTokenEfficiencyRubric` returns `compressionScore: 0` when `pruned >= raw`.

**Post-fix Verification:**
- **TypeScript / Unit Tests:** **`42/42` passing** (`phase13-p2.test.ts` `12/12` + `phase13-p1.test.ts` `10/10` + `kb-eval.test.ts`, `data.test.ts`, `bucket2-data.test.ts`, `wave1-data.test.ts` `20/20`).
- **Paired `.test.mjs` Suites:** **`53/56` passing** across the 7 paired suites + `search-arxiv-enhancements.test.mjs` (only the `3` pre-existing `tests/server-kb-tools.test.mjs` Step 4/5 assertions at lines 138, 311, 494); **`82/87` passing** when including `tests/worker-workspace.test.mjs` (FeAVL doc-revisions test #79 passed via repointed `web/lib/feavl-core.mjs`; `2` pre-existing unrelated worker failures at lines 336 and 2407).
- **Build & Checks:** `compile_applet` succeeded; TypeScript (`research`/`server`/`web`), syntax (`211` JS/MJS, `23` Python), and boundary checks all passed; `emptyCatch` improved from `216` → **`209`** (`-7`, `-12` total since pre-P1 `221`), `anyCount` = **`3986`**; `lint_applet` exits non-zero solely due to the pre-existing `topSingletons: 110 > 108` baseline.
