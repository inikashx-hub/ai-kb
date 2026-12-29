# Phase 12 — Gate 2 Audit Report (Fix, Cleanup, Wiring & Single-User Safety)

- **Schema:** `aikb-3gate-audit-v1`
- **Phase:** 12 — Search Pipeline & Ranking Core
- **Verdict:** **`SIMPLIFY_DEFERRED`** *(cannot claim `PASS` because 8 oversized active modules remain uncollapsed pending coordinated refactors)*
- **Immutable Gate-1 Baseline:** `benchmarks/phase12-gate1-report.json` (`SHA-256: 9a66bcf359a52d738a5bb2e1fe57b076d675cd43b4b950ef83b706ef3b2b93ca`)
- **Gate-1 Retest Report:** `benchmarks/phase12-gate1-retest-report.json` (`SHA-256: 00d77860dea824ca033958aee3447554f013253b9d029ec2669eb500994d70d7`; **`16/16` deterministic OK**, `0` open bugs, `12/12` live Gemini calls OK, `6,028` tokens, `$0.000823`, `-29.9%` borderline-filter tokens, `+100 pp` CDU recall)
- **Machine Report:** `benchmarks/phase12-gate2-report.json`

## 1. Physical Cleanup Verification

- `0` Phase 12 modules qualified for `ARCHIVE` or `DELETE` — every non-barrel module has active direct or transitive runtime callers in `server-kb-tools.mjs`, `server-web-search-mcp.mjs`, `lib/`, `workers/worker-workspace/`, `src/web/`, `src/research/mcp/`, or `src/research/data/search/pipeline.ts`.
- Barrels `src/research/data/search/rerank-cdu.ts` (`2` `export *` re-exports) and `src/research/data/search/index.ts` (`12` `export *` re-exports) verified at 100% parity (`S-P1-07`).

## 2. Canonical Gate-1 Bug Closure

| ID | Severity | Found In | Module | Status | Fix Summary |
| --- | :---: | :---: | --- | :---: | --- |
| `P12-B01` | **P0** | Gate 1 | `src/research/data/search/cdu-grounding.ts` | `fixed` | `buildAiStudioPromptExport` now validates URLs via strict URL parsing and rejects whitespace / CR / LF / control characters before prompt emission. |
| `P12-B02` | **P1** | Gate 1 | `src/research/data/search/cdu-grounding.ts` | `fixed` | `extractQuantitativeClaims` strips inline and multi-line `<!-- ... -->` HTML comments prior to numeric claim extraction, eliminating comment-injected fake conflicts. |
| `P12-B03` | **P1** | Gate 1 | `src/research/data/search/vectors-predicates.ts` | `fixed` | `decodeInt8SlabRecord` enforces `baseOffset + bytes.byteLength` view slice boundaries and rejects negative offsets cleanly. |
| `P12-B04` | **P1** | Gate 1 | `src/research/data/search/vectors-predicates.ts` | `fixed` | `mergeSalienceWeightedVectors` filters entries to matching vector dimensionality and guards finite weights/salience against `NaN` propagation. |
| `P12-B05` | **P1** | Gate 1 | `src/research/data/search/siftmax.ts` | `fixed` | `computeSiftMaxStageA` treats null/non-array `queryVecs` as `[]` safely instead of dereferencing `queryVecs.length`. |
| `P12-B06` | **P1** | Gate 1 | `src/research/data/search/succinct-flix.ts` | `fixed` | `QuadRankBitVec.decodeB64`, `FlixRuntimeIndex`, and `getParsedSparseEntry` wrap `atob` decoding, bound multi-continuation varint reads (`<= 5` bytes), and cap bit-length allocations against decoded payload length. |
| `P12-B07` | **P1** | Gate 1 | `rerank-filter.ts`, `cdu-grounding.ts`, `pipeline.ts` | `fixed` | Option bounds in `fuseDualOrderFilterVerdicts`, `stitchCoherentDocumentUnits`, `detectCrossSourceContradictions`, and `runHybridSearchPipeline` validate finite integers (`Number.isFinite`) so strings like `"abc"` fall back cleanly instead of producing `NaN`. |
| `P12-B08` | **P2** | Gate 1 | `src/research/data/search/lexical.ts` | `fixed` | `bm25fScore` guards non-finite or non-positive `avgDocLen` before computing `lenNorm`. |

## 3. Single-User Safety Tests, Unit Suites & Quality Ratchet

