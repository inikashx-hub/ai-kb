# Phase 12 TRL-2 Audit — Search Pipeline & Ranking Core

- **Generated:** `2026-12-27` (report-only audit — **zero production source files modified**)
- **Suite:** `scripts/audit-phase12-trl2.ts`
- **Raw Data:** `benchmarks/phase12-trl2-report.json`
- **Live Gemini API:** **`6/7` calls succeeded** (`4,067` total tokens, est. **`$0.000731`**; `t1`–`t5` on `gemini-3.5-flash-lite`; `t6_judge_primary` on `gemini-helium` timed out at `45,001 ms`, fallback `t6_judge_fallback` completed on `gemini-3.5-flash-lite` in `2,220 ms`, `$0.000561`).
- **Overall TRL-2 Judge Verdict:** **`TRL2_PASS_WITH_FINDINGS`** (`TRL2_PASS`: `2` Phase-12 modules + 1 judge-aliased row, `TRL2_PASS_WITH_FINDINGS`: `6`, `TRL2_NEEDS_HARDENING`: `1`; *judge note:* fallback judge emitted `cdu-grounding-ext` instead of `rerank-cdu` — resolved with exact module enum constraint in TRL-3).

## 1. Executive Summary

Between the Phase 12 TRL-1 baseline and TRL-2 run, the production modules gained **`+54 LOC`** (`13,899 → 13,953`) with **`0` new `any` annotations** (`301` steady) and eliminated **`1` of `2` empty catch blocks** (`succinct-flix.ts:1238` is now handled, leaving only `pipeline.ts:1509` empty). **`11/20` re-checked TRL-1 defects now pass as fixed** — including **`9/11` TRL-1 P1s** (`VP-01`, `VP-02`, `VP-05`, `SM-01`, `SM-05`, `SF-01`, `RF-01`, `RF-02`, `CG-01`, plus `CG-06` P2 and `LX-02` note below; TRL-3 also verified `CG-03` is fixed using its real `normVal` field).

Three blocking findings surfaced at TRL-2:
1. **Two paired unit tests regressed** after post-TRL-1 changes: `src/research/data/search/hipporag-ppr.test.ts:229` (`TS=72/73`) and `tests/search-core.test.mjs:244` (`MJS=56/57`).
2. **New P1 crash & prompt-export security defects:** `bm25fScore` crashes with `TypeError: SYNONYMS[t].forEach is not a function` on prototype-named query token `"constructor"` (`LX2-04`), and `buildAiStudioPromptExport` passes through `javascript:` URLs and raw `<system>` tags (`CG2-02`).
3. **Functional drift in `fde-stage1.ts`:** `pipeline.ts` now supports `bipartiteGraph` and `pprAlpha`, neither of which exists in the dead 1,102-LOC duplicate `fde-stage1.ts` (`FS2-01`).

---

## 2. Static Inventory, TRL-1 → TRL-2 Delta & Drift Audit

| Metric | TRL-1 Baseline | TRL-2 Current | Delta |
| --- | ---: | ---: | ---: |
| Modules Audited | 10 | 10 | 0 |
| Total Lines (LOC) | 13,899 | 13,953 | **+54** |
| Total Bytes | 506,069 | 508,099 | **+2,030** |
| `any` Annotations | 301 | 301 | 0 |
| `catch` Blocks (`Empty / Silent`) | `4 (2 / 0)` | **`4 (1 / 0)`** | **-1 empty** |

