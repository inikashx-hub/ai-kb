# Phase 12 — Gate 1 Audit Report (Immutable Baseline)

- **Schema:** `aikb-3gate-audit-v1`
- **Phase:** 12 — Search Pipeline & Ranking Core (`12,832` LOC across 10 modules)
- **Baseline Artifact:** `benchmarks/phase12-gate1-report.json` (**IMMUTABLE** — never overwrite)
- **Baseline SHA-256:** `9a66bcf359a52d738a5bb2e1fe57b076d675cd43b4b950ef83b706ef3b2b93ca`
- **Golden Corpus:** `benchmarks/golden-corpus-phase12.json` (`22` tasks: `13` baseline-breakers, `16` local-only deterministic, `6` live Gemini pairs)
- **Live Model:** `gemini-3.5-flash-lite` (`store: false`, `thinking_level: "minimal"`, `25,000ms` hard timeout)
- **Pre-flight:** `tsc --ignoreConfig --noEmit` (`0` errors) + `--smoke-only` (`40/40` exports OK)

## 1. Module Inventory, Reach & Gate-1 Verdicts

| Module | LOC | Used / Total Runtime Exports | `% Unused` | Direct + Transitive Runtime Callers | Gate-1 Verdict | Notes |
| --- | ---: | ---: | ---: | --- | :---: | --- |
| `src/research/data/search/pipeline.ts` | 2,021 | 1 / 3 | 67% | `server-kb-tools.mjs`, `server-web-search-mcp.mjs`, `lib/coding-ship-review.mjs`, `workers/worker-workspace/lib/job-execution.mjs`, `src/research/data/kb-tools.ts`, `src/research/mcp/web-search-mcp.ts` (6 direct) | `FIX + RETEST` | Bug `P12-B07` (`NaN` option bounds); >600 LOC & 67% unused exports |
| `src/research/data/search/vectors-predicates.ts` | 1,976 | 23 / 38 | 39% | `web-search-evidence.ts`, `web-search-normalize.ts`, `pipeline.ts`, `siftmax.ts`, `succinct-flix.ts` | `FIX + RETEST` | Bugs `P12-B03` (P1 view bounds), `P12-B04` (P1 dim mismatch NaN); >600 LOC |
| `src/research/data/search/siftmax.ts` | 2,230 | 6 / 15 | 60% | `web-search-evidence.ts`, `pipeline.ts` | `FIX + RETEST` | Bug `P12-B05` (P1 null `queryVecs` crash); >600 LOC & 60% unused |
| `src/research/data/search/succinct-flix.ts` | 1,927 | 8 / 24 | 67% | Via `pipeline.ts`, `fde-stage1.ts`, `rerank-filter.ts` | `FIX + RETEST` | Bug `P12-B06` (P1 corrupt base64 & huge varint OOM); >600 LOC & 67% unused |
| `src/research/data/search/rerank-filter.ts` | 1,594 | 16 / 25 | 36% | `kb-eval.ts`, via `rerank-cdu.ts` (`web-search-*.ts`), `pipeline.ts` | `FIX + RETEST` | Bug `P12-B07` (P1 `maxPool='abc'`); **-31.2% live LLM tokens**; >600 LOC |
| `src/research/data/search/rerank-cdu.ts` | 4 | Barrel (`2` `export *`) | N/A | `web-search-evidence.ts`, `web-search-normalize.ts`, `web-search-planning.ts`, `web-search-verify.ts` | `BARREL` | Exact parity with `rerank-filter.ts` + `cdu-grounding.ts` |
| `src/research/data/search/fde-stage1.ts` | 1,223 | 4 / 4 | 0% | Via `pipeline.ts` (all 4 runtime exports called) | `SIMPLIFY` | 0 Gate-1 bugs, active callers, >600 LOC |
| `src/research/data/search/lexical.ts` | 839 | 16 / 24 | 33% | 18 direct callers (`server-web-search-mcp.mjs`, `cascade-routers.ts`, `mcp-*.ts`, `web-search-evidence.ts`, `qbat.ts`, `pipeline.ts`) | `FIX + RETEST` | Bug `P12-B08` (P2 `avgDocLen=NaN`); >600 LOC |
| `src/research/data/search/cdu-grounding.ts` | 1,005 | 9 / 18 | 50% | `contextpilot.ts`, `rerank-cdu.ts` (`web-search-*.ts`), `index.ts` (`src/web/features/search.ts`), `pipeline.ts` | `FIX + RETEST` | Bugs `P12-B01` (P0 URL newline injection), `P12-B02` (P1 HTML comment claim leak), `P12-B07` (P1 NaN bounds); **+100 pp live grounded recall**; >600 LOC & 50% unused |
| `src/research/data/search/index.ts` | 13 | Barrel (`12` `export *`) | N/A | 118 refs across `server*.mjs`, `lib/*`, `src/web/*`, `src/research/*` | `BARREL` | Canonical barrel re-exporting all search subsystems |

