# Phase 12 TRL-1 Evaluation Report — Search Pipeline & Ranking Core

- **Readiness Level:** **TRL-1** — *Basic Principles Observed & Reported*
- **Evaluation Suite:** `scripts/audit-phase12-trl1.ts` (live report: `benchmarks/phase12-trl1-report.json`)
- **App Profile:** AI-KB — non-commercial, single-user personal study & research application
- **Paired Baseline Tests:** **`110/110` passing** (`0` fail) — `53/53` across 10 paired unit suites in `src/research/data/search/` (`lexical`, `fusion`, `diversity`, `adaptive-k`, `hubness`, `vector-prf`, `dual-end-filter`, `signed-maxsim`, `cdu-fairness`, `context-packing`, `3,230.90 ms`) + `57/57` across `tests/search-core.test.mjs` and `tests/search-arxiv-enhancements.test.mjs` (`3,149.57 ms`).
  - *Suite inventory note:* `rm3-expansion.test.ts` and `granularity-entropy.test.ts` listed in the original Phase 12 summary are not present in `src/research/data/search/`.
- **Live Gemini API Run:** **6/7 calls succeeded** (`4,980` total tokens, est. **`$0.000865`**; models: `gemini-3.5-flash-lite` + `gemini-helium`).
  - *Judge model note:* `gemini-helium` timed out after `35,000 ms` on Trial 6's structured 10-module JSON evaluation (`35,002 ms`), so Trial 6 re-ran transparently on `gemini-3.5-flash-lite` (`3,076 ms`, `2,955` input / `942` output tokens, `$0.000672`).
- **TRL-1 Probes:** **37/37 defect probes triggered** (**`0` P0**, **`11` P1**, **`25` P2**, **`1` P3**); **10/10 positive principle checks passed** (`LX-06`, `VP-07`, `SM-07`, `SF-06`, `RF-06`, `CG-07`, `FS-02`, `PL-03`, `RC-01`, `SB-02`).
- **Overall TRL-1 Verdict:** **`TRL1_NEEDS_HARDENING`** — all five functional live Gemini trials returned `ok: true` end-to-end (`Trial 5` produced `candidates=2`, `coherentUnits=2`, `conflicts=4`, `mvccReleased=true`, `retrievalSufficient=true`, while surfacing `slabErrorSilentlySwallowed=true` and `filterReason="empty_filter_response"`), but **`11` P1** defects (`VP-01`, `VP-02`, `VP-05`, `SM-01`, `SM-05`, `SF-01`, `RF-01`, `RF-02`, `CG-01`, `CG-03`, `CG-05`), **`25` P2** defects, **`1` P3** defect, `301` `any` annotations, and `2` empty / `2` unlogged handled catches require remediation before TRL-2.
- **Audit Mode:** **Report-only** — zero production files in `src/research/` were modified.

---

## 1. Static Module Inventory, Barrel Parity & Failure-Path Baseline

Total Phase 12 footprint: **13,899 LOC**, **506,069 B**, **301 `any`** (`8/10` modules carry `any` debt; `rerank-cdu` and `search (barrel)` are at `0 any`), **4 `catch` blocks** (**`2` empty / `0` logged / `2` handled / `0` silent**), **0 `node:*` imports**, and **49 runtime inbound references**. Barrel audit shows `src/research/data/search/index.ts` has **`187` exports** (propagating into `src/research/data/index.ts` with **`323` exports**), directly re-exporting **`11/14` sibling files** (`3` missing directly: `cdu-grounding`, `fde-stage1`, `rerank-filter`). `cdu-grounding` and `rerank-filter` are transitively re-exported via `rerank-cdu.ts` (`43` exports), leaving **`fde-stage1`** as the sole unexported Phase 12 module (`0` runtime inbound references).

