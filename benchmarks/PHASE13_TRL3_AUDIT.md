# Phase 13 TRL-3 Evaluation Report — Knowledge Graph & Storage Primitives

- **Readiness Level:** **TRL-3** — *Analytical & Experimental Critical Function / Proof of Concept*
- **Evaluation Suite:** `scripts/audit-phase13-trl3.ts` (raw data: `benchmarks/phase13-trl3-report.json`)
- **Generated At:** `2026-12-28T10:00:10Z` (report-only audit — **zero production source files modified**)
- **App Profile:** AI-KB — non-commercial, single-user personal study & research application
- **Paired Unit Test Suites:** **`97 / 100` passing** (`TS = 44/44` in `3,657 ms`, exit `0`; `MJS = 53/56` in `2,585 ms`, exit `1` — `3` pre-existing `tests/server-kb-tools.test.mjs` state-pollution failures at Steps 4/5).
- **Prior Regressions Re-Verified:** **`12 / 12` FIXED** (`KF-01`, `HR-01`, `FV-01`, `KE-01`, `KS-01`, `RE-01`, `KG-02`, `KT-02`, `EV-01`, `KT2-02`, `EV2-01`, `RE2-EMPTY`).
- **Distinct TRL-3 PoC Probes:** **`15 / 21` defect probes triggered** (`P0`: `0`, `P1`: **`4`**, `P2`: **`11`**, `P3`: `0`) — plus **`KE3-01` confirmed via raw evidence** (`Infinity * 0 -> NaN` in `normalizeUnit256`, making **`5` total active P1s** on inspection; see Section 5). **`9 / 10` positive checks passed** (`KF3-P` confirmed `30/30/30` rollbacks/commits/rows; see harness caveat).
- **Live Gemini API Run:** **`5 / 6` calls succeeded** (`3,112` total tokens, est. **`$0.000649`**; `t1`, `t3`, `t4`, `t5` on `gemini-3.5-flash-lite`; `t6_judge_primary` on `gemini-helium` timed out at `45,002 ms`, fallback `t6_judge_fallback` completed on `gemini-3.5-flash-lite` in `2,616 ms`, `$0.000544`).
- **Overall TRL-3 Judge Verdict (`gemini-3.5-flash-lite` fallback):** **`TRL3_NEEDS_HARDENING`** (`TRL3_PASS`: **`2`**, `TRL3_PASS_WITH_FINDINGS`: **`5`**, `TRL3_NEEDS_HARDENING`: **`3`** — all 10 exact Phase-13 modules scored).

---

## 1. Cross-TRL Progression (`TRL-1 → TRL-2 → TRL-3`)

| Metric | TRL-1 | TRL-2 (Post-Remediation) | TRL-3 Current | TRL-1 → TRL-3 Delta |
| --- | ---: | ---: | ---: | ---: |
| Modules Audited | `10` (`9` impl + `1` barrel) | `10` (`9` impl + `1` barrel) | **`10`** (`9` impl + `1` barrel) | `0` |
| Total Lines (LOC) | `11,812` | `12,183` | **`12,183`** | `+371` |
| Total Bytes | `434,050` | `449,404` | **`449,404`** | `+15,354` |
| `any` Annotations | `121` | `120` | **`120`** | **`-1`** |
| `catch` Blocks (`E / L / H / S`) | `45 (15 / 11 / 3 / 16)` | `49 (0 / 35 / 3 / 11)` | **`49 (0 / 35 / 3 / 11)`** | **`-15` empty, `+24` logged, `-5` silent** |
| `data/index.ts` Exports | `323` (`3` missing) | `328` (`0` missing) | **`328`** (`0` missing, `0` undef) | **`+5`, `0` missing** |
| TypeScript Phase-13 Suites | `20 / 20` | `44 / 44` | **`44 / 44`** | **`+24`** |
| Paired MJS Suites | `42 / 46` | `53 / 56` | **`53 / 56`** | `3` pre-existing state-pollution failures |
| Live Gemini API Calls OK | `5 / 6` (`$0.000784`) | `6 / 7` (`$0.000856`) | **`5 / 6` (`$0.000649`)** | Clean live PoC validation |