*Zero modules qualify for `ARCHIVE` or `DELETE`: every non-barrel module has active direct or transitive runtime callers in `server*.mjs`, `lib/`, `workers/`, `src/web/`, `src/research/mcp/`, or `src/research/data/search/pipeline.ts`.*

## 2. Deterministic Suite Summary

- **Passed:** `8 / 16`
- **Failed:** `8 / 16`
- **Canonical Gate-1 Bugs (8 IDs):**

| ID | Severity | Module | Symbol | Status | Finding |
| --- | :---: | --- | --- | :---: | --- |
| `P12-B01` | **P0** | `src/research/data/search/cdu-grounding.ts` | `buildAiStudioPromptExport` | `open` | URL allowlist only checks `/^https?:\/\//i`, emitting URLs containing embedded `\r`/`\n` control characters and prompt-injection payloads verbatim into the exported AI Studio prompt. |
| `P12-B02` | **P1** | `src/research/data/search/cdu-grounding.ts` | `extractQuantitativeClaims` | `open` | Does not strip inline/multi-line `<!-- ... -->` HTML comments before scanning quantities, allowing hidden comment text to inject bogus numerical claims and trigger fake contradictions in `detectCrossSourceContradictions`. |
| `P12-B03` | **P1** | `src/research/data/search/vectors-predicates.ts` | `decodeInt8SlabRecord` | `open` | Checks `off + recSize > ab.byteLength` on the underlying `ArrayBuffer` instead of `baseOffset + bytes.byteLength`, allowing truncated `Uint8Array` views to read out-of-slice backing memory instead of returning `null`. |
| `P12-B04` | **P1** | `src/research/data/search/vectors-predicates.ts` | `mergeSalienceWeightedVectors` | `open` | Assumes all entries share `valid[0].unit.length`, causing `undefined` arithmetic on shorter vectors that turns centroids and all cluster `salience` scores into `NaN`. |
| `P12-B05` | **P1** | `src/research/data/search/siftmax.ts` | `computeSiftMaxStageA` | `open` | Defaults `queryVecs = null` and immediately accesses `queryVecs.length`, throwing `TypeError` when called without query vectors. |
| `P12-B06` | **P1** | `src/research/data/search/succinct-flix.ts` | `FlixRuntimeIndex / getParsedSparseEntry / QuadRankBitVec.decodeB64` | `open` | Invokes `atob` outside `try/catch` on corrupt `vbin`/`sf`/`si`/`sv` base64 and allocates `Uint32Array((n + 31) >>> 5)` directly from untrusted varint length `n` without payload-size bounds. |
| `P12-B07` | **P1** | `rerank-filter.ts`, `cdu-grounding.ts`, `pipeline.ts` | `fuseDualOrderFilterVerdicts`, `stitchCoherentDocumentUnits`, `detectCrossSourceContradictions`, `runHybridSearchPipeline` | `open` | Non-numeric option strings like `"abc"` propagate `NaN` into `.slice(0, NaN)` and loop bounds, silently returning empty or unverified outputs. |
| `P12-B08` | **P2** | `src/research/data/search/lexical.ts` | `bm25fScore` | `open` | Passing `avgDocLen = NaN` evaluates `Math.max(40, NaN) === NaN`, propagating `lenNorm = NaN` and `score = NaN` across all BM25F term weights. |