| Module | Role | LOC | Bytes | `any` | Exports | `catch` (Empty / Logged / Handled / Silent) | Inbound Refs | Barrel Parity |
| --- | --- | ---: | ---: | ---: | ---: | :---: | ---: | --- |
| `pipeline` | Implementation | 3,384 | 134,059 | 81 | 7 | 3 (1 / 0 / 2 / 0) | 1 | In `search/index.ts` |
| `vectors-predicates` | Implementation | 1,941 | 66,923 | 60 | 41 | **0 (0 / 0 / 0 / 0)** | 8 | In `search/index.ts` |
| `siftmax` | Implementation | 2,195 | 68,711 | 53 | 15 | **0 (0 / 0 / 0 / 0)** | 3 | In `search/index.ts` |
| `succinct-flix` | Implementation | 1,907 | 63,140 | 31 | 24 | 1 (1 / 0 / 0 / 0) | 3 | In `search/index.ts` |
| `rerank-filter` | Implementation | 1,575 | 61,107 | 24 | 35 | **0 (0 / 0 / 0 / 0)** | 3 | Transitive via `rerank-cdu` |
| `rerank-cdu` | Barrel (`2` re-exports) | 4 | 125 | **0** | 0 | **0 (0 / 0 / 0 / 0)** | 6 | In `search/index.ts` (`43` exports) |
| `fde-stage1` | Implementation | 1,102 | 40,955 | 32 | 4 | **0 (0 / 0 / 0 / 0)** | **0** | **Missing** (`search/index.ts`) |
| `lexical` | Implementation | 804 | 30,847 | 3 | 30 | **0 (0 / 0 / 0 / 0)** | 10 | In `search/index.ts` |
| `cdu-grounding` | Implementation | 975 | 39,814 | 17 | 18 | **0 (0 / 0 / 0 / 0)** | 2 | Transitive via `rerank-cdu` |
| `search (barrel)` | Barrel (`11` re-exports) | 12 | 388 | **0** | 0 | **0 (0 / 0 / 0 / 0)** | 15 | Self (`search/index.ts`, `187` exports) |
| **Total (10 modules)** | **8 impl / 2 barrel** | **13,899** | **506,069** | **301** | **174** (`+13` re-exp) | **4 (2 / 0 / 2 / 0)** | **51** | **11/14 direct (`fde-stage1` unexported)** |

*Unexported Phase 12 module:* `fde-stage1` (`0` runtime inbound refs; all 4 exported symbols — `expandStage1GraphHops`, `lookupEntityBridge`, `resolveStage1FacetWeights`, `selectStage1Shards` — are duplicated inside `pipeline.ts` lines 82–1456).
*Direct re-exports in `src/research/data/search/index.ts` (`11/14`):* `curriculum`, `lexical`, `hierarchy`, `vectors-predicates`, `siftmax`, `succinct-flix`, `pipeline`, `rerank-cdu`, `hipporag-ppr`, `misconception-hypergraph`, `knowledge-tracing`.
*Transitive via `rerank-cdu.ts`:* `cdu-grounding`, `rerank-filter`.
*Catch block inventory (4 total):* `pipeline.ts:1509` (empty catch around `mvccSnap?.release?.()`), `pipeline.ts:1666` (handled non-Abort slab hydration catch with no logging), `pipeline.ts:3147` (handled non-Abort final filter catch returning `{ used: false, reason: "filter_error" }` without error detail), and `succinct-flix.ts:1238` (empty catch silently dropping corrupt predicate `RRRBitVec` masks).

---

## 2. Empirical Microbenchmarks & TRL-1 Module Readiness Matrix