- **Deterministic Safety Suite:** **`16 / 16 passed`** (`P0`: 5/5, `P1`: 8/8, `P2`: 3/3).
- **Quality Ratchet (`scripts/check-quality-ratchet.mjs`):** **`passed = true`** (zero new drift over `.quality-baseline.json`).
- **Open P0/P1 Count:** **`0`**.
- **Compiled JS (`npx tsc -p tsconfig.research.json`):** **`0` errors**.
- **Existing Search Unit Tests:** `57/57` passed in `tests/search-core.test.mjs` + `tests/search-arxiv-enhancements.test.mjs`; `53/55` passed in `src/research/data/search/*.test.ts`. The 2 failures (`rm3-expansion.test.ts:101` and `granularity-entropy.test.ts:1`) are pre-existing orphaned test files referencing absent modules/exports and are logged in `benchmarks/PREEXISTING_FAILURES.md` as `PRE-08` and `PRE-09` (unrelated to Phase 12 bug fixes).

## 4. `SIMPLIFY_DEFERRED` Justifications (No Fake Cuts)

| Module | Gate-1 LOC | Gate-2 LOC | Body Delta | Status | Active Caller Proof |
| --- | ---: | ---: | ---: | :---: | --- |
| `src/research/data/search/pipeline.ts` | 2,021 | 2,026 | `+5` (`+0.2%`) | `SIMPLIFY_DEFERRED` | 6 direct non-research callers (`server-kb-tools.mjs`, `server-web-search-mcp.mjs`, `lib/coding-ship-review.mjs`, `workers/worker-workspace/lib/job-execution.mjs`, `kb-tools.ts`, `web-search-mcp.ts`). |
| `src/research/data/search/vectors-predicates.ts` | 1,976 | 2,007 | `+31` (`+1.6%`) | `SIMPLIFY_DEFERRED` | Direct callers `web-search-evidence.ts`, `web-search-normalize.ts`, plus `pipeline.ts`, `siftmax.ts`, `succinct-flix.ts` (`23/38` runtime exports used). |
| `src/research/data/search/siftmax.ts` | 2,230 | 2,234 | `+4` (`+0.2%`) | `SIMPLIFY_DEFERRED` | Direct caller `web-search-evidence.ts` plus `pipeline.ts` (`6/15` runtime exports used). |
| `src/research/data/search/succinct-flix.ts` | 1,927 | 1,953 | `+26` (`+1.3%`) | `SIMPLIFY_DEFERRED` | Active transitive callers `pipeline.ts`, `fde-stage1.ts`, `rerank-filter.ts`. |
| `src/research/data/search/rerank-filter.ts` | 1,594 | 1,598 | `+4` (`+0.3%`) | `SIMPLIFY_DEFERRED` | `kb-eval.ts`, `rerank-cdu.ts` (`web-search-*.ts`), `pipeline.ts` (**-29.9% / -31.2% live LLM tokens**). |
| `src/research/data/search/fde-stage1.ts` | 1,223 | 1,223 | `0` (`0.0%`) | `SIMPLIFY_DEFERRED` | Via `pipeline.ts` (`4/4` runtime exports used, `0%` unused). |
| `src/research/data/search/lexical.ts` | 839 | 840 | `+1` (`+0.1%`) | `SIMPLIFY_DEFERRED` | 18 direct callers (`server-web-search-mcp.mjs`, `cascade-routers.ts`, `mcp-*.ts`, `web-search-evidence.ts`, `qbat.ts`, `pipeline.ts`). |
| `src/research/data/search/cdu-grounding.ts` | 1,005 | 1,018 | `+13` (`+1.3%`) | `SIMPLIFY_DEFERRED` | `contextpilot.ts`, `rerank-cdu.ts`, `index.ts` (`src/web/features/search.ts`), `pipeline.ts` (**+100 pp live grounded recall**). |

---

## REPORTING HONESTY CHECKLIST
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (`benchmarks/phase12-gate1-report.json` untouched; SHA-256 verified).
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES** (`P12-B01`, `P12-B02`, `P12-B03`, `P12-B04`, `P12-B05`, `P12-B06`, `P12-B07`, `P12-B08`).
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **N/A** (`0` modules marked `ARCHIVE`/`DELETE`).
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **NO — marked `SIMPLIFY_DEFERRED`** (`0%` cut on 8 oversized active modules; net Phase 12 delta `+84` LOC for bug fixes).
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (Gate 2 report; no LLM judge used).
- [x] Were real multi-session study logs used (not same-hour scripts)? **N/A** (Gate 2 report; Gate 3 marked `PENDING_DOGFOOD`).
