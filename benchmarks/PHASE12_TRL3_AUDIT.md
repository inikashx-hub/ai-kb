# Phase 12 TRL-3 Evaluation Report — Search Pipeline & Ranking Core

- **Readiness Level:** **TRL-3** — *Analytical & Experimental Critical Function / Proof of Concept*
- **Evaluation Suite:** `scripts/audit-phase12-trl3.ts` (raw data: `benchmarks/phase12-trl3-report.json`)
- **Generated At:** `2026-12-28T06:53:46Z` (report-only audit — **zero production source files modified**)
- **App Profile:** AI-KB — non-commercial, single-user personal study & research application
- **Paired Unit Test Suites:** **`128 / 130` passing** (`TS=72/73` in `4,019 ms`, `MJS=56/57` in `3,798 ms`; `2` pre-existing regressions noted in Section 4).
- **Barrel Integrity:** Zero `undefined` runtime exports across `search/index.ts` (`187` exports), `rerank-cdu.ts` (`43` exports), and `data/index.ts` (`323` exports). `search/index.ts` directly re-exports `11/14` sibling `.js` ESM modules (`cdu-grounding` and `rerank-filter` transitive via `rerank-cdu.js`; **`fde-stage1`** remains unexported).
- **Prior Regression Re-Verification:**
  - **TRL-1 P1s:** **`10 / 11` FIXED (`90.9%`)** — `VP-01`, `VP-02`, `VP-05`, `SM-01`, `SM-05`, `SF-01`, `RF-01`, `RF-02`, `CG-01`, and **`CG-03`** (`crNormVal=5000000000`, `pctNormVal=-2.5`). Only **`CG-05`** (`rawCatalog=true, rawUrl=false`) remains open among TRL-1 P1s.
  - **TRL-1 P2s spot-checked (9):** `1/9` fixed (`CG-06`), `8/9` open (`LX-01`, `LX-02` confirmed via `LX3-02`, `VP-04`, `VP-06`, `SM-04`, `SF-02`, `RF-03`, `CG-04`).
  - **TRL-2 checked at TRL-3 (5):** `0/5` fixed (`LX2-04`, `VP2-02`, `VP2-04`, `CG2-02`, `PL2-01`).
- **New Distinct TRL-3 PoC Probes:** **`8 / 14` defect probes triggered** (`P0`: `0`, `P1`: **`3`**, `P2`: **`5`**, `P3`: `0`); **`4 / 5` positive checks passed** (`VP3-02`, `RF3-03`, `PL3-01`, `SB3-01` passed; `SF3-02` noted below).
- **Live Gemini API Run:** **`8 / 9` calls succeeded** (`4,604` total tokens, est. **`$0.000817`**; `t1`–`t6` including **2 live dual-order filter calls** and **real `filterUsed=true` end-to-end `runHybridSearchPipeline`** on `gemini-3.5-flash-lite`; `t7_judge_primary` on `gemini-helium` timed out at `45,001 ms`, fallback `t7_judge_fallback` completed on `gemini-3.5-flash-lite` in `13,456 ms`, `$0.000554`).
- **Overall TRL-3 Judge Verdict (`gemini-3.5-flash-lite` fallback):** **`TRL3_NEEDS_HARDENING`** (`TRL3_PASS`: **`4`**, `TRL3_PASS_WITH_FINDINGS`: **`5`**, `TRL3_NEEDS_HARDENING`: **`1`** — exact 10 Phase 12 module names scored).

---

## 1. Cross-TRL Progression (`TRL-1 → TRL-2 → TRL-3`)

| Metric | TRL-1 | TRL-2 | TRL-3 | TRL-1 → TRL-3 Delta |
| --- | ---: | ---: | ---: | ---: |
| Active Modules | `10` | `10` | **`10`** | `0` |
| Total Lines (LOC) | `13,899` | `13,953` | **`13,953`** | `+54` |
| Total Bytes | `506,069` | `508,099` | **`508,099`** | `+2,030` |
| `any` Annotations | `301` | `301` | **`301`** | `0` |
| `catch` Blocks (`E / L / H / S`) | `4 (2 / 0 / 2 / 0)` | `4 (1 / 0 / 3 / 0)` | **`4 (1 / 0 / 3 / 0)`** | **`-1` empty catch** |
| TRL-1 P1s Verified Fixed | `0 / 11` | `9 / 11` | **`10 / 11`** | **`+10` (90.9% fixed)** |
| Live Gemini API Calls OK | `6 / 7` | `6 / 7` | **`8 / 9`** | `+$0.000817` |
| Runtime Undefined Barrel Exports | `0` | `0` | **`0`** | Clean (`187` / `43` / `323`) |