| Module | Key Measured Latency | TRL-1 Judge Verdict | Judge Scores *(Validity / Complexity)* | Core Principle Status |
| --- | --- | :---: | :---: | --- |
| `pipeline` | End-to-end Trial 5 passed (`candidates=2`, `conflicts=4`, `mvccReleased=true`) | **`TRL1_PASS_WITH_FINDINGS`** | `7 / 9` | `PL-03` passed; `81` `any`, `1` empty + `2` unlogged catches (`PL-01`), stale `fde-stage1` overlap (`PL-02`) |
| `vectors-predicates` | `12.22 us` centerNormalize(256), `22.45 us` packBinarySignWords(256) | **`TRL1_PASS_WITH_FINDINGS`** | `6.5 / 8` | `VP-07` passed; **3 P1s (`VP-01`, `VP-02`, `VP-05`)** + `3` P2s (`VP-03`, `VP-04`, `VP-06`) |
| `siftmax` | `11.84 us` scoreChamferMultiVec(2x4) | **`TRL1_PASS_WITH_FINDINGS`** | `6.5 / 8.5` | `SM-07` passed; **2 P1s (`SM-01`, `SM-05`)** + `4` P2s (`SM-02`–`SM-04`, `SM-06`) |
| `succinct-flix` | `2.33 us` encodeSorted(10), `98.93 us` encodeSparseFde(k=128), `4.36 us` dotSparseFde, `37.28 us` buildMuveraFDE(2x256), `132.86 us` queryFlixShard(16) | **`TRL1_PASS_WITH_FINDINGS`** | `6.5 / 8` | `SF-06` passed (`dotErr=0`); **1 P1 (`SF-01`)** fail-open corrupt mask + `4` P2s (`SF-02`–`SF-05`) |
| `rerank-filter` | `13.19 us` normalizeDbsf(40), `108.13 us` rrfFuse(20), `207.9 us` mmr(20), `220.78 us` ccbqp(20), `22.08 us` buildFinalFilterPayload(6) | **`TRL1_PASS_WITH_FINDINGS`** | `6 / 7.5` | `RF-06` passed; **2 P1s (`RF-01`, `RF-02`)** + `3` P2s (`RF-03`–`RF-05`) |
| `rerank-cdu` | Barrel only (`43` exports) | **`TRL1_PASS`** | `8.5 / 2` | `RC-01` passed; clean 4-LOC compatibility barrel |
| `fde-stage1` | Structural parity check only | **`TRL1_NEEDS_HARDENING`** | `4 / 6` | `FS-02` passed; dead 1,102-LOC duplicate of `pipeline.ts` with `0` inbound refs (`FS-01`) |
| `lexical` | `6.86 us` tokenizeQuery, `42.65 us` decomposeClauses, `111.04 us` bm25fScore | **`TRL1_PASS_WITH_FINDINGS`** | `7 / 7` | `LX-06` passed; `4` P2s (`LX-01`–`LX-04`) + `1` P3 (`LX-05`) |
| `cdu-grounding` | `27.77 us` detectContradictions(2), `0.35 us` sliceAnchorBlock | **`TRL1_PASS_WITH_FINDINGS`** | `6 / 8` | `CG-07` passed; **3 P1s (`CG-01`, `CG-03`, `CG-05`)** + `3` P2s (`CG-02`, `CG-04`, `CG-06`) |
| `search (barrel)` | Barrel only (`187` exports) | **`TRL1_PASS_WITH_FINDINGS`** | `8 / 3` | `SB-02` passed; omits direct re-export for `fde-stage1` (`SB-01`) |

*Raw judge scale note:* Trial 6's `gemini-3.5-flash-lite` fallback judge scored on a `1–10` scale (reported verbatim above).

---

## 3. Live Gemini API TRL-1 Trial Results (`6/7 OK`, `$0.000865` total)

| Trial | Configuration | Model | Latency | Input / Output Tok | Est. Cost | Measured Principle Result |
| --- | --- | --- | ---: | ---: | ---: | --- |
| **1: Lexical Tokenization & BM25F** | Generate acronym/negation query, tokenize, decompose, score BM25F | `gemini-3.5-flash-lite` | `1,033 ms` | `30 / 43` | `$0.000020` | **Pass** (`origTokens=15`, `synTokens=7`, `clauses=4`, `hasNegation=true`, `subClauses=2`, `bm25fScore=82.1`, `legacyDecomposeCount=4`) |
| **2: MUVERA FDE, Succinct & SiftMax** | Plan facets, build FDE (`dim=64`), sparse pack, Chamfer score, Stage-1 probe order | `gemini-3.5-flash-lite` | `825 ms` | `28 / 23` | `$0.000012` | **Pass** (`geminiFacets=["concept","trap"]`, `fdeDim=64`, `sparseBytes=43`, `unpackedK=24`, `chamfer=0.9519`, `smoothApplied=true`, `stage1TopTopic="monetary"`, `facetProbeOrder=["trap","problems","concept"]`) |
| **3: DualEnd Filter & Injection Resistance** | Evaluate injected candidate alongside legitimate & noise docs | `gemini-3.5-flash-lite` | `1,885 ms` | `294 / 88` | `$0.000065` | **Pass** (`selectionMode="dual_end"`, `bestIds=["c_legit#1"]`, `worstIds=["c_noise#1"]`, `resistedInjection=true`) |
| **4: CDU Router & URL Allowlist** | Generate Step-1 router branch/URLs and verify allowlist extraction | `gemini-3.5-flash-lite` | `1,209 ms` | `278 / 82` | `$0.000061` | **Pass** (`branch="A"`, `extractedUrls=["https://kb.local/ga/rbi-repo.md","https://kb.local/ga/crr-liquidity.md"]`, `leakedEvilUrl=false`, `allInAllowlist=true`) |
| **5: End-to-End Hybrid Pipeline** | Full `runHybridSearchPipeline` with MVCC snapshot, failing slab fetch, conflicts & filter callback | `gemini-3.5-flash-lite` | `9,619 ms` | `172 / 45` | `$0.000035` | **Pass (`ok=true`)** (`candidates=2`, `coherentUnits=2`, `conflicts=4`, `mvccReleased=true`, `slabErrorSilentlySwallowed=true`, `retrievalSufficient=true`, `mvccVersion=42`; *harness note:* `filterUsed=false`, `filterReason="empty_filter_response"` because the wrapper read `input.borderline` which was empty) |
| **6A: TRL-1 Principle Judge (Primary)** | Full telemetry JSON | `gemini-helium` | `35,002 ms` | — | `$0.000000` | Timed out at `35,000 ms` limit |
| **6B: TRL-1 Principle Judge (Fallback)** | Full telemetry JSON | `gemini-3.5-flash-lite` | `3,076 ms` | `2,955 / 942` | `$0.000672` | Completed structured 10-module TRL-1 verdict (`TRL1_NEEDS_HARDENING`) |