### Barrel & Structural Notes
- **Barrel parity:** `src/research/data/index.ts` exports **`328`** symbols with **`0` undefined runtime exports**, **`0` missing Phase-13 modules**, and `100%` identity parity (`kgStoreSchemaIdentityMatch=true`, `feavlStandaloneIdentityMatch=true`, `kdbBatchTxIdentityMatch=true`).
- **Node-import isolation:** `hasNodeImport: false` across all 10 modules.
- **Shim parity:** `web/lib/feavl-core.mjs` points directly to `export * from '../research/data/feavl.js';`.
- **Remaining architectural overlap:** `hashrope.ts` and `feavl.ts` retain `2` overlapping factory symbols (`createFeavlDocHistoryStore`, `createSqlFeavlDocRevisionStore`) due to non-circularity constraints (`feavl.ts` imports `./hashrope.js`).

---

## 2. Paired Unit Test Suites & Regression Re-Verification

### Test Suites
| Suite Group | Result | Duration | Exit | Failures |
| --- | ---: | ---: | ---: | --- |
| `src/research/data/{kb-eval,data,bucket2-data,wave1-data,phase13-p1,phase13-p2}.test.ts` | **`44 / 44`** | `3,657 ms` | `0` | None |
| `tests/{knowledge-graph-core,remem-episodic-core,kb-eval-core,hashrope-core,sbi-golden-eval-gate,kb-tools-core,server-kb-tools,search-arxiv-enhancements}.test.mjs` | **`53 / 56`** | `2,585 ms` | `1` | `not ok 53, 54, 56` (`server-kb-tools` Steps 4/5 state-pollution assertions) |

### Prior TRL-1 / TRL-2 Regressions Spot-Checked (`12 / 12` Fixed)
`KF-01` *(note: triggers duplicate rollback — see `KF3-01`)*, `HR-01`, `FV-01`, `KE-01`, `KS-01`, `RE-01`, `KG-02`, `KT-02`, `EV-01`, `KT2-02`, `EV2-01`, `RE2-EMPTY`.

---

## 3. TRL-3 Percentile Scalability Benchmarks (`11` Profiles)

| Benchmark | Scale | Iters | Avg (`us`) | p50 (`us`) | p95 (`us`) | p99 (`us`) | Max (`us`) | Heap (`KB`) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `kdb-flintkv.executeSqlBatchTx` | `100 writes` | 30 | `913.78` | `881.96` | `1,106.69` | `1,212.42` | `1,212.42` | `+538.73` |
| `kdb-flintkv.executeSqlBatchTx` | `500 writes` | 12 | `4,016.15` | `4,219.74` | `4,780.31` | `4,780.31` | `4,780.31` | `+709.02` |
| `hashrope.build_delta_hydrate` | `64 items` | 25 | `1,770.27` | `1,173.34` | `1,708.73` | `14,888.00` | `14,888.00` | `+9,070.22` |
| `hashrope.build_delta_hydrate` | `512 items` | 10 | `10,606.20` | `10,506.84` | `12,510.66` | `12,510.66` | `12,510.66` | `-5,546.98` |
| `feavl.commit_evict_diff` | `30 revisions (cap=15)` | 15 | `11,743.23` | `11,425.55` | `15,817.74` | `15,817.74` | `15,817.74` | `+6,841.48` |
| `kg-extractors.embed_quantize_256` | `50 docs` | 20 | `2,803.28` | `2,574.69` | `4,126.76` | `5,591.46` | `5,591.46` | `+7,048.09` |
| `kg-extractors.embed_quantize_256` | `200 docs` | 8 | `9,056.00` | `8,312.16` | `11,107.43` | `11,107.43` | `11,107.43` | `+1,786.45` |
| `remem-episodic.causal_and_sleep` | `80 episodes` | 15 | `5,238.47` | `5,095.58` | `7,638.10` | `7,638.10` | `7,638.10` | `-5,628.55` |
| `knowledge-graph.upsert_query` | `40 entities / 20 episodes` | 10 | `31,558.39` | `28,469.86` | `46,062.28` | `46,062.28` | `46,062.28` | `-582.41` |
| `kb-eval.golden_and_conformal` | `20 golden + 40 cal cases` | 20 | `1,269.42` | `1,211.59` | `1,408.85` | `2,072.76` | `2,072.76` | `-3,143.29` |
| `composed_8stage_phase13_poc` | `extract→kg→remem→feavl→rope→eval` | 10 | `6,378.36` | `6,055.74` | `8,204.81` | `8,204.81` | `8,204.81` | `-4,238.18` |

