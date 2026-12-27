# Comprehensive Audit: Consolidated & Calibrated Retrieval Pipeline (Live Gemini API)

**Date:** 2026-12-23  
**Live Models:** `gemini-embedding-2` (256-dim, **53/53** calls in **3,584 ms**) + `gemini-3.5-flash-lite` (`thinking_level: "minimal"`, `store: false`, **10/10** calls succeeded, **0** errors, **10,194 input + 137 output + 0 thought = 10,331 total tokens**, **803 ms** avg latency)  
**Corpus:** Real KB — **84 index items** (61 vectorized), **736 total 256-dim vectors** across 6 shard files (`_ai_bundles/vecs/**`, `350/736` vectors hydrated with live CSLS `"h"`) + real `fde-router.json` / `fde-router.bin` (43 entries)  
**Suite Wall Time:** **40.7 s** (down from `102.4 s` prior to pruning)  
**Artifacts:** `scripts/audit-search-7steps-new.ts` · `benchmarks/search-7steps-new-audit-report.json`  
**Targeted Unit Tests:** `context-packing.test.ts`, `fusion.test.ts`, `hubness.test.ts`, `signed-maxsim.test.ts`, `lexical.test.ts`, `vector-prf.test.ts`, `lost-in-middle.test.ts`

---

## 1. Consolidation & Pruning Summary

Based on the initial live Gemini audit and ROI review, the pipeline was consolidated by **pruning 3 negative/low-ROI components**, **calibrating Step 4**, and **keeping the 5 proven high-safety/targeted components**:

- **Pruned Step 5 (RM3 Lexical Expansion):** Removed `extractRm3ExpansionTerms` / `scoreRm3ExpansionOnItem` and runtime RM3 gating from `lexical.ts`, `rerank-filter.ts`, `pipeline.ts`, and tests. Bypassed 12/12 on normal queries and drifted onto functional words (`better`, `add`, `few`) on prose fallbacks.
- **Pruned Step 6A (Pass-1 Global Vector PRF):** Removed Pass-1 global centroid shifting from `pipeline.ts` and tests (`-9.0%` top-1 margin compression and `+128%` dense Stage-2 latency tax). **Kept** `computeVectorRocchioShift` (`vectors-predicates.ts`) and default-on **Q-RAG residual-hop single-clause PRF**.
- **Pruned Step 7 (Entropy-Gated Granularity Prior):** Removed `computeEntropyGatedGranularityPrior` and `entropyGranularityGate` from `hierarchy.ts`, `rerank-filter.ts`, `pipeline.ts`, and tests. Retained deterministic regex `classifyQueryGranularityIntent` without post-hoc entropy mutation.
- **Calibrated Step 4 (Signed MaxSim):** Updated `decomposeQueryClausesDetailed` (`lexical.ts`) to strip leading negation markers (`without`, `except`, `excluding`, `instead of`, `rather than`, `not`) before embedding negative clauses (keeping `sign = -1`), skipped `sign === -1` clauses in `web-search-planning.ts`, and calibrated default `negMargin` in `siftmax.ts` from `0.55` (0 activations) to **`0.32`** (`4` excluded-doc penalty activations, **`0` background false positives**).

Across standard KB benchmark queries, the consolidated stack runs at **zero latency overhead (`208.26 ms` OFF vs `204.81 ms` ON)** and produces **7/7 identical top-5 pools (`0W / 0L / 7T`)**, reserving interventions strictly for degraded channels, hub vectors, contrast queries, multi-clause bridges, and long-context edges.