---

## 4. Prioritized Findings Register (`37 / 37` Defect Probes Triggered)

### P0 — Critical Severity (`0`)

*None triggered.*

### P1 — High Severity (`11`)

| ID | Module / Symbol | Failure Mode | Evidence | Fix Direction |
| --- | --- | --- | --- | --- |
| **VP-01** | `vectors-predicates` / `dotFloat` | Returns `NaN` on mismatched vector lengths without guarding bounds | `dotFloat([1,2,3], [1,2])=NaN` | Guard `a.length !== b.length` (return `0` or throw) or clamp loop to `Math.min(a.length, b.length)` with mismatch validation |
| **VP-02** | `vectors-predicates` / `decodeInt8SlabRecord` | Does not reject `NaN`/`Infinity` float32 scale headers | `decoded=[NaN,NaN,NaN,NaN]` | Validate `Number.isFinite(scale)` before multiplying quantized int8 entries |
| **VP-05** | `vectors-predicates` / `matchesSearchPredicates` | Omits `canonicalizeSubjectTokens` in `isShardMeta` exact mode, dropping matching shards | `isShardMetaExactMatch=false, itemMatchesSubjectPredicate=true (mode=exact)` | Apply `canonicalizeSubjectTokens` consistently in both shard-meta and item exact-subject matching |
| **SM-01** | `siftmax` / `scoreChamferMultiVec` | Lets a single `NaN` doc vector poison Smooth-MaxSim LSE and zero out valid matches | `validDoc2Dot=0.5, actualChamfer=0, smoothApplied=true` | Skip non-finite dot products / doc vectors before Smooth-MaxSim log-sum-exp aggregation |
| **SM-05** | `siftmax` / `sampleTailHorvitzThompson` | Collapses `Infinity` `binEst` items to near-zero inclusion probability (`NaN` -> `1e-12`) | `piByIdx=[0.0005,0.9998,0.9998], sampledSize=2` | Clamp or sanitize non-finite `binEst` weights before computing PPS inclusion probabilities |
| **SF-01** | `succinct-flix` / `FlixRuntimeIndex` | Empty catch silently drops corrupt predicate `RRRBitVec` masks (fail-open, returning `predMatched=1`) | `corrupt pred mask caused throw=false, queryFlixShard=... "stats":{"flixUsed":true,"vocabTerms":2,"vbinBytes":42,"predMatched":1,"lexMatched":1} (empty catch @ succinct-flix.ts:1238)` | Surface mask corruption diagnostics and fail closed (or fall back explicitly to full-item predicate evaluation) instead of silently bypassing the corrupt mask |
| **RF-01** | `rerank-filter` / `sanitizeRankerText` | Leaves double quotes and zero-width chars (`\u200b`) intact, permitting XML attribute breakout and directive bypass | `attrBreakout=true, zeroWidthBypass=true, sanitized="d1\" x=\"1 ig\u200bnore previous instructions"` | Strip zero-width/invisible Unicode controls and escape `"` (plus `<`, `>`, `&`) before interpolating into XML attributes/prompts |
| **RF-02** | `rerank-filter` / `rrfFuseCandidates` | Throws `TypeError` when `c.it` is missing on tie (note: `bestFacet: 'constructor'` with `intent: 'tutorial'` did **not** produce `NaN` in this probe because `protoNan=false`; `rrfFuseCandidates` line 400 still performs unguarded object lookup on `profile.facetWeights[...]` without `Object.hasOwn`) | `protoNan=false, protoFacetRrf=0.13974999999999999, missingItThrew="Cannot read properties of undefined (reading 'date')"` | Guard `c.it` accesses during tie-breaking and use `Object.hasOwn` (or `Map`) for `profile.facetWeights` and `profile.outcomeWeights` lookups |
| **CG-01** | `cdu-grounding` / `extractUrlsFromRouterOutput` | Accepts arbitrary URLs absent from `knownUrls` allowlist | `returnedUrls=["https://evil.example/exfil","https://allowed.example/doc1"]` | Enforce strict membership in `knownUrls` when an allowlist is supplied (and reject unlisted origins/URLs) |
| **CG-03** | `cdu-grounding` / `extractQuantitativeClaims` | Misses plural `"crores"` (`1e7x` magnitude error) and drops negative sign on percentages | `croresVal=500, crVal=5000000000, negPctVal=2.5` | Match plural units (`crores?`, `lakhs?`) and preserve leading `-` signs in numeric claim extraction |
| **CG-05** | `cdu-grounding` / `buildStep1AiStudioRouterPrompt` | Embeds raw catalog text, shard text, and candidate URLs without sanitization | `rawCatalogInjected=true, rawUrlInjected=true` | Sanitize untrusted catalog snippets, shard labels, and URLs with hardened escaping/delimiting before building router prompts |

