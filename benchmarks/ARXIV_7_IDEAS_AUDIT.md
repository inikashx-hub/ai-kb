# Comprehensive Audit: 7 Implemented arXiv Search Enhancements (Live Gemini API)

**Date:** 2026-12-24  
**Live Models:** `gemini-embedding-2` (256-dim MRL, **94/94** calls succeeded, **474 ms** avg latency, **9,004 ms** parallel wall time) + `gemini-3.5-flash-lite` (`thinking_level: "minimal"`, `store: false`, **21/21** judge calls succeeded, **0** errors, **10,426 input + 1,180 output + 0 thought = 11,606 total tokens**, **4,795 ms** avg latency)  
**Corpus:** Real KB — **84 index items** across 6 shards (`2,290,399 B` raw JSON; `_flix = 1,074,577 B`), **736 live ABTT-projected 256-dim vectors** (`353/736 = 48.0%` hydrated with live CSLS `"h"`), **350 raw un-centered 768d→MRL-256d vectors** in `tracker/embeddings/*.json`, plus `fde-router.json` (`mean_vec` + `top_pcs` verified live: shard vectors have mean `|u·PC0| = 0.0003`, `|u·PC1| = 0.0003`)  
**Suite Wall Time:** **149.9 s**  
**Artifacts:** `scripts/audit-arxiv-7-ideas-roi.ts` · `benchmarks/arxiv-7-ideas-audit-report.json`

---

## 1. Executive Summary & ROI Matrix

All 7 ideas from the proposal are **already implemented** in the repository and verified against live `gemini-embedding-2` (properly ABTT-centered via `centerNormalizeVec(vec, meanVec, topPcs)`) and `gemini-3.5-flash-lite` judging.