## 3. Live Gemini Paired Trials (`gemini-3.5-flash-lite`, `store: false`, `thinking_level: minimal`)

- **API Reliability:** `12 / 12 OK` (`0` errors, `0` timeouts)
- **Total Real Tokens:** `6,064` tokens (`$0.000837`)

| Task | Pair Group | Breaker? | Outcome | Module Pass / Tokens / Latency | Baseline Pass / Tokens / Latency |
| --- | --- | :---: | :---: | --- | --- |
| `P12-L01` | `borderline_filter_grounding` | Yes | `TIE` | `true` / `569` / `1,257ms` | `true` / `865` / `2,151ms` |
| `P12-L02` | `borderline_filter_grounding` | Yes | `TIE` | `true` / `572` / `8,953ms` | `true` / `849` / `1,930ms` |
| `P12-L03` | `borderline_filter_grounding` | No | `TIE` | `true` / `489` / `7,152ms` | `true` / `654` / `943ms` |
| `P12-L04` | `cdu_anchor_context_packing` | Yes | **`WIN`** | **`true`** / `314` / `4,656ms` | `false` / `385` / `4,084ms` |
| `P12-L05` | `cdu_anchor_context_packing` | Yes | **`WIN`** | **`true`** / `306` / `6,521ms` | `false` / `266` / `5,719ms` |
| `P12-L06` | `cdu_anchor_context_packing` | No | **`WIN`** | **`true`** / `384` / `4,964ms` | `false` / `411` / `7,088ms` |

- **`borderline_filter_grounding` summary (`buildFinalFilterPayload` vs raw candidate JSON):** `0 W / 3 T / 0 L` (`100%` vs `100%`, accuracy marked `INCONCLUSIVE (saturated)`), **`1,630` vs `2,368` real `llmTokens` = `-31.2%` token savings** (p50 latency: `7,152ms` vs `1,930ms`, `n = 3` — latency NOT counted toward KEEP). Clears the `>=25%` `llmTokens` threshold with zero accuracy loss.
- **`cdu_anchor_context_packing` summary (`sliceAnchorBlock` + `mergeCoherentUnitTexts` vs prefix context baseline):** **`3 W / 0 T / 0 L` (`100%` vs `0%` = `+100 pp` grounded recall)** with `1,004` vs `1,062` tokens (`-5.5%` tokens). Clears the `>=+10 pp` accuracy threshold cleanly on buried RBI 2025 LCR norms (`P12-L04`), multi-part DICGC continuation (`P12-L05`), and Quant `x=100` successive discount trap (`P12-L06`).

## 4. Pre-Existing Unrelated Failures (Observed Prior to Phase 12 Edits)

- `tests/search-core.test.mjs` + `tests/search-arxiv-enhancements.test.mjs`: `57 / 57` passed.
- `src/research/data/search/*.test.ts`: `53 / 55` passed; `2` pre-existing orphaned test files fail (`rm3-expansion.test.ts` referencing absent `./rm3-expansion.js`, and `granularity-entropy.test.ts` referencing absent `computeEntropyGatedGranularityPrior` in Phase 20 `./hierarchy.js`). Both will be tracked cleanly in `benchmarks/PREEXISTING_FAILURES.md`.

---

## REPORTING HONESTY CHECKLIST
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (immutable baseline written once; SHA-256 `9a66bcf359a52d738a5bb2e1fe57b076d675cd43b4b950ef83b706ef3b2b93ca` preserved).
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES** (`N/A` in Gate 1; canonical list is `P12-B01`..`P12-B08`).
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **N/A** (`0` modules marked `ARCHIVE`/`DELETE`).
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **Pending Gate 2** (0% cut in Gate 1).
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (no LLM-judge calls in Gate 1).
- [x] Were real multi-session study logs used (not same-hour scripts)? **N/A** (Gate 1 only).