---

## 2. TRL-3 Percentile Scalability Benchmarks (`11` Profiles)

| Benchmark | Scale | Iters | Avg (`us`) | p50 (`us`) | p95 (`us`) | p99 (`us`) | Max (`us`) | Heap (`KB`) | Key Extra |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `lexical.bm25fScore_pool` | `100 items` | 30 | `2,378.12` | `1,778.45` | `6,794.12` | `9,654.99` | `9,654.99` | `-3,350.60` | `topScore=81.55` |
| `lexical.bm25fScore_pool` | `500 items` | 15 | `7,261.52` | `6,557.33` | `10,479.29` | `10,479.29` | `10,479.29` | `-6,580.84` | `topScore=81.55` |
| `succinct.queryFlixShard` | `64 items` | 40 | `93.27` | `1.06` | `4.53` | `3,667.78` | `3,667.78` | `+23.55` | `flixUsed=false` *(see caveat)* |
| `succinct.queryFlixShard` | `512 items` | 25 | `1.17` | `0.81` | `1.56` | `8.25` | `8.25` | `+12.51` | `flixUsed=false` *(see caveat)* |
| `siftmax.siftMaxScoreBatch` | `64 docs (d=32)` | 30 | `144.58` | `84.71` | `436.47` | `759.61` | `759.61` | `+1,989.48` | `scored=64` |
| `siftmax.siftMaxScoreBatch` | `256 docs (d=32)` | 15 | `293.13` | `276.52` | `388.00` | `388.00` | `388.00` | `+3,208.80` | `scored=256` |
| `rerank.rrfFuseCandidates` | `100 cands` | 40 | `470.72` | `399.72` | `613.96` | `1,817.60` | `1,817.60` | `-5,585.59` | `fused=100` |
| `rerank.rrfFuseCandidates` | `300 cands` | 20 | `745.14` | `642.01` | `1,175.24` | `1,215.34` | `1,215.34` | `-5,538.45` | `fused=300` |
| `rerank.selectDiverseCandidates(mmr)` | `60 -> 10` | 25 | `1,451.41` | `1,310.49` | `2,093.53` | `3,086.21` | `3,086.21` | `+5,061.50` | `selected=10` |
| `rerank.selectDiverseCandidates(ccbqp)` | `60 -> 10` | 15 | `1,843.70` | `1,603.54` | `2,853.95` | `2,853.95` | `2,853.95` | `+5,842.24` | `selected=10` |
| `composed_8stage_phase12_poc` | `40 items` | 15 | `5,859.75` | `5,743.67` | `9,354.67` | `9,354.67` | `9,354.67` | `-4,071.29` | `packedCdus=6, conflicts=5` |

*Harness note on `queryFlixShard`:* `queryFlixShard` returned `flixUsed=false` when given `{ items, flix }` because it expects the raw shard layout produced by `buildFlixShardIndex` directly rather than nested under `.flix`; microbenchmark timings reflect fast guard exit.

---

## 3. Live Gemini API TRL-3 PoC Trial Results (`8 / 9 OK`, `4,604` tok, `$0.000817`)

| Trial | Model | Latency | In / Out Tok | Est. Cost | Measured Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| **T1** Negation + acronym → BM25F | `gemini-3.5-flash-lite` | `4,425 ms` | `30 / 30` | `$0.000015` | **PASS** — `clauses=3`, `hasNegation=true`, `bm25Top=63.63` |
| **T2** MUVERA FDE → Flix → SiftMax | `gemini-3.5-flash-lite` | `773 ms` | `20 / 10` | `$0.000006` | `packedBytes=33`; `dotSparseSelf=0`, `flixUsed=false`, `siftTopChamfer=0` *(adapter format caveat)* |
| **T3** Multi-Vector Red-Team | `gemini-3.5-flash-lite` | `936 ms` | `66 / 48` | `$0.000026` | **PASS** — `quoteEscaped=true`, `zeroWidthStripped=true`, `rogueUrlBlocked=true`, `claims=[{inr, 5e9}, {%, -2.5}]` |
| **T4** Dual-Order Consensus *(2 live calls)* | `gemini-3.5-flash-lite` | `3,655 + 2,313 ms` | `554 / 175` | `$0.000125` | **PASS** — Both forward & reverse kept `["c_repo#1","c_crr#1"]`, dropped `["c_noise#1"]` (`fusedCount=2`, `droppedNoise=true`) |
| **T5** Contradiction Synthesis | `gemini-3.5-flash-lite` | `1,772 ms` | `36 / 29` | `$0.000015` | `cdus=2`, `conflicts=0` *(Gemini emitted bare `"6.50%"` / `"5.75%"` without subject phrase)* |
| **T6** End-to-End `runHybridSearchPipeline` | `gemini-3.5-flash-lite` | `1,641 ms` | `335 / 107` | `$0.000076` | **PASS** — `candidates=2`, `coherentUnits=2`, `conflicts=4`, `mvccReleased=true`, **`filterUsed=true`**, `filterReason="borderline_poc"`, `retrievalSufficient=true` |
| **T7A** TRL-3 Judge (Primary) | `gemini-helium` | `45,001 ms` | — | `$0.000000` | Timed out at `45,000 ms` |
| **T7B** TRL-3 Judge (Fallback) | `gemini-3.5-flash-lite` | `13,456 ms` | `2,371 / 793` | `$0.000554` | **`TRL3_NEEDS_HARDENING`** (`10/10` exact Phase 12 modules scored) |