| # | Idea (Paper) | Prod Default | Time Complexity | Space / Index Overhead | Live Quality / ROI Evidence | Justifiable Complexity? | Verdict & ROI |
|---|---|---|---|---|---|---|---|
| **1** | **BM25+ TF Floor & Eager `bm25p_w`** (`arXiv:2407.03618`) | `δ=0.75` ON · `bm25p_w` built, **0 callers** | Online TF: $O(1)$ · Cold init: $O(\|V\|)$ | **`725,261 B`** (`31.7%` of raw idx, `67.5%` of `_flix`), **15.7× slower** FLIX init (`1.17 → 18.30 ms`) | `δ=0`: MRR **`1.000`**, NDCG **`0.970`** → `δ=0.75`: MRR **`0.969`**, NDCG **`0.947`** (`q10` regressed to long misc doc) | **No** (dead `bm25p_w` bloat + quality drop) | **Low / Negative — Strip `bm25p_w`, test `δ=0`** |
| **2** | **Fusion Tax Guard & ECDF Norm** (`arXiv:2610.30612`) | Guard ON · `dbsf` default (`ecdf` opt-in) | DBSF: $O(N)$ · ECDF: $O(N \log N)$ · Quality: $O(N)$ | $O(N)$ transient arrays | `dbsf` off/on: **0/16 triggers**, `0W/0L/16T`, NDCG `0.9493` · `ecdf`: **−1.41 NDCG** (`0.9352`), **8.4× slower** at `N=2000`; synthetic spike rescue works (`rank 4→1`) | **Partial** (guard harmless, ECDF unjustified as default) | **Low–Moderate — Keep guard + DBSF; keep ECDF opt-in** |
| **3** | **All-but-the-Top (ABTT, `d=2`)** (`arXiv:1702.01417`) | **ON** in `build-kb.py` + `fde-router.json` | Offline: $O(N d k T)$ · Online: $O(k d)$ | **`4,816 B`** JSON (`top_pcs`) + `2,427 B` (`mean_vec`) | Offline: **`397.9 ms`** (`350×256d`, expVar `6.57% + 4.91% = 11.5%`); Online: **`+4.37 µs/query`**; mean pair cos `0.7282 → 0.0282 (mean) → 0.0051 (abtt2)`; top-1→5 margin `0.0272 → 0.0688 (mean) → 0.0637 (abtt2)` | **Yes** (tiny cost, strong isotropy; mean-centering carries >95% of gain) | **Moderate–High — Keep ON (monitor hubness interaction)** |
| **4** | **Smooth-MaxSim (LSE)** (`arXiv:2604.05253`) | **ON** (`τ=0.20`, `β=0.35`) | $O(\|Q\| n_{\text{doc}})$ extra `exp` pass | `Float32Array(nQ) + Float64Array(nDoc)` | **`0/976` Stage-A bound violations**; live boilerplate spike margin **`2.6×`** wider (`0.0315 → 0.0827` at `β=0.35`, `5.6×` at `β=1.0`); `2/16` top-1 flips; **`+13.5%`** exact Chamfer time (`+23.7%` at `nDoc=32`) | **Yes** (sound, clean, targeted spike defense) | **Moderate–High — Keep ON (re-scale downstream cos thresholds)** |
| **5** | **CCBQP (Frank-Wolfe)** (`arXiv:2604.02554`) | **ON** in `pipeline.ts` (`mmr` in helper) | $O(N^2 + T N^2)$ (`T=20`) | $O(N^2)$ matrix `S` | `5/16` sets differ; **live judge: `3/3 TIE`**; unique buckets `3.31 (MMR) → 3.19 (CCBQP)`; mean RRF `0.0587 → 0.0582`; only **`65%`** integral (`52/80`); **`2.68×` slower** at `N=80` | **No** (no quality gain, 2.7× slower scaling, ~160 LOC) | **Low / Neutral — Default back to Greedy MMR** |
| **6** | **Deterministic Contextual Prefixes** (`arXiv:2409.04701`) | **ON** in `semantic.py` | Build: $O(L)$ string pass · Online: **$O(1)$ / 0 ms** | **`+21.4%` slices** (`14→17`), **`+16.6%` chars** (`28.1K→32.8K`) | **Mid-chapter live retrieval: Hit@1 `0.000 → 0.600` (+60 pp), Hit@3 `0.800 → 1.000`, MRR `0.417 → 0.767` (+84%!)** | **Yes** (highest ROI by far; fix 2 header-extraction hygiene bugs) | **High ROI — Keep ON & clean anchor extraction** |
| **7** | **Zero-LLM Sufficiency Gate** (`arXiv:2411.06037` / `2511.09803`) | **ON** (`τ=0.48`) | $O(N)$ (`9.98 µs/call`) | $O(1)$ metadata object | `partial_bridge`: **`4/4` caught** (`missing_clause_coverage`); **`out_of_kb`: `0/6` caught (`100%` false-sufficient!)**; AUROC **`0.750`**, conformal `τ(α=0.10) = 1.000` (`FSR=0.40`) due to `top1Bm/10` clamping & raw-cos `0.22` floor | **Yes** (trivial CPU cost, great idea) — **broken calibration** | **Currently Negative (Fixable → High ROI after recalibration)** |

---

## 2. Per-Idea Deep Audit & Live Empirical Evidence

### Idea 1 — BM25+ Lower-Bound TF Floor & Eager FLIX Weights (`arXiv:2407.03618`)
- **Critical Storage & Cold-Start Bloat:** `build-kb.py` and `succinct-flix.ts` emit `_flix.bm25p_w` containing **26,601 terms / 61,038 `(docIdx, uint8)` pairs = `725,261 B`** (`67.5%` of `_flix`, **`31.7%` of all raw shard JSON**). Constructing `this.bm25pWeights = new Map(...)` inflates `FlixRuntimeIndex` cold init by **15.7×** (`1.166 ms → 18.297 ms`).
- **Zero Production Wiring:** `scoreEagerBm25pBody` is **never called** by `pipeline.ts` (`pipelineUsesEagerBm25p = false`); `_flix` is used solely for `predMask` / `_flixLexHit`. (When benchmarked standalone on the 35-item compendium shard, `scoreEagerBm25pBody` takes `0.012 ms` vs `89.31 ms` full dynamic `bm25fScore`, with max uint8 quantization error `0.0064`, mean `0.00344`.)
- **Quality Regression (`δ = 0 → 0.75`):**
  - `δ = 0.00`: MRR@10 = **`1.0000`**, NDCG@5 = **`0.9703`**, Hit@1 = **`1.0000`**, long/short score ratio = `1.4446`
  - `δ = 0.50`: MRR@10 = `0.9688`, NDCG@5 = `0.9473`, Hit@1 = `0.9375`, long/short = `1.4394`
  - `δ = 0.75`: MRR@10 = `0.9688`, NDCG@5 = `0.9473`, Hit@1 = `0.9375`, long/short = `1.4373`
  - `δ = 1.00`: MRR@10 = `0.9688`, NDCG@5 = `0.9473`, Hit@1 = `0.9375`, long/short = `1.4356`
  - **Regression:** On `q10_llm_route_short`, adding `δ > 0` flipped rank #1 from `distilled-all-p1.md` (relevant) to the long `ai-knowledge-bundle-index-retrieva-l-p1.md` misc shard.