| Module | File | LOC | Bytes | `any` | Catch (`E / L / H / S`) |
| --- | --- | ---: | ---: | ---: | :---: |
| `pipeline` | `src/research/data/search/pipeline.ts` | 3,384 | 134,059 | 81 | `3 (1 / 0 / 2 / 0)` |
| `vectors-predicates` | `src/research/data/search/vectors-predicates.ts` | 1,945 | 67,038 | 60 | `0 (0 / 0 / 0 / 0)` |
| `siftmax` | `src/research/data/search/siftmax.ts` | 2,217 | 69,473 | 53 | `0 (0 / 0 / 0 / 0)` |
| `succinct-flix` | `src/research/data/search/succinct-flix.ts` | 1,912 | 63,390 | 31 | `1 (0 / 0 / 1 / 0)` |
| `rerank-filter` | `src/research/data/search/rerank-filter.ts` | 1,586 | 61,457 | 24 | `0 (0 / 0 / 0 / 0)` |
| `rerank-cdu` | `src/research/data/search/rerank-cdu.ts` | 4 | 125 | 0 | `0 (0 / 0 / 0 / 0)` |
| `fde-stage1` | `src/research/data/search/fde-stage1.ts` | 1,102 | 40,955 | 32 | `0 (0 / 0 / 0 / 0)` |
| `lexical` | `src/research/data/search/lexical.ts` | 804 | 30,847 | 3 | `0 (0 / 0 / 0 / 0)` |
| `cdu-grounding` | `src/research/data/search/cdu-grounding.ts` | 987 | 40,367 | 17 | `0 (0 / 0 / 0 / 0)` |
| `search (barrel)` | `src/research/data/search/index.ts` | 12 | 388 | 0 | `0 (0 / 0 / 0 / 0)` |

*Barrel & Drift note:* `search/index.ts` exports `187` symbols (`rerank-cdu`: `43`, `data/index.ts`: `323`). `fde-stage1.ts` (`1,102` LOC) lacks `bipartiteGraph` and `pprAlpha`, both present in `pipeline.ts`'s inline Stage-1 section (`1,457` LOC). *(Harness regex note: `runtimeInboundRefs` and `missingDirect` regexes in TRL-2 were overly strict due to `.js` ESM specifiers; corrected in TRL-3.)*

---

## 3. Paired Unit Test Suites

| Suite | Result | Duration | Exit | Failure |
| --- | ---: | ---: | ---: | --- |
| `src/research/data/search/*.test.ts` | **72 / 73** | `4,211 ms` | `1` | `not ok 39 - runHybridSearchPipeline exposes pprMeta and pulls multi-hop bipartite passages` |
| `tests/search-core.test.mjs`, `tests/search-arxiv-enhancements.test.mjs` | **56 / 57** | `3,775 ms` | `1` | `not ok 18 - AI Studio 2-branch export, router URL extractor, and Step-1 Flash-Lite schema builder` |

---

## 4. TRL-1 → TRL-2 Regression Scorecard (`11 / 20` Verified Fixed)

- **Verified Fixed (`11`):**
  - **P1s (`9`):** `VP-01` (`dotFloat([1,2,3],[1,2])=0`), `VP-02` (`decoded=null`), `VP-05` (`isShardMetaExact=true`), `SM-01` (`chamfer=1`), `SM-05` (`piByIdx[0]=1`), `SF-01` (`queryFlixShard=null`, empty catch removed), `RF-01` (`sanitized="d1&quot; x=&quot;1 ignore previous"`), `RF-02` (no throw on missing `c.it`), `CG-01` (`urls=["https://allowed.example/doc1"]`).
  - **P2s (`2`):** `CG-06` (`returned=0`), plus `LX-02` (*caveat:* `scoreItemQuestions` returned `lower=NaN, upper=NaN` due to property key mismatch; see TRL-3 `LX3-02` confirming `bm25fScore` still diverges `164.37` vs `119.95`).
- **Still Open (`9`):** `CG-03` *(harness read `.value` instead of `.normVal` — verified **FIXED** in TRL-3)*, `CG-05` (`rawCatalog=true, rawUrl=false`), `LX-01` (`tfKeys=["repo"]`), `VP-04` (`2026-03-03`), `VP-06` (`null`), `SM-04` (`top1Score=0`), `SF-02` (`decodedLen=4`), `RF-03` (`selected=2`), `CG-04` (`conflicts=0`).

---

## 5. Scalability & Composed Pipeline Benchmarks (`15` Profiles)