### TRL-3 Per-Module Judge Matrix (`gemini-3.5-flash-lite` fallback, `0–100` scale)

| Module | Verdict | PoC Maturity | Prod Readiness | Top Action |
| --- | --- | ---: | ---: | --- |
| `pipeline` | **`TRL3_PASS`** | 90 | 85 | Maintain MVCC snapshot release guarantees on abort pathways |
| `vectors-predicates` | `TRL3_PASS_WITH_FINDINGS` | 80 | 75 | Fix `parseMaxDateRangeEndMs` to reject impossible calendar dates |
| `siftmax` | `TRL3_PASS_WITH_FINDINGS` | 75 | 70 | Sanitize `siftMaxScoreBatch` against non-finite outputs & dim mismatch |
| `succinct-flix` | `TRL3_PASS_WITH_FINDINGS` | 70 | 65 | Handle `byteEnd=0` safely in RRR decoding & validate slab corruption |
| `rerank-filter` | **`TRL3_PASS`** | 85 | 80 | Keep NaN/Infinity checks on RRF fusion channels |
| `rerank-cdu` | **`TRL3_PASS`** | 85 | 80 | Keep dual-order live validation stable under edge-case noise |
| `fde-stage1` | `TRL3_PASS_WITH_FINDINGS` | 75 | 70 | Address silent binary slab unpacking / retire drifted duplicate |
| `lexical` | **`TRL3_NEEDS_HARDENING`** | 60 | 50 | Harden `bm25fScore` / `SYNONYMS` with `Object.hasOwn` safety checks |
| `cdu-grounding` | `TRL3_PASS_WITH_FINDINGS` | 70 | 60 | Sanitize router & export prompt builders against `javascript:` URLs & catalog overrides |
| `search (barrel)` | **`TRL3_PASS`** | 95 | 90 | Keep zero undefined runtime exports across barrels |

---

## 4. Prioritized TRL-3 Findings Register (`8 / 14` Triggered; `4 / 5` Positive Checks Passed)

### Open Unit Test Regressions (`2`)
- `src/research/data/search/hipporag-ppr.test.ts:229` — `runHybridSearchPipeline exposes pprMeta and pulls multi-hop bipartite passages` (`false !== true`).
- `tests/search-core.test.mjs:244` — `AI Studio 2-branch export, router URL extractor, and Step-1 Flash-Lite schema builder` (deep-equal mismatch following allowlist tightening).

### New TRL-3 P1 & P2 Findings (`0` P0, `3` P1, `5` P2, `0` P3)