| Step | Feature (Paper) | Post-Consolidation Status | Quality / Live Recall ROI | Empirical Latency Overhead | Space / Storage Overhead | Verdict |
|---|---|---|---|---|---|---|
| **1** | **U-Shaped Context Packing** (`arXiv:2410.05983`) | **Kept** (`pipeline.ts` `packUShaped=false`, `kb-tools.ts` `true`, `contextpilot.ts` `minItems=3`) | Desc **1.00** vs U-shaped **1.00** on both 12-excerpt (~715 tok) and 30-excerpt (~1.63K tok) live needle suites | `0.23–14.22 µs/call` (`K=5..1000`) | $O(K)$ shallow reference copy (~`8K` B) | **Keep ON (Prompt Packing)** |
| **2** | **Weakest-Link Channel Guard** (`arXiv:2508.01405`) | **Kept Default ON** (`rerank-filter.ts`; RM3 workaround removed) | `0/12` false triggers; **recovers top-1 truth** on `flatVecHijack` (`d11 → d0`), expands margin **+61.6%** (`flatVecNoise`) & **9.0×** (`lowPeakLexNoise`) | `N=84..2000`: within measurement noise (`<= 0.08 ms`) | $O(N)$ (`<= 2` temp `number[]` slices) | **High ROI — Keep ON** |
| **3** | **CSLS Hubness Penalty** (`arXiv:2605.26575`) | **Kept Default ON** (**LIVE `350/736 = 47.6%` vecs have `h`**; `hubLambda=0.5`) | Adjusts **54/61** docs/query; `0/12` top-1 flips, `4.83/5` top-5 overlap (`topHub` mastery vectors remain suppressed) | Offline: `605.8 ms` (`736×256d`) · Online: `1.91 → 2.43 ms` (`+0.52 ms` / simulated `+0.03 ms`) | **`+3,814 B`** sparse JSON + `Float32Array(nDoc)` (~`48 B/doc`) | **Moderate–High ROI — Keep ON** |
| **4** | **Signed MaxSim Negation** (`arXiv:2607.05803`) | **Calibrated & Kept ON** (`lexical.ts` strips negation cue; `siftmax.ts` `negMargin=0.32`) | Stripping boosts excluded-doc cos (`c04`: `0.282→0.356`, `c06`: `0.295→0.322`); **`negMargin=0.32` triggers `4` excluded penalties (`0` bg FP)** vs `0` at `0.55`; Stage-A & `ballCarving` verified | Exact Chamfer: `4.17 → 4.73 ms` (**`+0.56 ms` / +13.4%** on contrast queries) | $O(\|Q\| + n_{\text{doc}})$ (`Uint8Array` + index lists) | **Keep ON (Dense Calibrated)** |
| **5** | **RM3 Lexical Expansion** (`arXiv:2511.19349`) | **PRUNED** | Removed (`0/12` normal triggers; prose fallback drifted to stopwords/filler) | Eliminated (`~7.5 ms` worst-case avoided) | Eliminated transient term map | **Pruned** |
| **6A** | **Vector PRF Pass-1 Global** (`arXiv:2504.01448`) | **PRUNED** | Removed (`−9.0%` margin compression, `0W/0L/3T`) | Eliminated (`−2.51 ms` / `−128%` dense tax) | Eliminated per-clause Pass-1 copies | **Pruned** |
| **6B** | **Q-RAG Residual-Hop PRF** (`arXiv:2504.01448`) | **Kept Default ON** (`pipeline.ts`; `vectorPrf: false` opt-out supported) | Triggers **`4/4`** on constrained multi-clause bridges, shifts **`1/4`** (`rh01`, `usedFeedback=4`), `0` extra shards on 6-shard corpus | Single shifted clause vector inside sparse hop (`~0–9 ms` noise; avoids full Pass-1 re-score) | $O(d)$ (~`1–3 KB` for 1 shifted clause) | **Keep ON (Targeted Hop)** |
| **7** | **Entropy-Gated Granularity** (`arXiv:2606.13550`) | **PRUNED** | Removed (`0W/0L`; deterministic regex `classifyQueryGranularityIntent` kept) | Eliminated (`<= 0.65 ms` saved at `N=2000`) | Eliminated score bucketing | **Pruned** |

---

## 2. Detailed Time & Space Complexity Audit (Surviving Components)