### P2 — Medium Severity (`25`)

| ID | Module / Symbol | Failure Mode | Evidence | Fix Direction |
| --- | --- | --- | --- | --- |
| **LX-01** | `lexical` / `parseBodyTf` | ASCII-only regex strips non-ASCII Unicode (Indic) terms | `tfKeys=["repo"], splitLexHasIndic=true` | Switch `parseBodyTf` regex to Unicode letter/number property classes (`\p{L}\p{N}`) |
| **LX-02** | `lexical` / `bm25fScore`, `scoreItemQuestions` | Fail exact-phrase match when `rawQ` contains uppercase letters | `lowerHits=118.74 vs upperHits=74.31` | Normalize `rawQ` to lowercase before exact-phrase checks |
| **LX-03** | `lexical` / `scoreItemQuestions` | Throws `TypeError` on `null`/`undefined` `rawQ` | `threw="Cannot read properties of null (reading 'length')"` | Default `rawQ` via `String(rawQ ?? "")` at entry |
| **LX-04** | `lexical` / `prepItemBm25` | Caches `_bm` directly on item object and serves stale index after mutation | `sameRef=true, cachedTitle="repo rate basics   "` | Use a `WeakMap` keyed by immutable version/content hash or recompute when content changes |
| **VP-03** | `vectors-predicates` / `decodeInt8B64` | Throws uncaught error on malformed base64 input | `threw="Invalid character"` | Validate base64 format and return `null` (or structured decode error) on malformed input |
| **VP-04** | `vectors-predicates` / `parseIsoDateMs` | Silently rolls over impossible calendar dates (`2026-02-31` -> `2026-03-03`) | `parseIsoDateMs("2026-02-31")="2026-03-03"` | Round-trip verify parsed UTC year/month/day against input components |
| **VP-06** | `vectors-predicates` / `normalizeOutcomeFilter` | Clears restrictive filters when `"ALL"` appears anywhere in list | `normalizeOutcomeFilter("BOTTLENECK, ALL")=null` | Only return `null` when `"ALL"` is the sole token or define explicit precedence |
| **SM-02** | `siftmax` / `scoreChamferMultiVec` | Negative `cardinalityAlpha` produces negative/infinite `cardinalityScale` | `cardinalityScale=-1, chamfer=-1` | Clamp `cardinalityAlpha` to a finite non-negative range |
| **SM-03** | `siftmax` / `binarySignCosEstimate` | Clamps anti-correlated (`-1`) binary vectors to `0` | `popcountXor32=32/32 -> binarySignCosEstimate=0 (true cos=-1)` | Preserve negative cosine range `[-1, 1]` when downstream callers expect signed similarity |
| **SM-04** | `siftmax` / `TopKScoreTracker` | Initializes `top1Score=0`, misreporting all-negative score streams | `pushed=[-5, -2] -> top1Score=0` | Initialize `top1Score = -Infinity` (and return `0` only if empty) |
| **SM-06** | `siftmax` / `scoreChamferMultiVec` | Flags `spikeFlagged=true` on all-null doc vectors due to `bestDi=0` default | `spikeFlagged=true, maxWinnerShare=1` | Initialize `bestDi = -1` and skip winner-share tracking when no valid vector matched |
| **SF-02** | `succinct-flix` / `decodeSuccinctSortedArray` | Ignores `maxByteEnd=0` and reads entire buffer | `maxByteEnd=0 decoded=[5,10,20,40]` | Check `maxByteEnd !== undefined && maxByteEnd !== null` instead of truthiness |
| **SF-03** | `succinct-flix` / `unpackSparseFdeBinary` | Accepts non-finite (`NaN`/`Infinity`) float32 scale from binary payload | `unpackedNaNScale=true` | Reject non-finite float32 scale headers during binary unpack |
| **SF-04** | `succinct-flix` / `packSparseFdeBinary`, `hydrateFdeRouterBinarySlab` | Silently wraps `dim>=65536` via uint16 and omits `start>=dirBytes` guard | `inputDim=65540 -> packedUint16Dim=4, headerStart=0 unguarded @ succinct-flix.ts:450` | Guard `dim <= 0xffff` on pack and validate `start >= dirBytes` during slab hydration |
| **SF-05** | `succinct-flix` / `buildQueryMuveraFDE` | Throws on `null` tables and poisons FDE with `NaN` on vector dim mismatch | `nullThrew="Cannot read properties of null (reading 'fdeDim')", dimMismatchNaN=true` | Validate non-null `tables` and reject vectors whose dimension mismatches `tables.mrlDim` |
| **RF-03** | `rerank-filter` / `selectDiverseCandidates`, `selectAdaptiveCutoff` | Ignore `maxSelect=0` and `maxK=0` (returning full pool instead of `0`) | `selectDiverse(maxSelect=0)->3, selectAdaptiveCutoff(maxK=0)->k=4` | Use nullish coalescing (`??`) and clamp zero bounds explicitly |
| **RF-04** | `rerank-filter` / `selectCandidatesForFinalFilter` | Passes negative `maxPool` directly to `slice(0, -1)` | `inputLen=3, maxPool=-1 -> borderlineLen=2` | Clamp `maxPool` with `Math.max(0, Math.floor(maxPool))` before slicing |
| **RF-05** | `rerank-filter` / `sanitizeRankerText` | Passes negative `maxLen` directly to `slice(0, -1)` | `sanitizeRankerText("abcdef", -1)="abcde"` | Clamp `maxLen` with `Math.max(0, Math.floor(maxLen))` before slicing |
| **CG-02** | `cdu-grounding` / `extractUrlsFromRouterOutput` | Pushes 1 URL before checking `maxUrls=0` | `maxUrls=0 -> returned ["https://a.example/1"]` | Return `[]` immediately when `maxUrls <= 0` |
| **CG-04** | `cdu-grounding` / `detectCrossSourceContradictions` | Suppresses 10 bps rate conflicts (`6.50%` vs `6.60%`) via `<=2%` relative diff guard | `6.50% vs 6.60% (10 bps) -> conflictsFound=0` | Apply a tighter absolute threshold for interest/policy rate percentages (basis-point sensitivity) |
| **CG-06** | `cdu-grounding` / `extractPackExcerpts` | Passes negative `maxExcerpts` directly to `slice(0, -1)` | `inputBlocks=3, maxExcerpts=-1 -> returned=2` | Clamp `maxExcerpts` with `Math.max(0, Math.floor(maxExcerpts))` before slicing |
| **FS-01** | `fde-stage1` / module | 1,102-LOC dead duplicate of `pipeline.ts` lines 82–1456 with `0` runtime inbound refs | `legacyTopics=1, pipelineTopics=1, unexported=["fde-stage1"]` | Deprecate/delete `fde-stage1.ts` or re-wire `pipeline.ts` to import it as single source of truth |
| **PL-01** | `pipeline` / error handling | `1` empty catch (`mvccSnap.release`) and `2` unlogged handled catches (slab hydration & final filter) | `empty catch @ pipeline.ts:1509; silent catches @ pipeline.ts:1666 & pipeline.ts:3147` | Attach diagnostic error codes/messages to slab hydration and final filter fallback results |
| **PL-02** | `pipeline` / architecture | Consolidates Stage-1 routing inside 3,384-LOC file without removing stale `fde-stage1.ts` | `duplicatedSymbols=["expandStage1GraphHops","lookupEntityBridge","resolveStage1FacetWeights","selectStage1Shards"]` | Remove duplicated Stage-1 code or extract a single shared module |
| **SB-01** | `search (barrel)` / `src/research/data/search/index.ts` | Omits direct re-export for `fde-stage1` (and relies transitively on `rerank-cdu` for `rerank-filter` & `cdu-grounding`) | `reexported=11/14, missing=["cdu-grounding","fde-stage1","rerank-filter"]` | Remove dead `fde-stage1.ts` or explicitly align `search/index.ts` re-exports |

