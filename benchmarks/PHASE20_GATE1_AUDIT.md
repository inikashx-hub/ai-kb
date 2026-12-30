# Phase 20 — Gate 1 Audit: Leaf Data Structures & Graph Search Utilities

- **Schema:** `aikb-3gate-audit-v1`
- **Baseline Artifact (IMMUTABLE):** `benchmarks/phase20-gate1-report.json`
- **Baseline SHA-256:** `cff30b4708b2bcab349fd7c248666b080d3af06629a7cbb3e8fc7fa946b3e4ae`
- **Golden Corpus:** `benchmarks/golden-corpus-phase20.json`
- **Live Model / Config:** `gemini-3.5-flash-lite`, `thinking_level: "minimal"`, `store: false`, `timeoutMs: 25000`
- **Total Phase 20 Non-Test `wc -l` LOC:** `5,402` (10 modules)

## 1. Reach, Bloat & Gate-1 Verdict Matrix

*Zero `ARCHIVE`/`DELETE` candidates — all 10 modules have active callers.*

| Module | `wc -l` LOC | Exports Used / Total | % Unused | Non-Research Callers | Research Callers | Gate-1 Verdict |
| --- | ---: | :---: | ---: | --- | --- | --- |
| `src/research/data/aerosketch.ts` | 530 | 1 / 2 | 50% | `edge-state.ts` (1) | `data/index.ts` | `SIMPLIFY` + `FIX + RETEST` |
| `src/research/data/cav-skiplist.ts` | 672 | 1 / 3 | 67% | `edge-state.ts` (1) | `data/index.ts` | `SIMPLIFY` + `FIX + RETEST` |
| `src/research/data/permart-contree.ts` | 368 | 1 / 2 | 50% | 0 | `study-chats.ts`, `data/index.ts` | `SIMPLIFY` + `FIX + RETEST` |
| `src/research/data/persistent-thunk.ts` | 217 | 4 / 4 | 0% | `agent-loop.ts`, `dtoc-placeholders.ts`, `managed-agent-harness.ts` (3) | `data/index.ts` | `FIX + RETEST` |
| `src/research/data/qbat.ts` | 1,296 | 6 / 15 | 60% | `cascade-routers.ts`, `pilot-bandit-router.ts` (2) | 7 callers (`data/`, `search/`, `mcp/`, `studio/`) | `SIMPLIFY` + `FIX + RETEST` |
| `src/research/data/tiger-graph.ts` | 518 | 6 / 6 | 0% | 0 | `kg-extractors.ts`, `kg-store-schema.ts`, `knowledge-graph.ts`, `data/index.ts` | `FIX + RETEST` |
| `src/research/data/transient-seq.ts` | 316 | 8 / 9 | 11% | `agent-loop.ts`, `harness-helpers.ts`, `harness-wrappers.ts`, `loop-compaction.ts`, `managed-agent-harness.ts` (5) | `kdb-flintkv.ts`, `knowledge-graph.ts`, `study-chats.ts`, `data/index.ts` | `FIX + RETEST` |
| `src/research/data/search/hierarchy.ts` | 196 | 3 / 4 | 25% | 0 | `cdu-grounding.ts`, `pipeline.ts`, `rerank-filter.ts`, `succinct-flix.ts`, `search/index.ts` | `FIX + RETEST` |
| `src/research/data/search/hipporag-ppr.ts` | 580 | 5 / 5 | 0% | 0 | `fde-stage1.ts`, `pipeline.ts`, `search/index.ts` | `FIX + RETEST` |
| `src/research/data/search/misconception-hypergraph.ts` | 709 | 4 / 7 | 43% | 0 | `kb-tools.ts`, `search/index.ts` | `SIMPLIFY` + `FIX + RETEST` |

## 2. Canonical Bug Ledger (Baseline: `0 / 18` Passed, 2 P0 + 16 P1)