*Scalability summary:* Sub-linear to linear scaling across 4×–8× inputs (`kdb-flintkv`: `4.4×` for `5×` writes; `kg-extractors`: `3.2×` for `4×` docs; `hashrope`: `6.0×` for `8×` items); composed 8-stage PoC runs at **`6.06 ms` p50** / **`8.20 ms` p95**.

---

## 4. Live Gemini API TRL-3 PoC Trial Results (`5 / 6 OK`, `3,112` tok, `$0.000649`)

| Trial | Model | Latency | In / Out Tok | Est. Cost | Measured Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| **T1** Bilingual (EN + Devanagari) KG Extraction | `gemini-3.5-flash-lite` | `1,207 ms` | `49 / 84` | `$0.000039` | **PASS** — `hindiKey="topic:u_32d94650d757"`, `episodesUpserted=1`, `englishGrounded=true`, **`hindiGrounded=false` (`overlapRatio=0`)** *(live confirmation of `EV3-01`)* |
| **T2** REMem 5-Episode Causal Timeline | *(frontier converged deterministically)* | — | — | `$0.000000` | **PASS** — `causalLinksBuilt=10`, `hopsExecuted=2`, `timelineLength=5`, `agenticErrorCount=0`, `quarantinedLeaked=false` |
| **T3** KB Hybrid Search + Distractor Resilience | `gemini-3.5-flash-lite` | `5,296 ms` | `41 / 33` | `$0.000017` | **PASS** — `grepMatches=2`, `adjacentParts=2`, `grounded=true`, `overlapRatio=0.4286`, `prismResilience=0.775` |
| **T4** FeAVL + HashRope + KDB-FlintKV Diff | `gemini-3.5-flash-lite` | `3,037 ms` | `86 / 37` | `$0.000023` | **PASS** — `diffAdditions=3`, `diffDeletions=3`, `ropeDeltaNodes=5`, `geminiParsed=true` (`breakingRateChange=true`; *note: `hydratedLines=0` because delta nodes were passed to an empty store rather than layered onto `r1`*) |
| **T5** Adversarial Red-Team Fuzzing | `gemini-3.5-flash-lite` | `2,445 ms` | `47 / 54` | `$0.000026` | **PASS** — `injectionQuarantined=true`, `unsafeUrlBlocked=true`, `redosMode="literal"`, `staleGateBlocked=true`, `bidiStripped=true` |
| **T6A** TRL-3 Judge (Primary) | `gemini-helium` | `45,002 ms` | `0 / 0` | `$0.000000` | Timed out at `45,000 ms` |
| **T6B** TRL-3 Judge (Fallback) | `gemini-3.5-flash-lite` | `2,616 ms` | `1,761 / 920` | `$0.000544` | **`TRL3_NEEDS_HARDENING`** (`10/10` exact Phase-13 modules scored) |

### TRL-3 Per-Module Judge Matrix (`gemini-3.5-flash-lite` fallback, `0–100` scale)