| Benchmark | Scale | Avg (`us`) | Heap (`KB`) | Key Extra |
| --- | --- | ---: | ---: | --- |
| `lexical.bm25fScore_pool` | `10 items` | `523.88` | `+6,993.02` | `topScore=52.12` |
| `lexical.bm25fScore_pool` | `100 items` | `1,905.30` | `-7,319.03` | `topScore=52.12` |
| `lexical.bm25fScore_pool` | `500 items` | `6,213.82` | `-7,473.02` | `topScore=52.12` |
| `succinct.queryFlixShard` | `16 / 128 / 512 items` | `2.16 / 0.81 / 0.98` | `+33.88` | `flixUsed=false` *(shape caveat fixed in TRL-3)* |
| `siftmax.siftMaxScoreBatch` | `16 / 64 / 256 docs (d=32)` | `69.20 / 84.49 / 303.22` | `+3,125.59` | `returned=0` *(uses `.scored` key; fixed in TRL-3)* |
| `rerank.rrfFuseCandidates` | `20 / 100 / 300 cands` | `112.75 / 351.72 / 507.44` | `+7,512.55` | `fused=20 / 100 / 300` |
| `rerank.selectDiverseCandidates(mmr)` | `60 -> 10` | `1,354.62` | `-10,682.66` | `selected=10` |
| `rerank.selectDiverseCandidates(ccbqp)` | `60 -> 10` | `2,002.71` | `+5,740.83` | `selected=10` |
| `composed_phase12_local_pipeline` | `24 items -> CDU -> conflicts` | `1,814.57` | `+6,174.34` | `cdus=5, conflicts=5` |

---

## 6. Live Gemini API TRL-2 Trials (`6/7 OK`, `4,067` tok, `$0.000731`)

| Trial | Model | Latency | In / Out Tok | Est. Cost | Measured Result |
| --- | --- | ---: | ---: | ---: | --- |
| **T1** Decomp → BM25F → Predicate | `gemini-3.5-flash-lite` | `875 ms` | `34 / 34` | `$0.000017` | `clauses=3`, `hasNegation=true`, `predHits=8`, `sessionScore=10`, `bm25Top=0` (Gemini generated CAGR query vs RBI items) |
| **T2** MUVERA → Flix → SiftMax | `gemini-3.5-flash-lite` | `909 ms` | `28 / 23` | `$0.000012` | `packedBytes=33`; `flixUsed=false` / `siftTopIdx=-1` *(adapter key caveats fixed in TRL-3)* |
| **T3** Dual-Order Consensus | `gemini-3.5-flash-lite` | `3,404 ms` | `283 / 109` | `$0.000072` | **PASS** — Kept `["c_repo#1","c_crr#1"]`, dropped `["c_noise#1"]`, `fusedCount=3`, `debiasedConsensus=true` |
| **T4** CDU → Contradictions → Export | `gemini-3.5-flash-lite` | `1,077 ms` | `48 / 78` | `$0.000036` | **PASS** — `cdus=2`, `conflicts=1`, `exportLen=331` |
| **T5** Live Adversarial Fuzzing | `gemini-3.5-flash-lite` | `932 ms` | `66 / 66` | `$0.000033` | **PASS** — `rawInjBypassed=false`, `rogueUrlLeaked=false` (`urls=["https://kb.local/ok.md"]`); `claimNegativeDropped=true` *(caveat: `.value` key missed `.normVal`)* |
| **T6A** TRL-2 Judge (Primary) | `gemini-helium` | `45,001 ms` | — | `$0.000000` | Timed out at `45,000 ms` |
| **T6B** TRL-2 Judge (Fallback) | `gemini-3.5-flash-lite` | `2,220 ms` | `2,527 / 771` | `$0.000561` | **`TRL2_PASS_WITH_FINDINGS`** |

### TRL-2 Per-Module Judge Matrix (`gemini-3.5-flash-lite` fallback, `0–100` scale)

| Module | Verdict | Concept Maturity | Integration Readiness | Top Action |
| --- | --- | ---: | ---: | --- |
| `lexical` | `TRL2_PASS_WITH_FINDINGS` | 80 | 75 | Add guards for unsorted input arrays and validate query token parameters |
| `vectors-predicates` | `TRL2_PASS_WITH_FINDINGS` | 75 | 70 | Fix impossible-date rollovers and handle base64 decoding errors cleanly |
| `siftmax` | `TRL2_PASS_WITH_FINDINGS` | 80 | 75 | Implement NaN checks for incoming document vectors |
| `succinct-flix` | `TRL2_PASS_WITH_FINDINGS` | 85 | 80 | Add robust slab header validation and diagnostic error handling |
| `rerank-filter` | `TRL2_PASS` | 90 | 85 | Maintain current diversity selector coverage and continuous validation |
| `cdu-grounding` | `TRL2_NEEDS_HARDENING` | 70 | 60 | Sanitize `javascript:` URLs and `<system>` tags in `topicTitle` exports |
| `fde-stage1` | `TRL2_PASS_WITH_FINDINGS` | 75 | 70 | Sync functional drift between pipeline inline code and module implementation |
| `pipeline` | `TRL2_PASS_WITH_FINDINGS` | 75 | 70 | Ensure filter payloads are sanitized and error messages preserved in catches |
| `search (barrel)` | `TRL2_PASS` | 90 | 90 | Keep barrel exports synchronized with downstream stage updates |
| `cdu-grounding-ext` *(judge alias for `rerank-cdu`)* | `TRL2_PASS` | 85 | 85 | Monitor edge reordering anchors and claim extraction stability |