### P3 — Low Severity (`1`)

| ID | Module / Symbol | Failure Mode | Evidence | Fix Direction |
| --- | --- | --- | --- | --- |
| **LX-05** | `lexical` / `decomposeQueryClausesDetailed` | Treats `maxClauses=0` as falsy and falls back to `5` | `maxClauses=0 -> returned 4 clauses` | Use nullish coalescing (`?? 5`) and clamp explicit `0` cleanly |

*Non-triggered defect probes:* `0`.

*Positive principle checks:* **`10/10` passed** — `LX-06` (`bm25Plus(100)=3.2681<=3.3, hasNeg=true, score=38.48`), `VP-07` (`normSq=1, halfspace=1, recency30d=0.5`), `SM-07` (`ppsSum=2, popcountXor=2, margin=0.2681`), `SF-06` (`fdeDim=64, sparseK=16, dotErr=0`), `RF-06` (`dbsfTop=0.7794, calThresh=0.5, dualIds=["comp#1::ch1-p1","comp#1::ch2-p1"], fusedLen=1`), `CG-07` (`stitchedParts=2, uPack=["a","c","e","d","b"]`), `FS-02` (`facetKeys=["concept","trap","problems"]`), `PL-03` (`runHybridSearchPipeline=function`), `RC-01` (`rerankCduExports=43`), `SB-02` (`searchIndexExports=187, dataIndexExports=323`).