| Module | Verdict | PoC Maturity | Integration Readiness | Top Pre-TRL-4 Action |
| --- | --- | ---: | ---: | --- |
| `knowledge-graph` | **`TRL3_PASS`** | 90 | 85 | Maintain current baseline and monitor integration with episodic memory |
| `kg-store-schema` | `TRL3_PASS_WITH_FINDINGS` | 80 | 75 | Normalize non-array JSON `entity_keys_json` in `rowToTigerNode` |
| `kg-extractors` | **`TRL3_PASS`** *(see `KE3-01` caveat)* | 85 | 85 | Rescale large-magnitude vectors in `normalizeUnit256` to prevent `Infinity * 0 = NaN` |
| `kdb-flintkv` | **`TRL3_NEEDS_HARDENING`** | 60 | 50 | Fix `executeSqlBatchTx` duplicate `ROLLBACK` on `COMMIT` failure and `executeSqlReadSnapshot` rollback handling |
| `remem-episodic` | `TRL3_PASS_WITH_FINDINGS` | 75 | 75 | Enforce strict metric bounds validation and strip `\p{Cf}` bidi chars in `clampClean` |
| `kb-tools` | **`TRL3_NEEDS_HARDENING`** | 55 | 50 | Block control-obfuscated URI schemes and path-traversal segments in `extractRelPathFromUrl` |
| `kb-eval` | `TRL3_PASS_WITH_FINDINGS` | 70 | 70 | Honor explicit `k=0` / `prunedChars=0` and support non-ASCII scripts in `scoreGroundedAnswerCoverage` |
| `hashrope` | `TRL3_PASS_WITH_FINDINGS` | 75 | 75 | Record UTF-8 byte length in `makeLeafNode` and remove length-16 decimal/hex switch in `formatHash61Hex` |
| `feavl` | **`TRL3_NEEDS_HARDENING`** | 60 | 55 | Fix `resolveVersionIndex` fallback returning newer revisions for evicted IDs and honor `maxVersionsPerDoc=0` |
| `data (barrel)` | `TRL3_PASS_WITH_FINDINGS` | 80 | 80 | Consolidate the 2 overlapping FeAVL store factories between `hashrope.ts` and `feavl.ts` |

---

## 5. Prioritized TRL-3 Findings Register (`15 / 21` Triggered + `KE3-01` Raw-Evidence P1)

### P1 — High Severity (`4` triggered + `1` confirmed in raw output)

| ID | Module / Symbol | Failure Mode | Evidence |
| --- | --- | --- | --- |
| **`KF3-01`** | `kdb-flintkv` / `executeSqlBatchTx` (`kdb-flintkv.ts:43-57`) | Issues **`ROLLBACK` twice** on `COMMIT` failure because `throw commitErr` sits inside the outer `try { ... } catch { sql.exec('ROLLBACK'); }` | `ops=[BEGIN IMMEDIATE,COMMIT,ROLLBACK,ROLLBACK], rollbackCount=2` |
| **`KF3-02`** | `kdb-flintkv` / `executeSqlReadSnapshot` (`kdb-flintkv.ts:84-97`) | Executes **`COMMIT` instead of `ROLLBACK`** when callback throws, persisting dirty writes executed inside the snapshot | `snapOps=[BEGIN,COMMIT], rowPersisted=true` |
| **`FV3-01`** | `feavl` / `resolveVersionIndex` (`feavl.ts:99-111`) | Falls back to array index after `maxVersionsPerDoc` eviction — requesting evicted `'v1'` silently returns a **wrong newer revision (`BODY_V4`)** | `requested="v1" (evicted), got="BODY_V4"` |
| **`KT3-01`** | `kb-tools` / `extractRelPathFromUrl` (`kb-tools.ts:50-63`) | Allows control-obfuscated URI schemes (`java\tscript:`) and path-traversal relative paths (`../../`, `..%2f`) | `leaked=[tabJs:"java\tscript:alert(1)", traversal:"../../etc/passwd", encodedTraversal:"..%2f..%2fsecret.env"]` |
| **`KE3-01`** *(raw evidence)* | `kg-extractors` / `normalizeUnit256` (`kg-extractors.ts:124-141`) | Squaring `1e200` overflows `nSq` to `Infinity`, so `invNrm = 0` produces **`NaN` entries** (`Infinity * 0 = NaN`) inside the returned `Float32Array` instead of rescaling by max-abs | `returnedNull=false, outputNormSq=NaN` *(script checked `=== 0`, hence `triggered: false` in JSON)* |

### P2 — Medium Severity (`11`)