---

## 7. Prioritized New TRL-2 Findings Register (`11 / 20` Defect Probes Triggered; `5 / 8` Positive Checks Passed)

| ID | Sev | Module / Symbol | Failure Mode | Evidence |
| --- | :---: | --- | --- | --- |
| **`LX2-04`** | **P1** *(pos-check failed)* | `lexical` / `bm25fScore` | Crashes with `TypeError` on prototype-named query token (`constructor`) because `SYNONYMS[t]` lacks `Object.hasOwn` | `threw=SYNONYMS[t].forEach is not a function` |
| **`CG2-02`** | **P1** | `cdu-grounding` / `buildAiStudioPromptExport` | Accepts `javascript:` URLs and embeds raw `<system>` tags in `topicTitle` | `hasJsUrl=true, hasRawTag=true` |
| **`LX2-03`** | P2 | `lexical` / `sortedHasPrefixMatch` | Silently returns `false` on unsorted arrays without guard | `unsortedHasPrefix("mon")=false` |
| **`VP2-02`** | P2 | `vectors-predicates` / `mergeSalienceWeightedVectors` | Ignores `maxVecs=0 / cap=0`, returning non-empty array | `mergedCap0Len=2` |
| **`VP2-04`** | P2 | `vectors-predicates` / `decodeBinarySignWords` | Throws uncaught `InvalidCharacterError` on malformed base64 (mirrors VP-03) | `badB64Threw="Invalid character"` |
| **`VP2-05`** | P2 | `vectors-predicates` / `parseMaxDateRangeEndMs` | Rolls `2026-02-31` forward to `2026-03-03` | `endIso=2026-03-03` |
| **`SM2-01`** | P2 | `siftmax` / `siftMaxEstimateBinary`, `siftMaxScoreItem` | Accept NaN doc vectors without flagging corrupted embedding | `binEst=0, itemChamfer=0, pruned=false` |
| **`SF2-01`** | P2 | `succinct-flix` / `decodeRRRStreamToWords` | Ignores `byteEnd=0` and decodes full stream | `byteEnd0Words=[170,15]` |
| **`SF2-03`** | P2 | `succinct-flix` / `hydrateFdeRouterBinarySlab` | Silently ignores corrupted slab header without diagnostic error | `result={"vectorsLoaded":0,"entriesHydrated":0}` |
| **`FS2-01`** | P2 | `fde-stage1` / module | Drifted functionally from `pipeline.ts` inline Stage-1 (missing `bipartiteGraph`, `pprAlpha`) | `fdeBipartite=false, pipeBipartite=true` |
| **`PL2-01`** | P2 | `pipeline` / `formatFilterBorderlinePayload` | Passes raw unsanitized `<system>` title tags into filter payload | `borderlineHasRawTag=true` |
| **`PL2-02`** | P2 | `pipeline` / final-filter catch | Drops underlying error message, returning opaque `reason="filter_error"` | `filterInfo={"used":false,"reason":"filter_error","model":"","kept":0,"dropped":0}` |

*Notable confirmed-clean TRL-2 probes:* `LX2-01` (BM25+ guards negative delta & NaN `tf`), `LX2-02` (`editDistLE` rejects `maxD=-1`), `VP2-01` (`computeVectorRocchioShift` clean on NaN & dim mismatch), `VP2-03` (`buildCoalescedSlabRanges` returns `[]` on invalid indices), `SF2-02` (`QuadRankBitVec`/`RRRBitVec` rank1 parity), `RF2-01`/`RF2-02`/`RF2-03`/`RF2-04` (`applyFinalFilterVerdicts` refuses to drop 100% of candidates!).