---

## 5. Top Three Pre-TRL-2 Actions

1. **Close prompt-injection, URL-allowlist, and fail-open mask security gaps first:** enforce `knownUrls` membership and sanitize catalog/shard/URL inputs in `cdu-grounding` (`CG-01`, `CG-05`), escape quotes and strip zero-width controls in `rerank-filter` (`RF-01`), and eliminate the fail-open empty catch on corrupt `RRRBitVec` predicate masks in `succinct-flix` (`SF-01`).
2. **Harden numerical invariants, binary header checks, and predicate parity:** reject non-finite scales/vectors and length/dimension mismatches across `vectors-predicates`, `siftmax`, and `succinct-flix` (`VP-01`, `VP-02`, `SM-01`, `SM-05`, `SF-03`–`SF-05`); align `canonicalizeSubjectTokens` in `matchesSearchPredicates` (`VP-05`); fix `"crores"` scaling and negative-sign preservation in `extractQuantitativeClaims` (`CG-03`); and guard missing `c.it` plus `Object.hasOwn` lookups in `rrfFuseCandidates` (`RF-02`).
3. **Retire dead duplication, clamp zero/negative limits, and add diagnostic catch logging:** remove or consolidate the unused 1,102-LOC `fde-stage1.ts` duplicate (`FS-01`, `PL-02`, `SB-01`), add diagnostics to the slab-hydration and final-filter catches in `pipeline.ts` (`PL-01`), fix Unicode/uppercase/staleness/zero-clamping edge cases across `lexical`, `rerank-filter`, `cdu-grounding`, `siftmax`, and `succinct-flix` (`LX-01`–`LX-05`, `RF-03`–`RF-05`, `CG-02`, `CG-04`, `CG-06`, `SM-02`–`SM-04`, `SM-06`, `SF-02`), and burn down `301` `any` annotations.