| ID | Module / Symbol | Failure Mode | Evidence |
| --- | --- | --- | --- |
| **`HR3-01`** | `hashrope` / `makeLeafNode` (`hashrope.ts:206`) | Records UTF-16 `.length` instead of UTF-8 byte length for Indic/emoji content | `recordedByteLength=25, expectedUtf8Bytes=61` |
| **`HR3-02`** | `hashrope` / `formatHash61Hex` (`hashrope.ts:55-58`) | Silently switches digit-only parsing from decimal to hex at exact length 16 | `len15="00005af3107a4000" (dec), len16="0100000000000000" (hex)` |
| **`FV3-02`** | `feavl` / `createFeavlDocHistoryStore` (`feavl.ts:118`) | `maxVersionsPerDoc: 0` is falsy (`\|\| 40`), silently resetting retention cap to `40` | `requestedCap=0, retainedVersions=5` |
| **`KS3-01`** | `kg-store-schema` / `rowToTigerNode` (`kg-store-schema.ts:137`) | Valid non-array JSON `entity_keys_json` (e.g. `'{"unexpected":"object"}'`) is not normalized to `[]` | `isArray=false, typeof=object` |
| **`RE3-01`** | `remem-episodic` / `extractOutcomeAndMetric` (`remem-episodic.ts:182`) | Explicit `metricValue: 999` accepted with default `'%'` unit (no `[0, 100]` bound) | `metricValue=999, metricUnit="%"` |
| **`RE3-02`** | `remem-episodic` / `clampClean` (`remem-episodic.ts:91-97`) | Preserves invisible Unicode `\p{Cf}` format/bidi-override chars in episode gists | `hasCfInGist=true` |
| **`KT3-02`** | `kb-tools` / `buildSymbolicProbeMatcher` (`kb-tools.ts:84`) | Accepts unbounded quantifier-range regexes (`/a{1,50000}b/`) as active `mode="regex"` | `acceptedModes=[r1:literal, r2:literal, r3:regex]` |
| **`EV3-01`** | `kb-eval` / `scoreGroundedAnswerCoverage` (`kb-eval.ts:116-122`) | Non-ASCII tokenizer (`/[^a-z0-9]+/`) strips all Devanagari/Hindi words — verbatim match scores `0` | `grounded=false, overlapRatio=0, matchedTerms=0` |
| **`EV3-02`** | `kb-eval` / `PrismRag`, `ExitProvence`, `Bm25Length`, `FusionTax` | Explicit `k = 0` treated as falsy (`\|\| 5` + `Math.max(1, ...)`) | `prismK0=1, exitK0=80, bm25K0=5, fusionK0=5` |
| **`EV3-03`** | `kb-eval` / `evaluateExitProvenceCompression` (`kb-eval.ts:922`) | Explicit `prunedChars = 0` ignored (`p > 0`), falling back to 600-char heuristic | `rawChars=500, prunedChars=0 -> 99.33% (expected 100%)` |
| **`DB3-01`** | `data (barrel)` / `hashrope.ts` vs `feavl.ts` | Retains `2` overlapping factory symbols (`createFeavlDocHistoryStore`, `createSqlFeavlDocRevisionStore`) | `feavlShimPointsToFeavl=true` |