- **Recommendation:** Remove unused `bm25p_w` serialization to cut index JSON by **~32%** and FLIX cold init by **15.7×** immediately; consider setting `BM25_PLUS_DELTA = 0` unless a dedicated long-compendium recall benchmark justifies it.

### Idea 2 — "Fusion Tax" Guard via ECDF & Dominance Bypass (`arXiv:2610.30612`)
- **Live Real-KB Results (16 ABTT-centered queries):**
  - `dbsf_guard_off`: MRR `0.9688`, NDCG@5 **`0.9493`**, Hit@1 `0.9375`
  - `dbsf_guard_on`: MRR `0.9688`, NDCG@5 **`0.9493`**, Hit@1 `0.9375`, **0/16 bypass triggers**, `0W / 0L / 16T`
  - `ecdf_guard_off` & `ecdf_guard_on`: MRR `0.9688`, NDCG@5 **`0.9352` (−0.0141)**, Hit@1 `0.9375`, **0/16 bypass triggers**, `0W / 0L / 16T`
- **Synthetic Behavior:** On sharp exact-match spike + flat dense cluster, dominance bypass cleanly rescued `exact` from rank **4 → 1**. On a heavy-tail example (`[42, 8.5, 5, 4.8, 2.1]`), DBSF preserved the outlier gap (`[0.735, 0.149, ...]`) whereas ECDF collapsed it to uniform ranks (`[1.0, 0.8, 0.6, 0.4, 0.2]`).
- **Scaling:** At `N = 2000`, `normalizeDbsf = 33.28 µs`, `assessChannelQuality = 28.14 µs`, `normalizeEmpiricalCdf = 280.31 µs` (**8.42× slower than DBSF**).
- **Recommendation:** Keep `dbsf` as default and keep `ecdf` opt-in; the dominance guard is a cheap (`~28 µs`) insurance policy.

### Idea 3 — All-but-the-Top (ABTT, `d=2`) (`arXiv:1702.01417`)
- **Verified Live Deployment:** All 5 populated vector shards satisfy `mean |u·PC0| = 0.0003`, `mean |u·PC1| = 0.0003` (at the int8 quantization noise floor). `fde-router.json` stores `mean_vec` (`2,427 B`) + `top_pcs` (`4,816 B`).
- **Offline & Online Cost (`350 × 256d` raw vectors from `tracker/embeddings/*.json`):**
  - Offline: `mean = 4.99 ms`, `top-2 PCs = 351.88 ms`, `proj = 41.00 ms` (**`397.88 ms` total**). PC0 explains **`6.57%`**, PC1 explains **`4.91%`** (`11.48%` combined variance).
  - Online: `mean_only = 3.70 µs/query` vs `abtt_top2 = 8.07 µs/query` (**`+4.37 µs`**).
- **Geometry vs Margin Trade-off:**
  - `raw`: meanPairCos **`0.7282`**, std `0.0653`, hubExcessMax `0.0427`, top1→5 margin **`0.0272`**
  - `mean_only`: meanPairCos **`0.0282`**, std **`0.1515`**, hubExcessMax `0.1731`, top1→5 margin **`0.0688`** (2.53× raw!)
  - `abtt_top2`: meanPairCos **`0.0051`**, std `0.1133`, hubExcessMax **`0.2987`**, top1→5 margin **`0.0637`** (−7.4% vs `mean_only`, top-1 overlap with raw drops `9/10 → 6/10`)
- **Recommendation:** Keep ON (negligible `4.4 µs` / `4.8 KB` cost, near-zero global anisotropy), noting that **mean-centering alone supplies >95% of the cosine de-biasing gain** and ABTT raises relative hub excess (`0.173 → 0.299`), making CSLS hubness penalty a useful companion.