| Bug ID | Module | Severity | Status (Baseline) | Failure Detail |
| --- | --- | :---: | :---: | --- |
| `P20-B01` | `aerosketch` | P1 | `open` | `quotaPressure=0` on non-numeric `dailyCap: "abc"` (`NaN` collapse) |
| `P20-B02` | `aerosketch` | P1 | `open` | `totalSamples=Infinity, maxTsMs=Infinity, recent=0` on `Infinity` count/`tsMs` and `NaN` query bound |
| `P20-B03` | `cav-skiplist` | **P0** | `open` | Proof/payload substitution accepted: `appliedCount=1, rejected=0` when `e.payload` differs from `e.proof.payload` |
| `P20-B04` | `cav-skiplist` | **P0** | `open` | Unauthenticated delete wipe accepted: `appliedCount=1, rejected=0` when `verifyProofs: true` and `expectedRemoteRoot` omitted |
| `P20-B05` | `cav-skiplist` | P1 | `open` | `emptySiblingValid=true, validTs=false` (empty sibling hash skipped; `Infinity` `nowMs` persisted) |
| `P20-B06` | `permart-contree` | P1 | `open` | `threw=true, msg=Invalid time value` on `updatedAtMs: Infinity` |
| `P20-B07` | `permart-contree` | P1 | `open` | `valAtPin=undefined` — `consolidate()` evicts pinned snapshot epoch when `epochs.length > maxHistoryEpochs`; plain object map used for `upsertsMap` |
| `P20-B08` | `persistent-thunk` | P1 | `open` | `creditsCharged=Infinity, bytesSaved=Infinity` on non-finite `creditCost`/`byteWeight` |
| `P20-B09` | `persistent-thunk` | P1 | `open` | `threw=true, keyLen=0` — circular object throws stack overflow in `canonicalJson` |
| `P20-B10` | `qbat` | P1 | `open` | `sampleCount=Infinity, predicateCount=Infinity, pred=NaN` on invalid numeric overrides |
| `P20-B11` | `qbat` | P1 | `open` | `runQbatCalibration` crashes (`RangeError: Invalid typed array length: Infinity`), `solvePerformanceDpBudgets` uncapped `maxTotal`, `evaluateQbatDrift` reports `shift=4999` on zero baseline |
| `P20-B12` | `tiger-graph` | P1 | `open` | `nanOk=false, invOk=false, startMs=Infinity, endMs=Infinity` on `NaN`/inverted intervals and `Infinity` `nowMs` |
| `P20-B13` | `tiger-graph` | P1 | `open` | `matchedUpper=false` (uppercase `queryTokens` fail `hay.includes`); `salience: NaN` silently coerced to `0.6` without finite guard |
| `P20-B14` | `transient-seq` | P1 | `open` | `stillImmutable=false, badIdxBlocked=false, snapSeqOk=false` (shallow clone leaks nested mutation; negative/huge transient `set()` indices allowed; `Infinity` `snapshotSeq`) |
| `P20-B15` | `hierarchy` | P1 | `open` | `safeProf=false, id=undefined, level=balanced` (`__proto__` lookup returns prototype; L2/L3 Hinglish/English negation not stripped) |
| `P20-B16` | `hipporag-ppr` | P1 | `open` | `threw=true, ok=false` — prototype keys (`constructor`, `toString`) crash plain-object adjacency maps |
| `P20-B17` | `hipporag-ppr` | P1 | `open` | `pprScore=NaN, itemScore=NaN` — `Infinity` seed weight and `NaN` `maxEntityScore` poison all scores |
| `P20-B18` | `misconception-hypergraph` | P1 | `open` | `totalMistakes=Infinity, traps=1` — non-finite `count`/`occurrences`/`limit`/`version` and missing Hinglish negation (`koi trap nahi hai`) |

## 3. Live Gemini Multi-Hop RAG Ablation (`hipporag-ppr` vs Lexical Top-2 Baseline)

- **Calls:** `12/12` OK (`0` timeouts/errors, `0.0%` failure rate), total cost `$0.000245`
- **Accuracy:** **`0/6`** (`hipporag-ppr` standalone) vs **`3/6`** (lexical keyword+bigram top-2 baseline)
- **Tokens (total):** `914` vs `1,007` (`9.2%` saved)
- **Latency p50:** `899 ms` vs `840 ms`

| Task | Breaker | Module Top-2 | Baseline Top-2 | Mod Acc | Base Acc | Mod Tok | Base Tok |
| --- | :---: | --- | --- | :---: | :---: | ---: | ---: |
| `p20-mh-01` | YES | `p-repo-eblr`, `p-distract-repo` | `p-repo-eblr`, `p-distract-repo` | FAIL (0/3) | FAIL (0/3) | 160 | 160 |
| `p20-mh-02` | YES | `p-upi-npci`, `p-distract-upi1` | `p-npci-cbdc`, `p-distract-upi2` | FAIL (1/3) | PASS (2/3) | 135 | 185 |
| `p20-mh-03` | YES | `p-crr-ndtl`, `p-distract-myth` | `p-distract-ndtl`, `p-distract-myth` | FAIL (0/4) | FAIL (0/4) | 152 | 150 |
| `p20-mh-04` | YES | `p-distract-disc`, `p-disc-formula` | `p-base-example`, `p-distract-disc` | FAIL (0/3) | PASS (3/3) | 171 | 199 |
| `p20-mh-05` | NO | `p-mpc-act`, `p-distract-old` | `p-mpc-act`, `p-distract-old` | FAIL (0/3) | FAIL (0/3) | 145 | 145 |
| `p20-mh-06` | NO | `p-distract-cd`, `p-cd-def` | `p-cd-def`, `p-cd-mat` | FAIL (0/3) | PASS (2/3) | 151 | 168 |

**Finding:** Pure single-seed `runHippoRagPpr` without explicit `entity_to_entities` chains or lexical fusion suffers severe **1-hop dead-end degree bias**: low-degree distractors sharing the seed entity (`p-distract-repo`, `p-distract-upi1`, `p-distract-disc`, `p-distract-cd`) receive stronger back-pressure than 2-hop bridge passages (`p-eblr-psl`, `p-npci-cbdc`, `p-base-example`, `p-cd-mat`). Standalone `hipporag-ppr` therefore **does NOT beat** the lexical baseline (`0/6` vs `3/6`); it must only be used fused with lexical/vector scoring or explicit bridge chains (tracked as open Gate-2 finding `P20-G2-01`).

## Reporting Honesty Checklist
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (`benchmarks/phase20-gate1-report.json` SHA-256 preserved)
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **N/A** (Gate 1 report)
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **YES** (`0` `ARCHIVE`/`DELETE` modules in Phase 20)
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **0% — deferred to Gate 2/3 (`SIMPLIFY_DEFERRED`)**
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (Gate 1 report)
- [x] Were real multi-session study logs used (not same-hour scripts)? **N/A** (`PENDING_DOGFOOD` in Gate 3)