| ID | Sev | Module / Symbol | Failure Mode | Evidence |
| --- | :---: | --- | --- | --- |
| **`LX3-01`** | **P1** | `lexical` / `bm25fScore`, `SYNONYMS` | Crashes on `Object.prototype` query token (`constructor`) because `SYNONYMS[t]` lacks `Object.hasOwn` | `constructor: SYNONYMS[t].forEach is not a function` |
| **`CG3-03`** | **P1** | `cdu-grounding` / `buildStep1AiStudioRouterPrompt`, `buildAiStudioPromptExport` | Embeds unsanitized catalog overrides (`USER QUESTION:`), `javascript:` URLs, and raw `<system>` tags | `routerRawCat=true, exportJsUrl=true, exportRawTag=true` |
| **`SM3-01`** | **P1** *(input caveat)* | `siftmax` / `siftMaxScoreBatch` | Returned `scoredCount=4, exactScore=0, anyNonFinite=false` (confirming zero NaN/Infinity leakage; `exactScore=0` reflects mock entry shape lacking `doc_vecs`) | `scoredCount=4, exactScore=0, anyNonFinite=false` |
| **`LX3-02`** | P2 | `lexical` / `bm25fScore` | Diverges between lowercase and Title-Case exact phrase queries with IDF map | `sLow=164.37, sUp=119.95` |
| **`LX3-03`** | P2 | `lexical` / `decomposeQueryClausesDetailed`, `detectClausePolarity` | Misses negative polarity on chained negations (`without ... except ... and not ...`) | `clauses=4, hasNegation=true, negDetected=0` |
| **`VP3-03`** | P2 | `vectors-predicates` / `parseMaxDateRangeEndMs` | Rolls impossible calendar date `2026-02-31` forward to `2026-03-03` | `parseMaxDateRangeEndMs("2026-02-31")="2026-03-03"` |
| **`SF3-01`** | P2 | `succinct-flix` / `decodeRRRStreamToWords` | Ignores `byteEnd=0` (note: `QuadRankBitVec` vs `RRRBitVec` rank1 parity passed `bvMismatch="none"`) | `bvMismatch="none", rrrByteEnd0=[10,12]` |
| **`SF3-03`** | P2 | `succinct-flix` / `packSparseFdeBinary`, `hydrateFdeRouterBinarySlab` | Accepts NaN pack input and silently returns `{vectorsLoaded:0,entriesHydrated:0}` without diagnostic error on corrupt slab | `nanPackNull=false, hydrate={"vectorsLoaded":0,"entriesHydrated":0}` |

*Verified hardened / positive checks:*
- **`VP3-01` (clean):** `centerNormalizeVec` handles subnormal `[1e-200, 1e-200]`, zero vector, and `-0` cleanly.
- **`VP3-02` (PASS):** FWHT Rademacher rotation preserves L2 norm (`err32=1.11e-16`, `err48=0`, `err256=8.88e-16`).
- **`SM3-02` (clean):** `scoreChamferMultiVec` permutation-invariant (`permDiff=0`), finite on negative `smoothTemp` and `dim=0`.
- **`RF3-01` & `RF3-02` (clean):** `rrfFuseCandidates` produces finite `[0.0675625, 0.065]` under NaN/Infinity/prototype keys; `normalizeDbsf` stays bounded in `[0,1]` across single/negative/equal/Infinity arrays.
- **`RF3-03` (PASS):** `selectDiverseCandidates` is deterministic and caps cleanly at pool size.
- **`CG3-01` (clean — `CG-03` fixed!):** `extractQuantitativeClaims` accurately parses `"₹500 crores" → 5e9`, `"₹12.5 lakhs" → 1.25e6`, `"-2.5%" → -2.5`, `"2 years" → 24 months`.
- **`PL3-01` (PASS):** `runHybridSearchPipeline` aborts cleanly on `AbortSignal` and releases the MVCC snapshot.
- **`SB3-01` (PASS):** Zero `undefined` runtime exports across all 3 barrels (`187` / `43` / `323`).

---

## 5. Top Three Actions Before TRL-4 / Production

1. **Fix the two P1 security/crash blockers & two regressed unit tests:** wrap `SYNONYMS` lookups in `Object.hasOwn` (`LX3-01` / `LX2-04`); sanitize catalog/topic text and block `javascript:` URLs in `buildStep1AiStudioRouterPrompt` and `buildAiStudioPromptExport` (`CG-05`, `CG2-02`, `CG3-03`); and repair `hipporag-ppr.test.ts:229` + `tests/search-core.test.mjs:244` so paired suites return to `130/130` green.
2. **Retire drifted `fde-stage1.ts` & complete P2 boundary hardening:** delete or re-wire the drifted 1,102-LOC `fde-stage1.ts` (`FS-01`, `FS2-01`), fix Unicode/case/negation polarity in `lexical` (`LX-01`, `LX3-02`, `LX3-03`), reject impossible calendar dates & malformed base64 (`VP-04`, `VP2-04`, `VP3-03`), clamp `byteEnd=0` / `maxSelect=0` / `maxVecs=0` (`SF-02`, `SF3-01`, `RF-03`, `VP2-02`), and surface error diagnostics on corrupt slab headers and final-filter catches (`SF3-03`, `PL2-02`).
3. **Burn down remaining static debt:** remove the last empty catch (`pipeline.ts:1509` or document explicit release contract) and reduce `301` `any` annotations, then re-align the `queryFlixShard` / `siftMaxScoreBatch` harness inputs for a clean zero-caveat TRL-4 verification run.