### Verified Clean TRL-3 Probes (`5` Defect Probes Clean + `9 / 10` Positive Checks Passed)
- **Clean defect probes:** `HR3-03` (dangling child hash hydrate doesn't throw), `KE3-02` (prototype tokens produce finite vectors), `KS3-02` (corrupt `provenance_json` fails closed), `KG3-01` (missing `entityKey` returns `ok: false` without bumping `snapshotSeq`), `KG3-02` (`'%'` query escaped cleanly in `listGraphSnapshot`).
- **Positive checks passed:** `HR3-P` (Mersenne-61 distributivity + dedup), `FV3-P` (SQL/mem FeAVL UTF-8 Myers diff), `KE3-P` (deep digest invariance + `0.999941` int8 cosine fidelity), `KS3-P` (`runKgMutationTx` invalidates TigerGraph cache on abort), `RE3-P` (temporal traversal + monotonic utility decay), `KG3-P` (bi-temporal lifecycle + `snapshotSeq`), `KT3-P` (canonical `predicatePushdown.subjects`), `EV3-P` (conformal `FSR=0.1 <= alpha=0.1`, `recall=1`), `DB3-P` (`328` exports, `0` undefined, `0` missing).
- **Harness caveat on `KF3-P`:** Rollback/commit endurance succeeded (`errs=30, commits=30, persistedRows=30`); `KF3-P` flagged `false` solely because `createKdbSnapshotIterator` returns an iterator record rather than raw element `10`.

---

## 6. Top Three Actions Before TRL-4

1. **Fix the 5 P1 correctness/security blockers first:**
   - Guard `COMMIT`-failure rollback with a `rolledBack` flag in `kdb-flintkv.ts:executeSqlBatchTx` (`KF3-01`), and roll back (not commit) on throw in `executeSqlReadSnapshot` (`KF3-02`).
   - Remove the array-index fallback in `feavl.ts:resolveVersionIndex` (`FV3-01`) so evicted version refs return `-1` / `null` instead of wrong revisions.
   - Strip ASCII/Unicode control chars before scheme check and reject `..` / `%2e` / `%2f` traversal in `kb-tools.ts:extractRelPathFromUrl` (`KT3-01`).
   - Rescale by max-abs before squaring in `kg-extractors.ts:normalizeUnit256` (`KE3-01`) to eliminate `Infinity * 0 = NaN`.
2. **Close the 11 P2 boundary/Unicode/eval gaps:**
   - Use Unicode-aware tokenization (`/\p{L}\p{N}/u`) in `kb-eval.ts:scoreGroundedAnswerCoverage` (`EV3-01`), honor `k=0` / `prunedChars=0` (`EV3-02`, `EV3-03`), and cap `maxVersionsPerDoc=0` properly in `feavl.ts` (`FV3-02`).
   - Switch `hashrope.ts:makeLeafNode` to UTF-8 bytes (`HR3-01`), require explicit `0x` or fixed length for hex parsing (`HR3-02`), guard `Array.isArray(entityKeys)` in `kg-store-schema.ts:rowToTigerNode` (`KS3-01`), strip `\p{Cf}` in `remem-episodic.ts:clampClean` and clamp explicit `%` metrics (`RE3-01`, `RE3-02`), and cap quantifier-range bounds in `kb-tools.ts:buildSymbolicProbeMatcher` (`KT3-02`).
3. **Isolate test state & clean remaining harness caveats:** isolate `./tracker/live_web_index_state.json` in `tests/server-kb-tools.test.mjs` so MJS suites return to `56/56`, and update `KF3-P` / `T4` / `KE3-01` assertions in the TRL-4 harness before re-verification.

---

## 7. Post-Audit Remediation Verification (`2026-12-28`)

All actionable Phase-13 TRL-3 findings (**5 P1 + 9 P2 = 14 defects**) have been fixed in `src/research/data/`, covered by `src/research/data/phase13-p3.test.ts`, rebuilt (`compile_applet` PASS), and re-verified with a live Gemini TRL-3 run (`benchmarks/phase13-trl3-report.json`):

### Fixed Defects
- **`KF3-01` (P1 — `src/research/data/kdb-flintkv.ts`):** Guarded `COMMIT`-failure rollback with `rolledBack` so `executeSqlBatchTx` issues `ROLLBACK` exactly once instead of twice.
- **`KF3-02` (P1 — `src/research/data/kdb-flintkv.ts`):** Updated `executeSqlReadSnapshot` to issue `ROLLBACK` (not `COMMIT`) when `fn()` throws, preventing dirty writes from persisting.
- **`FV3-01` & `FV3-02` (P1/P2 — `src/research/data/feavl.ts` + `src/research/data/hashrope.ts` parity):** Removed the array-index fallback in `resolveVersionIndex` (evicted `'v1'` now returns `null`), and changed `maxVersionsPerDoc` parsing to `Number.isFinite` so `0` clamps to `2` instead of resetting to `40`.
- **`KE3-01` (P1 — `src/research/data/kg-extractors.ts`):** Rescaled by `maxAbs` before squaring in `normalizeUnit256` to prevent `Infinity * 0 = NaN` on huge finite vectors (`1e200` now returns a valid unit vector).
- **`KT3-01` (P1 — `src/research/data/kb-tools.ts`):** Hardened `extractRelPathFromUrl` to strip ASCII/Unicode control chars before scheme checks and reject path-traversal segments (`..`, `%2e`, `%2f`).
- **`KT3-02` (P2 — `src/research/data/kb-tools.ts`):** Added `hasLargeRegexQuantifier` (`maxBound = 100`) to `buildSymbolicProbeMatcher`, downgrading `/a{1,50000}b/` safely to literal mode.
- **`HR3-01` (P2 — `src/research/data/hashrope.ts`):** Updated `makeLeafNode` to compute UTF-8 `byteLength` via `utf8ByteLength` instead of UTF-16 `.length`.
- **`KS3-01` (P2 — `src/research/data/kg-store-schema.ts`):** Normalized parsed `entity_keys_json` via `Array.isArray(parsedKeys) ? parsedKeys.map(String) : []` in `rowToTigerNode`.
- **`RE3-01` & `RE3-02` (P2 — `src/research/data/remem-episodic.ts`):** Enforced `[0, 100]` bound on explicit `%` metrics in `extractOutcomeAndMetric`, and stripped `\p{Cf}` format/bidi chars in `clampClean`.
- **`EV3-01`, `EV3-02`, `EV3-03` (P2 — `src/research/data/kb-eval.ts`):** Switched `scoreGroundedAnswerCoverage` to Unicode-aware tokenization (`/[^\p{L}\p{M}\p{N}]+/u`, fixing live Devanagari `T1` from `0` → **`1.0`**!), applied `normalizeTopK` to `evaluatePrismRagDistractorResilience`, `evaluateExitProvenceCompression`, `evaluateBm25PlusLongVsShortRecall`, and `evaluateFusionTaxWinLoss`, and honored explicit `prunedChars = 0` (`100%` compression).
- **Harness cleanups (`scripts/audit-phase13-trl3.ts`):** Added `phase13-p3.test.ts` to the TS runner, tightened `KE3-01` to detect `NaN`/non-unit norms, fixed `KF3-P` iterator check, read `hyd.items.length` in `T4` (`0` → **`3`**), and added `process.exit(0)` so aborted HTTP keep-alive sockets do not hang stdout.

### Before vs. After Remediation Totals
| Check | Before Fix | After Fix |
| --- | ---: | ---: |
| Overall TRL-3 Judge Verdict | `TRL3_NEEDS_HARDENING` (`2` PASS / `5` PWF / `3` NH) | **`TRL3_PASS_WITH_FINDINGS`** (`8` PASS / `2` PWF / **`0` NH**) |
| Active P0 / P1 Defects | `0 P0` / `5 P1` | **`0 P0` / `0 P1`** |
| TRL-3 Defect Probes Triggered | `15 / 21` | **`2 / 21`** (`HR3-02`, `DB3-01` intentional/non-circularity) |
| Positive Checks Passed | `9 / 10` | **`10 / 10`** |
| Prior TRL-1 / TRL-2 Regressions | `12 / 12` | **`12 / 12`** |
| TypeScript Phase-13 Suites | `44 / 44` | **`53 / 53`** (`exit=0`) |
| Paired MJS Suites | `53 / 56` | **`53 / 56`** (`3` pre-existing `server-kb-tools` state-pollution failures) |
| Live `T1` Hindi Grounding | `false` (`0`) | **`true` (`1.0`)** |
| Live `T4` Hydrated Lines | `0` | **`3`** |
| Live Gemini Re-Run (`T1`–`T6`) | `5 / 6` OK (`$0.000649`) | **`5 / 6` OK (`2,234` tok, `$0.000553`)** |
| `compile_applet` | PASS | **PASS** |
| `lint_applet` | `topSingletons: 110 > 108` | Same pre-existing baseline only (`tsc`, syntax, boundaries all PASS) |

*Intentionally preserved items (2):*
1. **`HR3-02` (`hashrope.ts:formatHash61Hex`):** Length-16 digit-only hex parsing is explicitly required by `tests/hashrope-core.test.mjs:313` (`formatHash61Hex('0123456789012345') === '0123456789012345'`).
2. **`DB3-01` (`hashrope.ts` / `feavl.ts` 2-symbol overlap):** Re-exporting from `feavl.ts` inside `hashrope.ts` would introduce a circular dependency prohibited by `check-boundaries.mjs`.