### Idea 4 — Smooth-MaxSim (LogSumExp) (`arXiv:2604.05253`)
- **Soundness:** **`0 / 976`** Stage-A binary upper-bound violations across every live query×doc pair.
- **Live `gemini-embedding-2` Boilerplate Spike Test (`τ = 0.20`):**
  - `β = 0.00` (hard MaxSim): corroborated `0.7578` vs spike `0.7262` → margin **`+0.0315`**
  - `β = 0.35` (prod default): corroborated `0.7261` vs spike `0.6434` → margin **`+0.0827`** (**2.6× expansion**)
  - `β = 0.60`: margin **`+0.1193`** (**3.8×**) · `β = 1.00`: margin **`+0.1778`** (**5.6×**)
- **Real-Corpus Impact & Cost:** `2/16` top-1 flips, `4.44/5` top-5 overlap, avg top-1 drop **`−0.0306`** (max `−0.0592`). Runtime: `17.82 ms → 20.23 ms` (**`+13.5%`** across 976 pairs; **`+23.7%`** at `nDoc = 32`).
- **Recommendation:** Keep ON — strong principled defense against single-facet boilerplate spikes, and account for the `~0.03–0.06` score shift in downstream absolute cosine thresholds.

### Idea 5 — CCBQP (Frank-Wolfe) Set Selection vs Greedy MMR (`arXiv:2604.02554`)
- **Live Real-KB Ablation (16 queries, `maxSelect=5`, `20` FW iters):**
  - Differing sets: **`5 / 16`** queries.
  - **Live `gemini-3.5-flash-lite` Judge (3 differing queries):** **`3 / 3 TIE`** (`q01_rbi_mpc`, `q03_budget_deficit`, `q06_sports`).
  - Diversity & relevance: unique color buckets `3.313` (MMR) vs **`3.188`** (CCBQP); unique base docs `3.563` vs `3.563`; mean RRF `0.05868` (MMR) vs **`0.05818`** (CCBQP).
  - Integrality check: only **`52 / 80` (`65.0%`)** of selected entries reached `x_i >= 0.99` or `<= 0.01` within 20 iterations.
- **Scaling:** `N=10`: `0.125 vs 0.114 ms` (`0.92×`); `N=20`: `0.204 vs 0.266 ms` (`1.30×`); `N=40`: `0.359 vs 0.490 ms` (`1.36×`); `N=80`: `0.604 vs 1.621 ms` (**`2.68×` slower**).
- **Recommendation:** Switch `pipeline.ts` default back to `mmr` (simpler, faster, slightly higher color-bucket diversity & relevance); keep `ccbqp` behind an explicit opt-in flag if needed for larger pools.

### Idea 6 — Deterministic Contextual Prefixes (`arXiv:2409.04701` / `arXiv:2504.19754`)
- **Live `gemini-embedding-2` Mid-Chapter Retrieval (`adjectives.md` + `Daily Practice Brief.md`, 5 queries):**
  - **Hit@1:** **`0.000 → 0.600`** (**+60 pp**)
  - **Hit@3:** **`0.800 → 1.000`** (**+20 pp**)
  - **MRR:** **`0.4167 → 0.7667`** (**+84.0% relative lift!**)
  - Mean top-1→top-2 margin tightened (`0.0138 → 0.0074`) because sibling slices share the same `Anchor:`.
- **Build-Time Overhead:** Slices grew **`14 → 17` (`+21.4%`)** and chars **`28,091 → 32,750` (`+16.6%`)** due to the expanded `header_budget` shrinking body windows. **Online latency: `0 ms`.**
- **2 Live Header-Hygiene Bugs Found:**
  1. `adjectives.md` Part 2 truncated mid-word (`Evidence & Readiness St`) and appended meta text (`Cumulative Sessions Folded: 1`).
  2. `Daily Practice Brief.md` Part 2 picked generic heading `Statements:` and a 1-word `Prev: Conclusions:`.
- **Recommendation:** Highest-ROI enhancement of all 7 — keep ON and tighten `extract_part1_context_anchor` / `extract_prev_slice_tail` to skip metadata lines, trim on word boundaries, and ignore short 1-word headings.

