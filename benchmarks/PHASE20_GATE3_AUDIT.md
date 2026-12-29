# Phase 20, Gate 3 Audit — Dogfooding, Subtraction & Blind A/B Judge

- **Dogfooding Friction:** **0 total** across 5 real AI-KB & wired Express/tool sessions — Dependable: **YES**
- **Subtraction Pass:** Total LOC dropped from `5,553` post-Gate-2 (`5,414` at Gate-1 baseline) → `5,402` post-Gate-3 (**-151 LOC vs. Gate 2**, **-2.7%**; **-12 LOC vs. Gate-1 baseline**, **-0.2%**).
- **Blind A/B Judge:** `gemini-3.5-flash-lite` (`thinking_level: "minimal"`, `store: false`, explicit `25000ms` timeout, **0 silent swaps**) — **3/3 OK**, **871 tokens**, est. **$0.000153**

## 1. Real AI-KB Dogfooding Friction Log

| Session | Wrong | Retries | Confusion | Fallbacks | Evidence |
|---|:---:|:---:|:---:|:---:|---|
| `dogfood-01-aerosketch-and-qbat-telemetry` | 0 | 0 | 0 | 0 | `prevCount=128, prevLat=1000, easyB=3, hardB=12, driftEval=true` |
| `dogfood-02-cav-merkle-sync-and-routes` | 0 | 0 | 0 | 0 | `proofOk=true, missingStatus=404, capStatus=400, forgedRejected=true` |
| `dogfood-03-permart-and-kb-tools-mvcc` | 0 | 0 | 0 | 0 | `treeEvictRejected=true, toolErr=snapshot_epoch_evicted` |
| `dogfood-04-persistent-thunk-and-transient-seq` | 0 | 0 | 0 | 0 | `canonKeyEq=true, runs=1, spliceLen=2, isoText=orig` |
| `dogfood-05-tiger-hierarchy-hipporag-hypergraph` | 0 | 0 | 0 | 0 | `ptOk=true, cmpBase=last month, hier=L1/L3, pprIter=2, wbHits=0, hgTracks=1` |

## 2. Subtraction Pass Breakdown

- `src/research/data/qbat.ts`: compacted `DEFAULT_QBAT_CONFIG` profile entries, factored `reply()` helper inside `evaluateEarlyProbingTermination`, extracted shared `normalizeBudgetLevels()` helper for DP/consistency solvers, and compacted drift guard returns (**-107 LOC**).
- `src/research/data/search/hierarchy.ts`: compacted `RETRIEVAL_INTENT_PROFILES` table into single-line entries (**-35 LOC**).
- `src/research/data/search/misconception-hypergraph.ts`: compacted `ErrorCategory` union declaration (**-9 LOC**).
- Gate-1/2 prior narrowing: unexported `QBAT_MODES` and `QBAT_DEFAULT_TARGET_RECALL` (`qbat.ts`: `17 → 15` exports).

### Post-Gate-3 Module LOC

| Module | Gate-1 Baseline | Post-Gate-2 | Post-Gate-3 | Delta vs. Gate-2 | Delta vs. Gate-1 |
|---|---:|---:|---:|---:|---:|
| `aerosketch` | 504 | 530 | 530 | +0 | +26 |
| `cav-skiplist` | 653 | 672 | 672 | +0 | +19 |
| `permart-contree` | 362 | 368 | 368 | +0 | +6 |
| `persistent-thunk` | 177 | 217 | 217 | +0 | +40 |
| `qbat` | 1403 | 1403 | 1296 | -107 | -107 |
| `tiger-graph` | 515 | 518 | 518 | +0 | +3 |
| `transient-seq` | 302 | 316 | 316 | +0 | +14 |
| `hierarchy` | 223 | 231 | 196 | -35 | -27 |
| `hipporag-ppr` | 559 | 580 | 580 | +0 | +21 |
| `misconception-hypergraph` | 716 | 718 | 709 | -9 | -7 |
| **Total** | **5,414** | **5,553** | **5,402** | **-151** | **-12** |

## 3. Blind A/B Judge (Anonymized X/Y, Randomized Order, Explicit Timeout)

| Pair | Swap | Status | Winner | Module ON / Baseline *(clarity / accuracy / utility)* | Rationale |
|---|:---:|:---:|:---:|---|---|
| `ab-01-tiger-stale-vs-revised-clarity` | `X=module_on,Y=baseline` | **OK** | **module_on** | 5/5/5 · 2/2/2 | Response X correctly adheres to the rubric by stating the current norms and explicitly excluding the stale 2020 rules, whereas Response Y retains the outdated information. |
| `ab-02-hipporag-multihop-synthesis` | `X=baseline,Y=module_on` | **OK** | **module_on** | 5/5/5 · 3/3/2 | Response Y successfully maps out the multi-hop connection across monetary policy, capital adequacy, and priority sector lending, whereas Response X completely omits Basel III and PSL. |
| `ab-03-misconception-sdf-pedagogy` | `X=module_on,Y=baseline` | **OK** | **baseline** | 3/4/2 · 5/5/4 | Response Y offers a much clearer and more comprehensive definition of the SDF as part of the LAF corridor. |

## 4. Gate-3 Takeaway

- All 5 end-to-end Phase-20 sessions completed with **0 total friction** while shrinking codebase size strictly below both Gate-2 (**-151 LOC**) and Gate-1 (**-12 LOC**) with zero test regressions.
- Raw structured evidence: `benchmarks/phase20-gate3-report.json`.