| Step | Component & Location | Theoretical Time | Theoretical Space | Measured Latency (Empirical) | Measured Memory / Index Footprint |
|---|---|---|---|---|---|
| **1** | `reorderForContextWindow` (`cdu-grounding.ts`) | $O(K)$ | $O(K)$ | `K=5`: `1.12 µs` · `K=50`: `0.96 µs` · `K=200`: `7.74 µs` · `K=1000`: `14.22 µs` | Shallow array copy (`~8K` bytes references at `K=1000`) |
| **2** | `assessChannelQuality` (`rerank-filter.ts`) | $O(N)$ expected (3-way quickselect median) | $O(N)$ | `N=84`: `0.27 ms` · `N=500`: `1.86 ms` (`+0.08 ms`) · `N=2000`: `6.57 ms` | Up to 2 `number[]` arrays of length $\le N$ (`<= 16 KB` at `N=2000`) |
| **3** | `compute_corpus_hubness_scores` (`build-kb.py`) + `scoreChamferMultiVec` (`siftmax.ts`) | Offline: $O(N \cdot M \cdot d)$, $M \le 512$ · Online: $O(n_{\text{doc}})$ | Offline: $O(N \cdot M)$ · Online: 1 sparse float/hub + `Float32Array(nDoc)` | Offline (`736×256d`): **`605.8 ms`** · Online exact Chamfer: `1.91 → 2.43 ms` (`+0.52 ms` live / `+0.03 ms` sim) | **`+3,814 B`** sparse JSON across `350` active vecs + `48 B` (`12` floats) per doc online |
| **4** | `decomposeQueryClausesDetailed` (`lexical.ts`) + Signed `scoreChamferMultiVec` (`siftmax.ts`) | $O(\|Q_{\text{pos}}\| n_{\text{doc}} d + \|Q_{\text{neg}}\| n_{\text{doc}} d)$ | $O(\|Q\| + n_{\text{doc}})$ | Unsigned `4.17 ms` → Signed `4.73 ms` (**`+0.56 ms` / +13.4%**) | `Uint8Array(nQ)` + `posIndices` / `negIndices` (zero Stage-1 FDE work for neg clauses) |
| **6B** | `computeVectorRocchioShift` (`vectors-predicates.ts`) in Residual Hop (`pipeline.ts`) | $O(F n_{\text{doc}} d) + 1$ `packBinarySignWords` | $O(d)$ (~`1–3 KB` per hop) | Triggered on `4/4` bridge queries (`deltaMs` `-117.9 ms` to `+9.4 ms`) | `Float64Array(256)` + `Float32Array(256)` transient (~`3 KB`) |

---

## 3. Step 4 Negation Calibration Findings (Live `gemini-embedding-2` 256d)

1. **Before vs After Negation Cue Stripping:** Stripping `"without"`, `"except"`, `"excluding"`, `"instead of"`, `"rather than"` prior to embedding negative clauses raised excluded-document cosine across every contrast query with real excluded vectors:
   - `c02_except_budget` (`"union budget"`): `0.190` → **`0.266`** (clean P90 = `0.132`)
   - `c03_no_awards` (`"awards honours"`): `0.257` → **`0.277`** (clean P90 = `0.129`)
   - `c04_no_sports` (`"sports championships"`): `0.282` → **`0.356`** (clean P90 = `0.147`)
   - `c06_no_polity` (`"constitution polity"`): `0.295` → **`0.322`** (clean P90 = `0.142`)
2. **Threshold Calibration (`0.55` → `0.32`):** Legacy `negMargin = 0.55` triggered **`0` penalties** across all 6 contrast queries (`avgNegPenalty = 0.0000`). At calibrated **`negMargin = 0.32`**, Signed MaxSim fired **`4` excluded-doc penalties** (`c04`: `avgNegPenalty = 0.0161`; `c06`: `0.0008`) with **`0` background false positives** (`cleanP90 <= 0.194` across all queries).
3. **Why Hybrid Top-5 Leaks Persist (`7/30` slots):** On `c02` (`3` leaks) and `c05` (`1` leak in the unvectorized `ai-knowledge` shard), BM25F (`tokenizeQuery`) still matches excluded query tokens positively during lexical scoring, outweighing the dense penalty in hybrid RRF fusion (`rrfFuseCandidates`). Dense Signed MaxSim itself is now properly calibrated without false-positive collateral damage.