### Idea 7 — Zero-LLM Retrieval Sufficiency Gate (`arXiv:2411.06037` / `arXiv:2511.09803`)
- **Latency:** **`9.98 µs/call`** (essentially free).
- **Live 18-Query Evaluation (8 in-KB, 4 partial bridge, 6 out-of-KB) — CRITICAL MISCALIBRATION:**
  - `partial_bridge` (`s09–s12`): **`4 / 4` correctly flagged** (`sufficient: false`, `missing_clause_coverage`, `clauseCoverage = 0.00–0.105`).
  - `out_of_kb` (`s13–s18`): **`0 / 6` flagged (`100%` false-sufficient!)** — `quantum error correction`, `CRISPR`, `Roman aqueduct`, `PostgreSQL MVCC`, `Kubernetes etcd`, and `Calvin cycle` ALL returned `sufficient: true`, `score = 0.825–1.000`, `reason: "strong_evidence"`.
  - Overall metrics at default `τ = 0.48`: Acc **`0.667`**, **FSR = `0.600`**, FIR = `0.000`, **AUROC = `0.750`**. Split-conformal calibration returned **`τ(α=0.10) = 1.000`** (`FSR = 0.400`) because 4/6 negatives saturated at `1.000`.
- **Root Cause (`rerank-filter.ts:538-539`):**
  1. `lexStrength = Math.min(1, top1Bm / 10.0)` saturates at `1.0` for **every** `bm >= 10`. Real KB raw signals cleanly separate the two buckets — `in_kb` `top1Bm` mean = **`75.6`** vs `out_of_kb` mean = **`20.4`** (max **`33.8`**) — **a 3.7× gap completely erased by dividing by `10.0`!**
  2. `vecStrength = (top1Ch - 0.22) / 0.50` assumes raw un-centered cosine (`0.55–0.85`), whereas real ABTT + Smooth-MaxSim `top1Ch` sits at **`0.223` mean (`0.065–0.478`) for `in_kb`** vs **`0.094` mean (`0.025–0.242`) for `out_of_kb`** — **a 2.4× gap completely squashed near zero by the `0.22` floor!**
- **Bonus Pipeline Discovery (Separate from Idea 7):** On `s03` (MCP), `s04` (Two-Step LLM Routing), and `s05` (GitHub Actions), `runHybridSearchPipeline` silently pruned items `0..3` of `distilled.json` because FLIX `predMask` (`48 = 1<<4 | 1<<5`) excludes items tagged `misc_eff` when `includeMisc: false` (default).
- **Recommendation:** Keep the gate structure (multi-clause check works 4/4!), **recalibrate** `lexStrength` (e.g., `top1Bm / 80.0` or log-scaled / IDF-normalized query-term coverage ratio) and `vecStrength` (e.g., `(top1Ch - 0.08) / 0.35` calibrated to ABTT + Smooth-MaxSim), then re-run split-conformal calibration to hit target `FSR <= 0.15`.

---

## 3. Prioritized Next Actions
1. **Quick Win (Storage & Startup):** Drop unused `_flix.bm25p_w` emission in `build-kb.py` / `succinct-flix.ts` (`−725 KB` / `−31.7%` index JSON, `15.7×` faster FLIX init).
2. **High-Impact Bug Fix (Idea 7):** Recalibrate `lexStrength` & `vecStrength` in `evaluateRetrievalSufficiency` for real BM25F scale (`0–140`) and ABTT+Smooth-MaxSim cosines (`0.02–0.50`), so `out_of_kb` queries actually escalate to web search instead of returning `score = 1.0`.
3. **Simplification (Ideas 1 & 5):** Default `diversityMode` back to `mmr` (`−2.68×` latency at `N=80`, `3/3` ties live-judged, better bucket diversity) and benchmark `BM25_PLUS_DELTA = 0` vs `0.75` on a larger exact-ID gold set.
4. **Polish (Idea 6):** Fix word-boundary truncation, metadata-line leakage, and 1-word heading/prev-tail guards in `semantic.py` contextual prefix helpers.
5. **Investigate Separate FLIX Masking Finding:** Audit why `distilled.json` items `0..3` (`ss:miscellaneous`) are masked out (`predMask = 48`) on general tech queries.
